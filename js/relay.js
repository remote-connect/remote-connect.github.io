// Relay mode: used when phone and PC can't reach each other directly (e.g. phone on mobile data and the
// PC's internet behind the provider's carrier-grade NAT). Everything then travels through the broker
// websocket, sealed with AES-256-GCM under a key derived from this login's session key: the broker
// forwards bytes it can neither read nor change. Counters in the nonces only go up, so replays are dropped.
//
// Message (after decryption): [type][payload]
//   1 video  [flags: 1 = keyframe][seq u32][H.264 Annex-B]   PC -> phone
//   2 audio  [count][len u16][opus] x count                    PC -> phone
//   3 ctl    UTF-8 JSON                                        both ways
//   4 file   UTF-8 JSON (file transfer control)                both ways
//   5 file   binary chunk                                      both ways
//   6 input  UTF-8 JSON (mouse movement, wheel)                phone -> PC
//   7 ack    [seq u32]: highest video frame received           phone -> PC (paces the PC's encoder)
import { hmac } from "./crypto.js";

const T = { video: 1, audio: 2, ctl: 3, fileText: 4, fileBin: 5, input: 6, ack: 7 };
const DIR_TO_PHONE = 1, DIR_TO_PC = 2;
const ACK_EVERY_MS = 25;
const enc = new TextEncoder();
const dec = new TextDecoder();

/** The relay needs the browser's built-in video decoder (Safari 16.4+, Chrome 94+). */
export function relaySupported() {
  return typeof VideoDecoder === "function" && typeof EncodedVideoChunk === "function" && !!crypto?.subtle;
}

/** Looks like an RTCDataChannel to the rest of the page (send, readyState, onmessage, bufferedAmount). */
class RelayChannel extends EventTarget {
  constructor(relay, kind) {
    super();
    this.relay = relay;
    this.kind = kind;
    this.readyState = "connecting";
    this.bufferedAmountLowThreshold = 0;
    this.onmessage = null;
    this.onopen = null;
  }
  get bufferedAmount() { return this.relay.buffered(); }
  send(data) { if (this.readyState === "open") this.relay.sendChannel(this.kind, data); }
  close() { this.readyState = "closed"; }
  _open() {
    if (this.readyState !== "connecting") return;
    this.readyState = "open";
    this.onopen?.();
    this.dispatchEvent(new Event("open"));
  }
  _message(data) {
    const ev = new MessageEvent("message", { data });
    this.onmessage?.(ev);
    this.dispatchEvent(ev);
  }
}

export class Relay extends EventTarget {
  constructor(ws, sessionKey) {
    super();
    this.ws = ws;
    this.sessionKey = sessionKey;
    this.ctl = new RelayChannel(this, "ctl");
    this.file = new RelayChannel(this, "file");
    this.input = new RelayChannel(this, "input");
    this.rx = Promise.resolve();
    this.tx = Promise.resolve();
    this.txPending = 0;
    this.txCounter = 0n;
    this.rxCounter = 0n;
    this.closed = false;
    this.canvas = null;
    this.decoder = null;
    this.codec = "";
    this.needKey = true;
    this.chunkTs = 0;
    this.pendingFrame = null;
    this.ackSeq = 0;
    this.lastAckAt = 0;
    this.ackTimer = null;
    this.stats = { frames: 0, bytes: 0, t: performance.now(), w: 0, h: 0 };
    this.statsTimer = setInterval(() => this.emitStats(), 2000);
    this.lowTimer = setInterval(() => this.checkBufferedLow(), 50);
  }

  async init() {
    const raw = await hmac(this.sessionKey, "relay|v1");
    this.key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
    this.initAudio();
  }

  setCanvas(canvas) {
    this.canvas = canvas;
    this.ctx2d = canvas.getContext("2d", { alpha: false, desynchronized: true });
  }

  // ------------------------------------------------------------ receive
  onBinary(buf) {
    if (this.closed) return;
    this.rx = this.rx.then(() => this.handle(buf)).catch((e) => console.warn("relay:", e));
  }

  async handle(buf) {
    const u8 = new Uint8Array(buf);
    if (u8.length < 12 + 1 + 16 || u8[0] !== DIR_TO_PHONE) return;
    const counter = new DataView(buf).getBigUint64(4);
    if (counter <= this.rxCounter) return; // replayed
    let plain;
    try {
      plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: u8.subarray(0, 12), tagLength: 128 }, this.key, u8.subarray(12)));
    } catch {
      console.warn("relay: dropped a message that failed authentication");
      return;
    }
    this.rxCounter = counter;
    if (this.closed) return;
    // The PC's first message means the relay works both ways.
    this.ctl._open(); this.file._open(); this.input._open();

    const body = plain.subarray(1);
    switch (plain[0]) {
      case T.video: {
        const key = (body[0] & 1) === 1;
        const seq = new DataView(body.buffer, body.byteOffset + 1, 4).getUint32(0);
        this.ack(seq);
        this.stats.bytes += body.length;
        this.decodeVideo(key, body.subarray(5));
        break;
      }
      case T.audio: this.decodeAudio(body); break;
      case T.ctl: this.ctl._message(dec.decode(body)); break;
      case T.fileText: this.file._message(dec.decode(body)); break;
      case T.fileBin: this.file._message(body.slice().buffer); break;
    }
  }

  /** Tells the PC how far the picture got; it only sends a few frames ahead of this. */
  ack(seq) {
    this.ackSeq = seq;
    if (this.ackTimer) return;
    const wait = Math.max(0, ACK_EVERY_MS - (performance.now() - this.lastAckAt));
    this.ackTimer = setTimeout(() => {
      this.ackTimer = null;
      this.lastAckAt = performance.now();
      const m = new Uint8Array(5);
      m[0] = T.ack;
      new DataView(m.buffer).setUint32(1, this.ackSeq);
      this.seal(m);
    }, wait);
  }

  // ------------------------------------------------------------ video
  decodeVideo(key, data) {
    if (key) {
      const codec = codecFromSps(data);
      if (codec && (codec !== this.codec || !this.decoder || this.decoder.state === "closed")) this.configure(codec);
    }
    if (!this.decoder || this.decoder.state !== "configured") return;
    if (this.needKey && !key) return; // can't decode a delta without the keyframe before it
    try {
      this.decoder.decode(new EncodedVideoChunk({ type: key ? "key" : "delta", timestamp: (this.chunkTs += 16_667), data }));
      this.needKey = false;
    } catch (e) {
      this.resetDecoder(e);
    }
  }

  configure(codec) {
    try { if (this.decoder?.state !== "closed") this.decoder?.close(); } catch {}
    this.codec = codec;
    this.needKey = true;
    this.decoder = new VideoDecoder({
      output: (frame) => this.onFrame(frame),
      error: (e) => this.resetDecoder(e),
    });
    // No "description": the bitstream is Annex-B with SPS/PPS in every keyframe.
    this.decoder.configure({ codec, optimizeForLatency: true });
  }

  resetDecoder(e) {
    console.warn("relay: video decoder reset", e?.message || e);
    try { if (this.decoder?.state !== "closed") this.decoder?.close(); } catch {}
    this.decoder = null;
    this.codec = "";
    this.needKey = true;
    this.sendChannel("ctl", JSON.stringify({ t: "kf" }));
  }

  onFrame(frame) {
    this.stats.frames++;
    // Draw only the newest frame on the next display refresh; older undrawn ones are dropped.
    this.pendingFrame?.close();
    this.pendingFrame = frame;
    if (this.drawQueued) return;
    this.drawQueued = true;
    requestAnimationFrame(() => {
      this.drawQueued = false;
      const f = this.pendingFrame;
      this.pendingFrame = null;
      if (!f) return;
      if (this.canvas && !this.closed) {
        const w = f.displayWidth, h = f.displayHeight;
        if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
        this.ctx2d.drawImage(f, 0, 0, w, h);
        this.stats.w = w; this.stats.h = h;
      }
      f.close();
    });
  }

  // ------------------------------------------------------------ audio
  initAudio() {
    if (typeof AudioDecoder !== "function" || typeof EncodedAudioChunk !== "function") return;
    const config = { codec: "opus", sampleRate: 48000, numberOfChannels: 2 };
    AudioDecoder.isConfigSupported(config).then((r) => {
      if (!r.supported || this.closed) return;
      // iPhone: play like media, so the silent switch doesn't mute it (as it does for page sounds).
      try { if (navigator.audioSession) navigator.audioSession.type = "playback"; } catch {}
      const Ctx = window.AudioContext || window.webkitAudioContext;
      this.audioCtx = new Ctx({ latencyHint: "interactive", sampleRate: 48000 });
      this.audioCtx.onstatechange = () => this.onAudioState?.(this.audioCtx.state);
      this.onAudioState?.(this.audioCtx.state);
      this.audioDecoder = new AudioDecoder({ output: (d) => this.playAudio(d), error: () => { this.audioDecoder = null; } });
      this.audioDecoder.configure(config);
      this.audioTs = 0;
      this.playAt = 0;
    }).catch(() => {});
  }

  /** Browsers only start sound after a tap; the page calls this on every tap. */
  resumeAudio() {
    // "suspended" until a tap; iPhone also uses "interrupted" after a call or switching apps.
    if (this.audioCtx && this.audioCtx.state !== "running" && this.audioCtx.state !== "closed")
      this.audioCtx.resume().catch(() => {});
  }

  decodeAudio(body) {
    if (!this.audioDecoder || this.audioDecoder.state !== "configured") return;
    const n = body[0];
    let o = 1;
    for (let i = 0; i < n && o + 2 <= body.length; i++) {
      const len = (body[o] << 8) | body[o + 1];
      o += 2;
      const data = body.subarray(o, o + len);
      o += len;
      try { this.audioDecoder.decode(new EncodedAudioChunk({ type: "key", timestamp: (this.audioTs += 20_000), data })); } catch {}
    }
  }

  playAudio(d) {
    const ctx = this.audioCtx;
    try {
      if (!ctx || ctx.state !== "running" || this.closed) return;
      const n = d.numberOfFrames, chs = Math.min(d.numberOfChannels, 2);
      const buf = ctx.createBuffer(chs, n, d.sampleRate);
      for (let c = 0; c < chs; c++) {
        const plane = new Float32Array(n);
        d.copyTo(plane, { planeIndex: c, format: "f32-planar" });
        buf.copyToChannel(plane, c);
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      // Keep ~60 ms queued: enough to ride out message bunching, small enough to stay in sync.
      const now = ctx.currentTime;
      if (this.playAt < now + 0.01 || this.playAt > now + 0.25) this.playAt = now + 0.06;
      src.start(this.playAt);
      this.playAt += buf.duration;
    } finally {
      d.close();
    }
  }

  // ------------------------------------------------------------ send
  sendChannel(kind, data) {
    let m;
    if (kind === "file" && typeof data !== "string") {
      const b = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
      m = new Uint8Array(1 + b.length);
      m[0] = T.fileBin;
      m.set(b, 1);
    } else {
      const b = enc.encode(String(data));
      m = new Uint8Array(1 + b.length);
      m[0] = kind === "ctl" ? T.ctl : kind === "input" ? T.input : T.fileText;
      m.set(b, 1);
    }
    this.seal(m);
  }

  /** Encrypts and sends in call order (each message waits for the previous one), so counters only go up. */
  seal(plain) {
    if (this.closed) return;
    this.txPending += plain.length;
    this.tx = this.tx.then(async () => {
      this.txPending -= plain.length;
      if (this.closed || this.ws.readyState !== 1) return;
      const iv = new Uint8Array(12);
      iv[0] = DIR_TO_PC;
      this.txCounter += 1n;
      new DataView(iv.buffer).setBigUint64(4, this.txCounter);
      const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, tagLength: 128 }, this.key, plain));
      const out = new Uint8Array(12 + ct.length);
      out.set(iv, 0);
      out.set(ct, 12);
      this.ws.send(out);
    }).catch((e) => console.warn("relay send:", e));
  }

  buffered() {
    return (this.ws?.bufferedAmount || 0) + this.txPending;
  }

  /** WebSockets have no "bufferedamountlow" event; file uploads wait for it, so make one. */
  checkBufferedLow() {
    const ch = this.file;
    if (ch.bufferedAmountLowThreshold > 0 && this.buffered() <= ch.bufferedAmountLowThreshold) ch.dispatchEvent(new Event("bufferedamountlow"));
  }

  emitStats() {
    const now = performance.now();
    const dt = (now - this.stats.t) / 1000;
    const out = {
      relay: true, rtt: null, loss: 0,
      fps: this.stats.frames / dt, kbps: Math.round((this.stats.bytes * 8) / 1000 / dt),
      width: this.stats.w, height: this.stats.h,
    };
    this.stats.frames = 0; this.stats.bytes = 0; this.stats.t = now;
    this.dispatchEvent(new CustomEvent("stats", { detail: out }));
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.statsTimer);
    clearInterval(this.lowTimer);
    clearTimeout(this.ackTimer);
    for (const ch of [this.ctl, this.file, this.input]) ch.close();
    try { if (this.decoder?.state !== "closed") this.decoder?.close(); } catch {}
    try { if (this.audioDecoder?.state !== "closed") this.audioDecoder?.close(); } catch {}
    this.audioCtx?.close().catch(() => {});
    this.pendingFrame?.close();
    this.pendingFrame = null;
  }
}

/** "avc1.PPCCLL" from the keyframe's SPS (profile, constraint flags, level). */
function codecFromSps(d) {
  for (let i = 0; i + 4 < d.length && i < 256; i++) {
    if (d[i] === 0 && d[i + 1] === 0 && (d[i + 2] === 1 || (d[i + 2] === 0 && d[i + 3] === 1))) {
      const h = d[i + 2] === 1 ? i + 3 : i + 4;
      if ((d[h] & 0x1f) === 7 && h + 3 < d.length) {
        const hex = (b) => b.toString(16).padStart(2, "0");
        return `avc1.${hex(d[h + 1])}${hex(d[h + 2])}${hex(d[h + 3])}`;
      }
    }
  }
  return null;
}
