// On-screen PC keyboard + the phone's own keyboard for fast typing + physical keyboards.
//
// Modifiers (Ctrl, Shift, Alt, Win):
//   tap        = one-shot: held for the next key, then released     (Ctrl → C  = copy)
//   double-tap = locked: stays held until you tap it again           (Ctrl Shift locked → Del)
// Any key: tap "Hold" first, then the key → that key stays held down until tapped again.
// Holding your finger on a key holds the key (with auto-repeat for arrows, Backspace…).

const MODS = new Set(["ControlLeft", "ShiftLeft", "AltLeft", "MetaLeft", "ControlRight", "ShiftRight", "AltRight"]);
const REPEAT = new Set(["Backspace", "Delete", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Space", "Enter", "PageUp", "PageDown", "Tab"]);
const DOUBLE_TAP = 320;

// [code, label, flex, shiftLabel]
const MAIN = [
  [["Escape", "Esc", 1.2], ["Backquote", "`", 1, "~"], ["Digit1", "1", 1, "!"], ["Digit2", "2", 1, "@"], ["Digit3", "3", 1, "#"], ["Digit4", "4", 1, "$"], ["Digit5", "5", 1, "%"], ["Digit6", "6", 1, "^"], ["Digit7", "7", 1, "&"], ["Digit8", "8", 1, "*"], ["Digit9", "9", 1, "("], ["Digit0", "0", 1, ")"], ["Minus", "-", 1, "_"], ["Equal", "=", 1, "+"], ["Backspace", "⌫", 1.6]],
  [["Tab", "Tab", 1.5], ...[..."QWERTYUIOP"].map((c) => [`Key${c}`, c, 1]), ["BracketLeft", "[", 1, "{"], ["BracketRight", "]", 1, "}"], ["Backslash", "\\", 1.3, "|"]],
  [["CapsLock", "Caps", 1.8], ...[..."ASDFGHJKL"].map((c) => [`Key${c}`, c, 1]), ["Semicolon", ";", 1, ":"], ["Quote", "'", 1, "\""], ["Enter", "Enter", 2]],
  [["ShiftLeft", "Shift", 2.3], ...[..."ZXCVBNM"].map((c) => [`Key${c}`, c, 1]), ["Comma", ",", 1, "<"], ["Period", ".", 1, ">"], ["Slash", "/", 1, "?"], ["ArrowUp", "↑", 1], ["Delete", "Del", 1.3]],
  [["ControlLeft", "Ctrl", 1.4], ["MetaLeft", "Win", 1.4], ["AltLeft", "Alt", 1.3], ["Space", "", 5.2], ["AltRight", "AltGr", 1.3], ["@hold", "Hold", 1.3], ["ArrowLeft", "←", 1], ["ArrowDown", "↓", 1], ["ArrowRight", "→", 1]],
];

const FN = [
  [["Escape", "Esc", 1.2], ...Array.from({ length: 12 }, (_, i) => [`F${i + 1}`, `F${i + 1}`, 1])],
  [["PrintScreen", "PrtSc", 1.2], ["ScrollLock", "ScrLk", 1.2], ["Pause", "Pause", 1.2], ["Insert", "Ins", 1], ["Home", "Home", 1], ["PageUp", "PgUp", 1], ["NumLock", "NumLk", 1.2]],
  [["ContextMenu", "Menu", 1.4], ["Delete", "Del", 1], ["End", "End", 1], ["PageDown", "PgDn", 1], ["AudioVolumeMute", "Mute", 1], ["AudioVolumeDown", "Vol-", 1], ["AudioVolumeUp", "Vol+", 1]],
  [["MediaTrackPrevious", "Prev", 1], ["MediaPlayPause", "Play", 1], ["MediaTrackNext", "Next", 1], ["ShiftLeft", "Shift", 1.6], ["ArrowUp", "↑", 1], ["Enter", "Enter", 1.6]],
  [["ControlLeft", "Ctrl", 1.4], ["MetaLeft", "Win", 1.4], ["AltLeft", "Alt", 1.3], ["Space", "", 3], ["@hold", "Hold", 1.3], ["ArrowLeft", "←", 1], ["ArrowDown", "↓", 1], ["ArrowRight", "→", 1]],
];

export class Keyboard {
  constructor(session, { panel, textInput, onHeldChange }) {
    this.session = session;
    this.panel = panel;
    this.textInput = textInput;
    this.onHeldChange = onHeldChange || (() => {});
    this.oneShot = new Set();   // modifiers armed for the next key
    this.locked = new Set();    // keys held until tapped again
    this.down = new Set();      // every key we've sent keydown for
    this.lastTap = new Map();
    this.holdNext = false;
    this.page = "main";
    this.render();
    this.bindTextInput();
    this.bindPhysical();
  }

  send(code, d) {
    if (d) this.down.add(code); else this.down.delete(code);
    this.session.sendCtl({ t: "k", c: code, d });
  }

  render() {
    const rows = this.page === "main" ? MAIN : FN;
    this.panel.innerHTML = "";
    for (const row of rows) {
      const r = document.createElement("div");
      r.className = "kb-row";
      for (const [code, label, flex, shiftLabel] of row) {
        const k = document.createElement("button");
        k.className = "key";
        k.dataset.code = code;
        k.style.flex = flex;
        if (shiftLabel) {
          k.innerHTML = `<small>${shiftLabel}</small><span>${label}</span>`;
        } else {
          k.textContent = label;
        }
        if (MODS.has(code)) k.classList.add("mod");
        r.appendChild(k);
      }
      this.panel.appendChild(r);
    }
    const tools = document.createElement("div");
    tools.className = "kb-row kb-tools";
    tools.innerHTML = `
      <button class="key" data-act="page">${this.page === "main" ? "Fn / Nav" : "ABC"}</button>
      <button class="key" data-act="type">Aa Phone keyboard</button>
      <button class="key" data-act="release">Release all</button>
      <button class="key" data-act="close">Hide</button>`;
    this.panel.appendChild(tools);

    this.panel.querySelectorAll(".key[data-code]").forEach((k) => {
      k.addEventListener("pointerdown", (e) => { e.preventDefault(); this.press(k.dataset.code, k); });
      k.addEventListener("pointerup", (e) => { e.preventDefault(); this.lift(k.dataset.code, k); });
      k.addEventListener("pointercancel", () => this.lift(k.dataset.code, k));
      k.addEventListener("pointerleave", () => this.lift(k.dataset.code, k));
    });
    this.panel.querySelectorAll("[data-act]").forEach((b) =>
      b.addEventListener("click", (e) => {
        e.preventDefault();
        const a = b.dataset.act;
        if (a === "page") { this.page = this.page === "main" ? "fn" : "main"; this.render(); }
        if (a === "type") this.focusText();
        if (a === "release") this.releaseAll();
        if (a === "close") this.panel.dispatchEvent(new CustomEvent("close", { bubbles: true }));
      }),
    );
    this.refresh();
  }

  refresh() {
    this.panel.querySelectorAll(".key[data-code]").forEach((k) => {
      const c = k.dataset.code;
      k.classList.toggle("armed", this.oneShot.has(c));
      k.classList.toggle("locked", this.locked.has(c));
      if (c === "@hold") k.classList.toggle("armed", this.holdNext);
    });
    const shift = this.down.has("ShiftLeft") || this.down.has("ShiftRight");
    this.panel.classList.toggle("shifted", shift);
    this.onHeldChange([...this.locked, ...this.oneShot]);
  }

  press(code, el) {
    navigator.vibrate?.(8);
    if (code === "@hold") { this.holdNext = !this.holdNext; this.refresh(); return; }
    const now = performance.now();
    const isDouble = now - (this.lastTap.get(code) || 0) < DOUBLE_TAP;
    this.lastTap.set(code, now);

    // Tapping a locked key releases it.
    if (this.locked.has(code)) {
      this.locked.delete(code);
      this.send(code, false);
      this.lastTap.set(code, 0);
      this.refresh();
      return;
    }

    if (this.holdNext) {
      this.holdNext = false;
      this.locked.add(code);
      this.send(code, true);
      this.refresh();
      return;
    }

    if (MODS.has(code)) {
      if (this.oneShot.has(code)) {
        if (isDouble) {
          // second tap of a double-tap: promote to locked
          this.oneShot.delete(code);
          this.locked.add(code);
          navigator.vibrate?.([10, 40, 10]);
        } else {
          // tapping an armed modifier again: release it (completes combos like Alt+Shift)
          this.oneShot.delete(code);
          this.send(code, false);
        }
      } else {
        this.oneShot.add(code);
        this.send(code, true);
      }
      this.refresh();
      return;
    }

    // Normal key: down now, up when the finger lifts.
    el?.classList.add("pressed");
    this.send(code, true);
    if (REPEAT.has(code)) {
      clearTimeout(this.repeatDelay);
      clearInterval(this.repeatTimer);
      this.repeatDelay = setTimeout(() => {
        this.repeatTimer = setInterval(() => this.session.sendCtl({ t: "k", c: code, d: true }), 40);
      }, 450);
    }
    this.activeKey = code;
  }

  lift(code, el) {
    if (this.activeKey !== code) return;
    this.activeKey = null;
    el?.classList.remove("pressed");
    clearTimeout(this.repeatDelay);
    clearInterval(this.repeatTimer);
    this.send(code, false);
    this.releaseOneShot();
  }

  releaseOneShot() {
    if (!this.oneShot.size) return;
    for (const m of [...this.oneShot].reverse()) this.send(m, false);
    this.oneShot.clear();
    this.refresh();
  }

  // Press a combo like ["ControlLeft","ShiftLeft","Escape"] (used by shortcuts).
  combo(codes) {
    for (const c of codes) this.session.sendCtl({ t: "k", c, d: true });
    for (const c of [...codes].reverse()) this.session.sendCtl({ t: "k", c, d: false });
    this.releaseOneShot();
  }

  releaseAll() {
    clearTimeout(this.repeatDelay);
    clearInterval(this.repeatTimer);
    for (const c of this.down) this.session.sendCtl({ t: "k", c, d: false });
    this.down.clear();
    this.oneShot.clear();
    this.locked.clear();
    this.holdNext = false;
    this.session.sendCtl({ t: "act", a: "releaseAll" });
    this.refresh();
  }

  // ---------- the phone's own keyboard (fast typing, emoji, other languages) ----------
  focusText() {
    this.textInput.value = "";
    this.shadow = "";
    this.textInput.focus();
  }

  bindTextInput() {
    const ta = this.textInput;
    this.shadow = "";
    let composing = false;
    ta.addEventListener("compositionstart", () => (composing = true));
    ta.addEventListener("compositionend", () => { composing = false; sync(); });
    ta.addEventListener("keydown", (e) => {
      // Keys that don't produce text still need to reach the PC.
      const special = ["Enter", "Backspace", "Tab", "Escape", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Delete"];
      if (special.includes(e.key) && !composing && ta.value === "") {
        e.preventDefault();
        const code = e.key === "Enter" ? "Enter" : e.code || e.key;
        this.session.sendCtl({ t: "k", c: code, d: true });
        this.session.sendCtl({ t: "k", c: code, d: false });
      } else if (e.key === "Enter" && !composing) {
        e.preventDefault();
        sync();
        this.session.sendCtl({ t: "k", c: "Enter", d: true });
        this.session.sendCtl({ t: "k", c: "Enter", d: false });
        ta.value = ""; this.shadow = "";
      }
    });
    const sync = () => {
      const now = ta.value;
      const old = this.shadow;
      let i = 0;
      while (i < old.length && i < now.length && old[i] === now[i]) i++;
      const removed = [...old.slice(i)].length;
      const added = now.slice(i);
      for (let n = 0; n < removed; n++) {
        this.session.sendCtl({ t: "k", c: "Backspace", d: true });
        this.session.sendCtl({ t: "k", c: "Backspace", d: false });
      }
      if (added) this.session.sendCtl({ t: "txt", s: added.replace(/\n/g, "\r") });
      this.shadow = now;
      if (now.length > 64) { ta.value = ""; this.shadow = ""; }
    };
    ta.addEventListener("input", () => { if (!composing) sync(); });
  }

  // ---------- Bluetooth / laptop keyboard ----------
  bindPhysical() {
    const handler = (d) => (e) => {
      const t = e.target;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA")) return;
      if (!document.body.classList.contains("in-session")) return;
      if (!e.code) return;
      e.preventDefault();
      if (d && e.repeat) { this.session.sendCtl({ t: "k", c: e.code, d: true }); return; }
      this.send(e.code, d);
    };
    window.addEventListener("keydown", handler(true));
    window.addEventListener("keyup", handler(false));
    window.addEventListener("blur", () => {
      // Never leave keys stuck down on the PC if the browser loses focus.
      for (const c of this.down) if (!this.locked.has(c) && !this.oneShot.has(c)) this.send(c, false);
    });
  }
}
