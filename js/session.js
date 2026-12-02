// Connection to the PC: broker websocket -> mutual key proof -> WebRTC (video/audio + data channels).
import { b64, unb64, hmac, randomBytes, constantTimeEqual } from "./crypto.js";
import { BROKER } from "./config.js";

export class Session extends EventTarget {
  constructor({ roomId, authKey }) {
    super();
    this.roomId = roomId;
    this.authKey = authKey;
    this.ws = null;
    this.pc = null;
    this.ctl = null;
    this.file = null;
    this.sessionKey = null;
    this.sendSeq = 0;
    this.recvSeq = 0;
    this.closedByUser = false;
    this.retry = 0;
    this.lastStats = null;
    this.timers = [];
  }

  emit(type, detail) {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }

  status(state, text) {
    this.state = state;
    this.emit("status", { state, text });
  }

  connect() {
    this.closedByUser = false;
    this.cleanup();
    this.status("connecting", "Reaching broker…");
    const ws = new WebSocket(`${BROKER.replace(/^http/, "ws")}/ws?room=${this.roomId}&role=client`);
    this.ws = ws;
    ws.onmessage = (e) => this.onBroker(e.data).catch((err) => console.error(err));
    ws.onclose = (e) => {
      if (ws !== this.ws) return;
      if (e.code === 4029) this.status("error", "Too many attempts — wait a minute.");
      // The websocket is only needed for setup; once WebRTC is up we can live without it.
      if (this.state !== "connected") this.scheduleReconnect();
    };
    this.every(25_000, () => ws.readyState === 1 && ws.send("ping"));
  }

  every(ms, fn) {
    this.timers.push(setInterval(fn, ms));
  }

  scheduleReconnect() {
    if (this.closedByUser || this.reconnectTimer) return;
    const delay = Math.min(1000 * 2 ** this.retry, 15_000);
    this.retry++;
    this.status("reconnecting", `Reconnecting in ${Math.round(delay / 1000)}s…`);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  async onBroker(raw) {
    if (raw === "pong") return;
    const msg = JSON.parse(raw);
    switch (msg.type) {
      case "welcome":
        this.status("waiting", msg.hostOnline ? "PC found, verifying key…" : "PC is offline — waiting for it to come online…");
        return;
      case "host-online":
        this.status("waiting", "PC came online, verifying key…");
        return;
      case "host-offline":
        if (this.state !== "connected") this.status("waiting", "PC is offline — waiting for it to come online…");
        return;
      case "error":
        this.status("error", msg.reason === "busy" ? "Too many attempts — wait a minute." : msg.reason);
        return;
      case "msg":
        return this.onHost(msg.data);
    }
  }

  sendBroker(data) {
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify({ data }));
  }

  async onHost(data) {
    if (!data || typeof data !== "object") return;
    switch (data.t) {
      case "challenge": {
        this.hn = data.hn;
        this.cn = b64(randomBytes(32));
        const mac = b64(await hmac(this.authKey, `c|${this.hn}|${this.cn}`));
        this.sendBroker({ t: "auth", cn: this.cn, mac });
        return;
      }
      case "auth-fail":
        this.closedByUser = true;
        this.status("error", data.retryAfter ? `Wrong key. PC locked for ${data.retryAfter}s.` : "Wrong key.");
        this.emit("authfail", data);
        this.ws?.close();
        return;
      case "auth-ok": {
        const expect = await hmac(this.authKey, `h|${this.cn}|${this.hn}`);
        if (!constantTimeEqual(expect, unb64(data.mac))) {
          this.status("error", "PC failed to prove it knows the key — possible impersonation. Aborted.");
          this.closedByUser = true;
          this.ws?.close();
          return;
        }
        this.sessionKey = await hmac(this.authKey, `s|${this.hn}|${this.cn}`);
        this.sendSeq = 0;
        this.recvSeq = 0;
        this.status("negotiating", "Key OK — starting stream…");
        this.createPeer(data.ice || []);
        return;
      }
      case "sig":
        return this.onSignal(data);
    }
  }

  async sendSignal(obj) {
    const p = JSON.stringify({ ...obj, seq: ++this.sendSeq });
    const m = b64(await hmac(this.sessionKey, p));
    this.sendBroker({ t: "sig", p, m });
  }

  async onSignal({ p, m }) {
    if (!this.sessionKey) return;
    const expect = await hmac(this.sessionKey, p);
    if (!constantTimeEqual(expect, unb64(m))) return console.warn("dropped unsigned signal");
    const s = JSON.parse(p);
    if (!(s.seq > this.recvSeq)) return;
    this.recvSeq = s.seq;
    const pc = this.pc;
    if (!pc) return;
    if (s.t === "offer") {
      await pc.setRemoteDescription({ type: "offer", sdp: s.sdp });
      for (const c of this.pendingIce || []) await pc.addIceCandidate(c).catch(() => {});
      this.pendingIce = [];
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await this.sendSignal({ t: "answer", sdp: pc.localDescription.sdp });
    } else if (s.t === "ice" && s.c) {
      if (!pc.remoteDescription) (this.pendingIce ||= []).push(s.c);
      else await pc.addIceCandidate(s.c).catch(() => {});
    } else if (s.t === "bye") {
      this.status("error", s.reason || "PC ended the session.");
      this.close();
    }
  }

  createPeer(iceServers) {
    const pc = new RTCPeerConnection({ iceServers, bundlePolicy: "max-bundle" });
    this.pc = pc;
    this.pendingIce = [];
    const stream = new MediaStream();

    pc.ontrack = (e) => {
      stream.addTrack(e.track);
      // Ask the browser for the smallest playout buffer it will give us.
      try { e.receiver.jitterBufferTarget = 0; } catch {}
      try { e.receiver.playoutDelayHint = 0; } catch {}
      this.emit("stream", stream);
    };
    pc.onicecandidate = (e) => {
      if (e.candidate) this.sendSignal({ t: "ice", c: e.candidate.toJSON() });
    };
    pc.ondatachannel = (e) => {
      const ch = e.channel;
      ch.binaryType = "arraybuffer";
      if (ch.label === "ctl") {
        this.ctl = ch;
        ch.onopen = () => this.onConnected();
        ch.onmessage = (ev) => {
          try { this.emit("ctl", JSON.parse(ev.data)); } catch {}
        };
        if (ch.readyState === "open") this.onConnected();
      } else if (ch.label === "file") {
        this.file = ch;
        ch.onmessage = (ev) => this.emit("file", ev.data);
      } else if (ch.label === "in") {
        this.input = ch; // unordered, no retransmits: mouse movement and scrolling
      }
    };
    pc.onconnectionstatechange = () => {
      const st = pc.connectionState;
      if (st === "failed" || st === "closed") {
        if (pc === this.pc && !this.closedByUser) {
          this.emit("lost");
          this.scheduleReconnect();
        }
      } else if (st === "disconnected") {
        this.status("reconnecting", "Connection unstable…");
        clearTimeout(this.discTimer);
        this.discTimer = setTimeout(() => {
          if (pc === this.pc && pc.connectionState === "disconnected") {
            this.emit("lost");
            this.scheduleReconnect();
          }
        }, 4000);
      } else if (st === "connected" && this.ctl?.readyState === "open") {
        this.status("connected", "Connected");
      }
    };
    this.every(2000, () => this.collectStats());
    this.every(400, () => this.watchFreeze().catch(() => {}));
  }

  /**
   * Frozen-picture guard. If video packets keep arriving but nothing gets decoded, a packet was lost and
   * the decoder is waiting for a keyframe that may never come: ask the PC for one right away.
   */
  async watchFreeze() {
    const pc = this.pc;
    if (!pc || pc.connectionState !== "connected" || document.hidden) return;
    const report = await pc.getStats();
    let v;
    report.forEach((r) => { if (r.type === "inbound-rtp" && r.kind === "video") v = r; });
    if (!v) return;
    const now = performance.now();
    const f = this.freeze;
    if (!f || f.pc !== pc || v.framesDecoded !== f.frames) {
      this.freeze = { pc, frames: v.framesDecoded, packets: v.packetsReceived, since: now, asked: f?.pc === pc ? f.asked : 0 };
      return;
    }
    if (v.packetsReceived > f.packets && now - f.since > 800 && now - f.asked > 1000) {
      f.asked = now;
      this.sendCtl({ t: "kf" });
      console.info("video stalled: asked the PC for a keyframe");
    }
  }

  onConnected() {
    if (this.connectedPc === this.pc) return; // "open" can be observed twice for the same channel
    this.connectedPc = this.pc;
    this.retry = 0;
    this.status("connected", "Connected");
    this.emit("connected");
  }

  sendCtl(obj) {
    if (this.ctl?.readyState === "open") this.ctl.send(JSON.stringify(obj));
  }

  /** Mouse movement / scrolling: the fast lossy channel if the PC offers it, else the control channel. */
  sendInput(obj) {
    const ch = this.input?.readyState === "open" ? this.input : this.ctl;
    if (ch?.readyState === "open") ch.send(JSON.stringify(obj));
  }

  async collectStats() {
    const pc = this.pc;
    if (!pc || pc.connectionState !== "connected") return;
    const report = await pc.getStats();
    let video, pair, local;
    report.forEach((r) => {
      if (r.type === "inbound-rtp" && r.kind === "video") video = r;
      if (r.type === "candidate-pair" && r.nominated && r.state === "succeeded") pair = r;
    });
    if (pair) local = report.get(pair.localCandidateId);
    const now = performance.now();
    const prev = this.lastStats;
    const out = {
      rtt: pair?.currentRoundTripTime != null ? Math.round(pair.currentRoundTripTime * 1000) : null,
      relay: local?.candidateType === "relay",
      fps: video?.framesPerSecond ?? 0,
      width: video?.frameWidth,
      height: video?.frameHeight,
      kbps: 0,
      loss: 0,
    };
    if (video && prev?.video) {
      const dt = (now - prev.t) / 1000;
      out.kbps = Math.round(((video.bytesReceived - prev.video.bytesReceived) * 8) / 1000 / dt);
      const lost = video.packetsLost - prev.video.packetsLost;
      const recv = video.packetsReceived - prev.video.packetsReceived;
      out.loss = lost + recv > 0 ? +(lost / (lost + recv) * 100).toFixed(1) : 0;
      out.jitterMs = Math.round((video.jitterBufferDelay / Math.max(video.jitterBufferEmittedCount, 1)) * 1000);
    }
    this.lastStats = { t: now, video };
    this.emit("stats", out);
    this.sendCtl({ t: "stats", rtt: out.rtt, loss: out.loss, fps: out.fps, kbps: out.kbps });
  }

  cleanup() {
    this.timers.forEach(clearInterval);
    this.timers = [];
    clearTimeout(this.discTimer);
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    try { this.ctl?.close(); } catch {}
    try { this.file?.close(); } catch {}
    try { this.input?.close(); } catch {}
    try { this.pc?.close(); } catch {}
    try { this.ws?.close(); } catch {}
    this.pc = this.ws = this.ctl = this.file = this.input = null;
    this.sessionKey = null;
    this.lastStats = null;
    this.freeze = null;
  }

  close() {
    this.closedByUser = true;
    this.cleanup();
    this.status("idle", "Disconnected");
  }
}
