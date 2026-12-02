import { normalizeKey, isValidKey, deriveKeys, b64, unb64 } from "./crypto.js";
import { Session } from "./session.js";
import { InputController } from "./input.js";
import { Keyboard } from "./keyboard.js";
import { Shortcuts } from "./shortcuts.js";
import { Files } from "./files.js";

const $ = (s) => document.querySelector(s);
const SAVED = "rc.saved";

// ---------- toast ----------
let toastTimer;
function toast(text) {
  const t = $("#toast");
  t.textContent = text;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 2200);
}

// ---------- login ----------
const keyInput = $("#key");
const loginStatus = $("#login-status");
let session = null;
let ui = null;

function setLoginStatus(text, isError) {
  loginStatus.textContent = text || "";
  loginStatus.classList.toggle("error", !!isError);
}

keyInput.addEventListener("input", () => {
  const k = normalizeKey(keyInput.value).slice(0, 8);
  keyInput.value = k.length > 4 ? `${k.slice(0, 4)}-${k.slice(4)}` : k;
});

function loadSaved() {
  try { return JSON.parse(localStorage.getItem(SAVED) || "null"); } catch { return null; }
}

$("#login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const typed = normalizeKey(keyInput.value);
  const saved = loadSaved();
  let creds;
  if (!typed && saved) {
    creds = { roomId: saved.roomId, authKey: unb64(saved.authKey) };
  } else {
    if (!isValidKey(typed)) {
      setLoginStatus("The key is 8 characters (letters and digits).", true);
      return;
    }
    setLoginStatus("Checking key…");
    $("#connect-btn").disabled = true;
    creds = await deriveKeys(typed);
    $("#connect-btn").disabled = false;
    if ($("#remember").checked) {
      // Store the derived secret, not the key itself.
      localStorage.setItem(SAVED, JSON.stringify({ roomId: creds.roomId, authKey: b64(creds.authKey), hint: typed.slice(0, 2) }));
    } else {
      localStorage.removeItem(SAVED);
    }
  }
  start(creds);
});

function showSavedState() {
  const saved = loadSaved();
  if (saved) {
    keyInput.placeholder = `${saved.hint}••-•••• (saved)`;
    $("#connect-btn").textContent = "Connect";
  }
  // Recommend saving the page, with the steps for this device. Not shown once it runs as a home-screen app.
  const ua = navigator.userAgent;
  const isIos = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/.test(ua);
  const standalone = matchMedia("(display-mode: standalone), (display-mode: fullscreen)").matches || navigator.standalone;
  $("#bookmark-tip").hidden = !!standalone;
  $("#bookmark-how").textContent = isIos
    ? "Tap Share, then Add to Home Screen. It opens full screen, like an app, and you can always find it again."
    : isAndroid
      ? "Tap the ⋮ menu, then Add to Home screen (or the star to bookmark it). The home-screen icon opens full screen."
      : "Press Ctrl+D (Cmd+D on Mac) to bookmark it, so you can always find it again.";
}

// ---------- session ----------
function start(creds) {
  session?.close();
  session = new Session(creds);
  session.addEventListener("status", (e) => onStatus(e.detail));
  session.addEventListener("authfail", () => {
    localStorage.removeItem(SAVED);
    showSavedState();
  });
  session.addEventListener("stream", (e) => attachStream(e.detail));
  session.addEventListener("relay", (e) => attachRelay(e.detail));
  session.addEventListener("connected", () => enterSession());
  session.addEventListener("lost", () => showOverlay("Connection lost — reconnecting…"));
  session.addEventListener("ctl", (e) => onCtl(e.detail));
  session.addEventListener("file", (e) => ui?.files.onFile(e.detail));
  session.addEventListener("stats", (e) => showStats(e.detail));
  session.connect();
  window.rcDebug = session; // for troubleshooting from the browser console
}

function onStatus({ state, text }) {
  if (document.body.classList.contains("in-session")) {
    if (state === "connected") showOverlay(null);
    else if (state === "error") { leaveSession(); setLoginStatus(text, true); }
    else showOverlay(text);
  } else {
    setLoginStatus(text, state === "error");
  }
}

function showOverlay(text) {
  const o = $("#overlay-status");
  o.hidden = !text;
  o.textContent = text || "";
}

function attachStream(stream) {
  const v = $("#screen");
  v.hidden = false;
  $("#screen-relay").hidden = true;
  if (v.srcObject !== stream) v.srcObject = stream;
  v.play().catch(() => {});
}

/** Relay mode: the picture is decoded by the page itself and drawn on a canvas instead of a video element. */
function attachRelay(relay) {
  const v = $("#screen");
  v.srcObject = null;
  v.hidden = true;
  const c = $("#screen-relay");
  c.hidden = false;
  relay.setCanvas(c);
  // Offer "Tap for sound" while the browser still holds the sound back.
  relay.onAudioState = (state) => { $("#sound-btn").hidden = state === "running" || !$("#audio-on").checked; };
  if (relay.audioCtx) relay.onAudioState(relay.audioCtx.state);
}

// Browsers only allow sound after a tap: relay mode plays its own audio, so unlock it on any tap.
// On phones a touch counts only when the finger lifts (pointerup / touchend), not on pointerdown.
for (const type of ["pointerdown", "pointerup", "touchend", "click", "keydown"])
  document.addEventListener(type, () => session?.relay?.resumeAudio(), { capture: true, passive: true });

let wakeLock = null;
async function keepPhoneAwake() {
  try { wakeLock = await navigator.wakeLock?.request("screen"); } catch {}
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && document.body.classList.contains("in-session")) keepPhoneAwake();
});

function enterSession() {
  if (!ui) ui = buildUi();
  $("#login").hidden = true;
  $("#session").hidden = false;
  document.body.classList.add("in-session");
  showOverlay(null);
  ui.input.layout();
  keepPhoneAwake();
  enableSound();
  session.sendCtl({ t: "sc.get" });
  session.sendCtl({ t: "q", v: localStorage.getItem("rc.quality") || "auto" });
  session.sendCtl({ t: "audio", on: $("#audio-on").checked });
  session.sendCtl({ t: "phys", on: $("#phys-on").checked });
}

function leaveSession() {
  document.body.classList.remove("in-session", "immersive", "panel-open");
  $("#session").hidden = true;
  $("#login").hidden = false;
  $("#screen").srcObject = null;
  $("#screen").hidden = false;
  $("#screen-relay").hidden = true;
  wakeLock?.release?.().catch(() => {});
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  showSavedState();
}

function enableSound() {
  const v = $("#screen");
  if (session?.relay) {
    const st = session.relay.audioCtx?.state;
    $("#sound-btn").hidden = !st || st === "running" || !$("#audio-on").checked;
    session.relay.resumeAudio();
    return;
  }
  if (!$("#audio-on").checked) { v.muted = true; return; }
  v.muted = false;
  v.play().then(() => ($("#sound-btn").hidden = true)).catch(() => {
    // Browser blocked autoplay with sound: needs one more tap.
    v.muted = true;
    v.play().catch(() => {});
    $("#sound-btn").hidden = false;
  });
}

// ---------- messages from the PC ----------
function onCtl(m) {
  if (!ui) return;
  switch (m.t) {
    case "hello":
      ui.input.setScreen(m.w, m.h);
      document.title = `${m.name} · RemoteConnect`;
      break;
    case "cur": ui.input.onCursor(m); break;
    case "curimg": ui.input.onCursorShape(m); break;
    case "clip":
      $("#clip-pc").value = m.s;
      toast("PC clipboard updated");
      break;
    case "phys": if ($("#phys-on").checked) showPhysAlert(m.kind); break;
    case "desk": {
      const b = $("#desk-badge");
      const names = { Winlogon: "Secure screen", "Screen-saver": "Screen saver" };
      b.hidden = !names[m.name];
      b.textContent = names[m.name] || "";
      break;
    }
    case "blocked":
      $("#block-input").textContent = m.on ? "PC input is blocked. Tap to unblock" : "Block the PC's own mouse and keyboard";
      $("#block-input").classList.toggle("primary", m.on);
      ui.blocked = m.on;
      break;
    case "sc": ui.shortcuts.load(m.data); break;
    case "q": setQualityUi(m.v); break;
    case "toast": toast(m.s); break;
    default:
      if (m.t?.startsWith("fs.") || m.t?.startsWith("up.")) ui.files.onCtl(m);
  }
}

// "Ignore" on the someone-at-the-PC alert silences it (and the vibration) for 10 minutes,
// remembered across reloads and reconnects.
const PHYS_SNOOZE = "rc.physSnoozeUntil";
const PHYS_SNOOZE_MS = 10 * 60_000;
const physSnoozed = () => Date.now() < +(localStorage.getItem(PHYS_SNOOZE) || 0);

let physHideTimer;
function showPhysAlert(kind) {
  if (physSnoozed()) return;
  const a = $("#phys-alert");
  $("#phys-kind").textContent = kind === "keyboard" ? "keyboard" : "mouse";
  if (a.hidden) navigator.vibrate?.([80, 60, 80]);
  a.hidden = false;
  clearTimeout(physHideTimer);
  physHideTimer = setTimeout(() => (a.hidden = true), 15_000);
}

function showStats(s) {
  const el = $("#stats");
  if (!$("#stats-on").checked) { el.hidden = true; return; }
  el.hidden = false;
  el.textContent = `${s.width || "?"}×${s.height || "?"} ${Math.round(s.fps)}fps  ${(s.kbps / 1000).toFixed(1)}Mbps
ping ${s.rtt ?? "?"}ms  loss ${s.loss}%  ${s.relay ? "RELAY" : "direct"}`;
}

function setQualityUi(q) {
  document.querySelectorAll("#quality button").forEach((b) => b.classList.toggle("on", b.dataset.q === q));
}

// ---------- session UI ----------
function buildUi() {
  const input = new InputController(session, {
    stage: $("#stage"), layer: $("#layer"), video: $("#screen"), cursor: $("#cursor"),
  });
  // The session object is replaced on reconnect; the controllers always talk to the current one.
  const proxy = {
    sendCtl: (m) => session?.sendCtl(m),
    sendInput: (m) => session?.sendInput(m),
    get file() { return session?.file; },
  };
  input.session = proxy;
  input.bindMouseBar($("#mousebar"));

  const keyboard = new Keyboard(proxy, {
    panel: $("#panel-keyboard"),
    textInput: $("#type-sink"),
    onHeldChange: (held) => {
      const names = { ControlLeft: "Ctrl", ShiftLeft: "Shift", AltLeft: "Alt", MetaLeft: "Win", AltRight: "AltGr" };
      $("#held-chips").innerHTML = held.map((c) => `<span>${names[c] || c.replace(/^Key|^Digit/, "")}</span>`).join("");
    },
  });
  const shortcuts = new Shortcuts(proxy, keyboard, { panel: $("#panel-shortcuts"), editor: $("#editor"), toast });
  const files = new Files(proxy, { panel: $("#panel-files"), toast });

  // toolbar
  const tb = $("#toolbar");
  $("#tb-handle").onclick = () => tb.classList.toggle("open");
  const panels = ["keyboard", "shortcuts", "clipboard", "files", "settings"];
  const closePanels = () => {
    panels.forEach((p) => ($(`#panel-${p}`).hidden = true));
    $("#panel-close").hidden = true;
    document.querySelectorAll("#tb-items [data-panel]").forEach((b) => b.classList.remove("active"));
    document.body.classList.remove("panel-open");
  };
  const syncPanelHeight = () => {
    const open = panels.map((p) => $(`#panel-${p}`)).find((el) => !el.hidden);
    document.body.style.setProperty("--panel-h", open ? `${open.offsetHeight}px` : "0px");
    $("#panel-close").hidden = !open;
  };
  // Panels change height as they fill (file lists, shortcuts): keep the X and the mouse bar above them.
  const ro = new ResizeObserver(syncPanelHeight);
  panels.forEach((p) => ro.observe($(`#panel-${p}`)));
  $("#panel-close").onclick = () => { closePanels(); syncPanelHeight(); };
  document.querySelectorAll("#tb-items [data-panel]").forEach((b) => {
    b.onclick = () => {
      const name = b.dataset.panel;
      if (name === "mousebar") {
        const mb = $("#mousebar");
        mb.hidden = !mb.hidden;
        b.classList.toggle("active", !mb.hidden);
        localStorage.setItem("rc.mousebar", mb.hidden ? "0" : "1");
        return;
      }
      const el = $(`#panel-${name}`);
      const wasOpen = !el.hidden;
      closePanels();
      if (!wasOpen) {
        tb.classList.remove("open"); // the panel's own X closes it; keep the menu out of the way
        el.hidden = false;
        b.classList.add("active");
        document.body.classList.add("panel-open");
        if (name === "files") files.open();
      }
      syncPanelHeight();
    };
  });
  $("#panel-keyboard").addEventListener("close", () => { closePanels(); syncPanelHeight(); });
  if (localStorage.getItem("rc.mousebar") === "1") {
    $("#mousebar").hidden = false;
    document.querySelector('[data-panel="mousebar"]').classList.add("active");
  }

  // tapping the screen closes the toolbar menu
  $("#stage").addEventListener("pointerdown", () => tb.classList.remove("open"));

  // mouse mode
  const modeBtn = $("#tb-mode");
  const showMode = () => {
    modeBtn.innerHTML = `<svg class="i"><use href="#i-${input.mode === "trackpad" ? "trackpad" : "touch"}"/></svg>`;
    modeBtn.title = input.mode === "trackpad" ? "Touchpad mode (tap to switch to touch)" : "Touch mode (tap to switch to touchpad)";
  };
  modeBtn.onclick = () => {
    input.setMode(input.mode === "trackpad" ? "touch" : "trackpad");
    showMode();
    toast(input.mode === "trackpad" ? "Touchpad mode" : "Touch mode: tap where you want to click");
  };
  showMode();

  // fullscreen / immersive
  $("#tb-full").onclick = async () => {
    const immersive = !document.body.classList.contains("immersive");
    document.body.classList.toggle("immersive", immersive);
    tb.classList.remove("open");
    closePanels();
    syncPanelHeight();
    if (immersive) {
      try {
        await document.documentElement.requestFullscreen?.({ navigationUI: "hide" });
        await screen.orientation?.lock?.("landscape");
      } catch {}
      if (!document.fullscreenElement && /iPhone|iPod/.test(navigator.userAgent) && !navigator.standalone) {
        toast("iPhone: Share → Add to Home Screen for true fullscreen");
      }
    } else if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
    setTimeout(() => input.layout(), 300);
  };
  document.addEventListener("fullscreenchange", () => {
    if (!document.fullscreenElement) document.body.classList.remove("immersive");
    setTimeout(() => input.layout(), 200);
  });

  $("#tb-zoom").onclick = () => input.resetZoom();
  $("#tb-disconnect").onclick = () => {
    keyboard.releaseAll();
    input.releaseAll($("#mousebar"));
    session.close();
    leaveSession();
    setLoginStatus("Disconnected");
  };

  // clipboard
  $("#clip-to-phone").onclick = async () => {
    try { await navigator.clipboard.writeText($("#clip-pc").value); toast("Copied to phone"); }
    catch { $("#clip-pc").select(); document.execCommand("copy"); toast("Copied"); }
  };
  $("#clip-paste").onclick = async () => {
    try { $("#clip-phone").value = await navigator.clipboard.readText(); }
    catch { toast("Long-press the box and choose Paste"); }
  };
  $("#clip-send").onclick = () => {
    session.sendCtl({ t: "clip", s: $("#clip-phone").value });
    toast("Sent. Press Ctrl+V on the PC");
  };
  $("#clip-type").onclick = () => {
    session.sendCtl({ t: "txt", s: $("#clip-phone").value.replace(/\n/g, "\r") });
    toast("Typing on PC…");
  };

  // settings
  const q = localStorage.getItem("rc.quality") || "auto";
  setQualityUi(q);
  document.querySelectorAll("#quality button").forEach((b) => {
    b.onclick = () => {
      localStorage.setItem("rc.quality", b.dataset.q);
      setQualityUi(b.dataset.q);
      session.sendCtl({ t: "q", v: b.dataset.q });
    };
  });
  const sens = $("#sens");
  sens.value = input.sensitivity;
  $("#sens-val").textContent = `${(+sens.value).toFixed(1)}×`;
  sens.oninput = () => {
    input.sensitivity = +sens.value;
    localStorage.setItem("rc.sensitivity", sens.value);
    $("#sens-val").textContent = `${(+sens.value).toFixed(1)}×`;
  };
  for (const id of ["audio-on", "stats-on", "phys-on"]) {
    const el = $(`#${id}`);
    const stored = localStorage.getItem(`rc.${id}`);
    if (stored != null) el.checked = stored === "1";
    el.onchange = () => {
      localStorage.setItem(`rc.${id}`, el.checked ? "1" : "0");
      if (id === "audio-on") { session.sendCtl({ t: "audio", on: el.checked }); enableSound(); }
      if (id === "phys-on") session.sendCtl({ t: "phys", on: el.checked });
      if (id === "stats-on") $("#stats").hidden = !el.checked;
    };
  }
  const uiState = { input, keyboard, shortcuts, files, blocked: false };
  $("#block-input").onclick = () => session.sendCtl({ t: "act", a: uiState.blocked ? "unblockInput" : "blockInput" });
  $("#sound-btn").onclick = () => {
    if (session?.relay) { session.relay.resumeAudio(); return; } // the button hides once sound runs
    const v = $("#screen");
    v.muted = false;
    v.play().catch(() => {});
    $("#sound-btn").hidden = true;
  };

  // someone-at-the-PC alert
  document.querySelectorAll("#phys-alert [data-pa]").forEach((b) => {
    b.onclick = () => {
      const a = b.dataset.pa;
      if (a === "lock") session.sendCtl({ t: "act", a: "lock" });
      if (a === "block") session.sendCtl({ t: "act", a: "blockInput" });
      if (a === "shutdown") {
        if (!b.classList.contains("confirming")) {
          b.classList.add("confirming");
          b.textContent = "Tap again to shut down";
          setTimeout(() => { b.classList.remove("confirming"); b.textContent = "Shut down"; }, 3000);
          return;
        }
        session.sendCtl({ t: "act", a: "shutdown" });
      }
      if (a === "dismiss") {
        localStorage.setItem(PHYS_SNOOZE, String(Date.now() + PHYS_SNOOZE_MS));
        toast("PC-use alerts paused for 10 minutes");
      }
      clearTimeout(physHideTimer);
      $("#phys-alert").hidden = true;
    };
  });

  return uiState;
}

// Auto-connect if this phone remembers a PC.
showSavedState();
if (loadSaved() && !location.hash.includes("nologin")) {
  $("#login-form").requestSubmit();
}

if ("serviceWorker" in navigator && location.protocol === "https:") {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}

// ---------- page zoom ----------
// The page itself must never zoom (iOS ignores user-scalable=no): only the PC picture zooms.
for (const ev of ["gesturestart", "gesturechange", "gestureend"]) {
  document.addEventListener(ev, (e) => e.preventDefault(), { passive: false });
}
document.addEventListener("touchmove", (e) => {
  if (e.touches.length > 1 && !e.target.closest?.("#stage")) e.preventDefault();
}, { passive: false });
document.addEventListener("dblclick", (e) => e.preventDefault(), { passive: false });

// Triple-tap anywhere outside the PC picture (the picture handles its own) undoes any zoom:
// the page's, if the browser zoomed it anyway, and the picture's.
const viewportMeta = document.querySelector('meta[name="viewport"]');
function resetPageZoom() {
  const c = viewportMeta.content;
  viewportMeta.content = c.replace(/maximum-scale=[^,]*/, "maximum-scale=1.0001");
  requestAnimationFrame(() => (viewportMeta.content = c));
  window.scrollTo(0, 0);
}
let outerTaps = { n: 0, t: 0, x: 0, y: 0 };
document.addEventListener("touchend", (e) => {
  if (e.touches.length || e.changedTouches.length !== 1) return;
  const inStage = !!e.target.closest?.("#stage");
  const t = e.changedTouches[0];
  const now = performance.now();
  const near = Math.hypot(t.clientX - outerTaps.x, t.clientY - outerTaps.y) < 40;
  outerTaps = { n: now - outerTaps.t < 300 && near ? outerTaps.n + 1 : 1, t: now, x: t.clientX, y: t.clientY };
  if (outerTaps.n < 3) return;
  outerTaps.n = 0;
  if ((window.visualViewport?.scale ?? 1) > 1.01) resetPageZoom();
  if (!inStage) ui?.input.resetZoom();
}, { passive: true });
