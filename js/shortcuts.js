// Shortcuts panel: a library of ready-made shortcuts + your own key combos.
// Your panel layout is saved on the PC, so every phone sees the same shortcuts.

const C = "ControlLeft", S = "ShiftLeft", A = "AltLeft", W = "MetaLeft";

export const PRESETS = [
  // power & session
  { id: "lock", name: "Lock PC", action: "lock", group: "Power" },
  { id: "sas", name: "Ctrl+Alt+Del", action: "sas", group: "Power" },
  { id: "monitoroff", name: "Screen off", action: "monitorOff", group: "Power" },
  { id: "restart", name: "Restart PC", action: "restart", confirm: true, group: "Power" },
  { id: "shutdown", name: "Shut down", action: "shutdown", confirm: true, group: "Power" },
  { id: "signout", name: "Sign out", action: "signout", confirm: true, group: "Power" },
  // windows
  { id: "taskmgr", name: "Task Manager", keys: [C, S, "Escape"], group: "Windows" },
  { id: "desktop", name: "Show desktop", keys: [W, "KeyD"], group: "Windows" },
  { id: "alttab", name: "Alt+Tab", keys: [A, "Tab"], group: "Windows" },
  { id: "taskview", name: "Task view", keys: [W, "Tab"], group: "Windows" },
  { id: "altf4", name: "Close (Alt+F4)", keys: [A, "F4"], group: "Windows" },
  { id: "start", name: "Start menu", keys: [W], group: "Windows" },
  { id: "run", name: "Run", keys: [W, "KeyR"], group: "Windows" },
  { id: "explorer", name: "File Explorer", keys: [W, "KeyE"], group: "Windows" },
  { id: "settings", name: "Settings", keys: [W, "KeyI"], group: "Windows" },
  { id: "maximize", name: "Maximize", keys: [W, "ArrowUp"], group: "Windows" },
  { id: "minimize", name: "Minimize", keys: [W, "ArrowDown"], group: "Windows" },
  { id: "snapleft", name: "Snap left", keys: [W, "ArrowLeft"], group: "Windows" },
  { id: "snapright", name: "Snap right", keys: [W, "ArrowRight"], group: "Windows" },
  { id: "fullscreen", name: "Alt+Enter", keys: [A, "Enter"], group: "Windows" },
  { id: "lang", name: "Switch language", keys: [A, S], group: "Windows" },
  { id: "lang2", name: "Win+Space", keys: [W, "Space"], group: "Windows" },
  { id: "emoji", name: "Emoji", keys: [W, "Period"], group: "Windows" },
  { id: "cliphist", name: "Clipboard history", keys: [W, "KeyV"], group: "Windows" },
  { id: "snip", name: "Snip screenshot", keys: [W, S, "KeyS"], group: "Windows" },
  { id: "prtsc", name: "Print Screen", keys: ["PrintScreen"], group: "Windows" },
  // editing
  { id: "copy", name: "Copy", keys: [C, "KeyC"], group: "Editing" },
  { id: "paste", name: "Paste", keys: [C, "KeyV"], group: "Editing" },
  { id: "cut", name: "Cut", keys: [C, "KeyX"], group: "Editing" },
  { id: "undo", name: "Undo", keys: [C, "KeyZ"], group: "Editing" },
  { id: "redo", name: "Redo", keys: [C, "KeyY"], group: "Editing" },
  { id: "selectall", name: "Select all", keys: [C, "KeyA"], group: "Editing" },
  { id: "save", name: "Save", keys: [C, "KeyS"], group: "Editing" },
  { id: "find", name: "Find", keys: [C, "KeyF"], group: "Editing" },
  // browser
  { id: "newtab", name: "New tab", keys: [C, "KeyT"], group: "Browser" },
  { id: "closetab", name: "Close tab", keys: [C, "KeyW"], group: "Browser" },
  { id: "reopentab", name: "Reopen tab", keys: [C, S, "KeyT"], group: "Browser" },
  { id: "refresh", name: "Refresh", keys: ["F5"], group: "Browser" },
  { id: "cleardata", name: "Ctrl+Shift+Del", keys: [C, S, "Delete"], group: "Browser" },
  // media
  { id: "playpause", name: "Play / Pause", keys: ["MediaPlayPause"], group: "Media" },
  { id: "next", name: "Next track", keys: ["MediaTrackNext"], group: "Media" },
  { id: "volup", name: "Volume up", keys: ["AudioVolumeUp"], group: "Media" },
  { id: "voldown", name: "Volume down", keys: ["AudioVolumeDown"], group: "Media" },
  { id: "mute", name: "Mute", keys: ["AudioVolumeMute"], group: "Media" },
];

const DEFAULT_LAYOUT = ["lock", "sas", "taskmgr", "desktop", "alttab", "altf4", "start", "explorer", "copy", "paste", "lang", "snip", "shutdown"];

export const KEY_NAMES = {
  ControlLeft: "Ctrl", ShiftLeft: "Shift", AltLeft: "Alt", MetaLeft: "Win", AltRight: "AltGr",
  Escape: "Esc", Backspace: "Backspace", Enter: "Enter", Space: "Space", Tab: "Tab", Delete: "Del",
  Insert: "Ins", Home: "Home", End: "End", PageUp: "PgUp", PageDown: "PgDn", PrintScreen: "PrtSc",
  ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→", CapsLock: "Caps", ContextMenu: "Menu",
  Backquote: "`", Minus: "-", Equal: "=", BracketLeft: "[", BracketRight: "]", Backslash: "\\",
  Semicolon: ";", Quote: "'", Comma: ",", Period: ".", Slash: "/", Pause: "Pause", ScrollLock: "ScrLk", NumLock: "NumLk",
  AudioVolumeUp: "Vol+", AudioVolumeDown: "Vol-", AudioVolumeMute: "Mute",
  MediaPlayPause: "Play/Pause", MediaTrackNext: "Next", MediaTrackPrevious: "Prev",
};
for (const c of "ABCDEFGHIJKLMNOPQRSTUVWXYZ") KEY_NAMES[`Key${c}`] = c;
for (let i = 0; i <= 9; i++) KEY_NAMES[`Digit${i}`] = String(i);
for (let i = 1; i <= 12; i++) KEY_NAMES[`F${i}`] = `F${i}`;

export const comboLabel = (keys) => keys.map((k) => KEY_NAMES[k] || k).join(" + ");

const MAIN_KEY_CHOICES = Object.keys(KEY_NAMES).filter((k) => !["ControlLeft", "ShiftLeft", "AltLeft", "MetaLeft"].includes(k));

export class Shortcuts {
  constructor(session, keyboard, { panel, editor, toast }) {
    this.session = session;
    this.keyboard = keyboard;
    this.panel = panel;
    this.editor = editor;
    this.toast = toast;
    this.editing = false;
    this.custom = [];
    this.layout = [...DEFAULT_LAYOUT];
    try {
      const saved = JSON.parse(localStorage.getItem("rc.shortcuts") || "null");
      if (saved) { this.layout = saved.layout; this.custom = saved.custom; }
    } catch {}
    this.render();
  }

  // PC is the source of truth once connected.
  load(data) {
    if (!data || !Array.isArray(data.layout)) {
      this.save(); // first time on this PC: push what we have
      return;
    }
    this.layout = data.layout;
    this.custom = data.custom || [];
    localStorage.setItem("rc.shortcuts", JSON.stringify({ layout: this.layout, custom: this.custom }));
    this.render();
  }

  save() {
    const data = { layout: this.layout, custom: this.custom };
    localStorage.setItem("rc.shortcuts", JSON.stringify(data));
    this.session.sendCtl({ t: "sc.set", data });
  }

  find(id) {
    return PRESETS.find((p) => p.id === id) || this.custom.find((c) => c.id === id);
  }

  run(sc, btn) {
    if (sc.confirm && !btn.classList.contains("confirming")) {
      btn.classList.add("confirming");
      btn.querySelector(".sc-name").textContent = "Tap again";
      setTimeout(() => this.render(), 2500);
      return;
    }
    navigator.vibrate?.(12);
    if (sc.action === "sas") this.session.sendCtl({ t: "sas" });
    else if (sc.action) this.session.sendCtl({ t: "act", a: sc.action });
    else if (sc.keys) this.keyboard.combo(sc.keys);
    this.toast?.(sc.name);
    if (sc.confirm) this.render();
  }

  render() {
    const p = this.panel;
    p.innerHTML = "";
    const grid = document.createElement("div");
    grid.className = "sc-grid";
    this.layout.forEach((id, idx) => {
      const sc = this.find(id);
      if (!sc) return;
      const b = document.createElement("button");
      b.className = "sc-btn" + (sc.confirm ? " danger" : "");
      b.innerHTML = `<span class="sc-name"></span>
        <span class="sc-keys"></span>`;
      b.querySelector(".sc-name").textContent = sc.name;
      b.querySelector(".sc-keys").textContent = sc.keys ? comboLabel(sc.keys) : "";
      if (this.editing) {
        b.classList.add("editing");
        const ctrl = document.createElement("span");
        ctrl.className = "sc-edit";
        ctrl.innerHTML = `<i data-m="-1">‹</i><i data-m="x">Remove</i><i data-m="1">›</i>`;
        ctrl.addEventListener("click", (e) => {
          e.stopPropagation();
          const m = e.target.dataset.m;
          if (m === "x") this.layout.splice(idx, 1);
          else {
            const j = idx + +m;
            if (j >= 0 && j < this.layout.length) [this.layout[idx], this.layout[j]] = [this.layout[j], this.layout[idx]];
          }
          this.save();
          this.render();
        });
        b.appendChild(ctrl);
      } else {
        b.addEventListener("click", () => this.run(sc, b));
      }
      grid.appendChild(b);
    });
    p.appendChild(grid);

    const bar = document.createElement("div");
    bar.className = "sc-bar";
    bar.innerHTML = `<button data-a="add">Add</button><button data-a="edit">${this.editing ? "Done" : "Edit"}</button>`;
    bar.querySelector('[data-a="add"]').onclick = () => this.openEditor();
    bar.querySelector('[data-a="edit"]').onclick = () => { this.editing = !this.editing; this.render(); };
    p.appendChild(bar);
  }

  openEditor() {
    const ed = this.editor;
    const groups = [...new Set(PRESETS.map((p) => p.group))];
    const presetHtml = groups.map((g) => `
      <h4>${g}</h4>
      <div class="lib">${PRESETS.filter((p) => p.group === g).map((p) => `
        <button class="lib-item ${this.layout.includes(p.id) ? "on" : ""}" data-id="${p.id}">
          ${p.name}<small>${p.keys ? comboLabel(p.keys) : ""}</small>
        </button>`).join("")}
      </div>`).join("");
    const customHtml = this.custom.map((c) => `
        <button class="lib-item ${this.layout.includes(c.id) ? "on" : ""}" data-id="${c.id}">
          ${escapeHtml(c.name)}<small>${comboLabel(c.keys)}</small>
          <i class="del" data-del="${c.id}">Delete</i>
        </button>`).join("");

    ed.innerHTML = `
      <div class="sheet">
        <header><h3>Add shortcuts</h3><button class="x" data-close aria-label="Close"><svg class="i"><use href="#i-close"/></svg></button></header>
        <section class="custom-builder">
          <h4>Make your own combo</h4>
          <div class="mods">
            ${["ControlLeft", "ShiftLeft", "AltLeft", "MetaLeft", "AltRight"].map((m) => `<label><input type="checkbox" value="${m}"> ${KEY_NAMES[m]}</label>`).join("")}
          </div>
          <div class="row">
            <select class="mainkey">
              <option value="">(modifiers only)</option>
              ${MAIN_KEY_CHOICES.map((k) => `<option value="${k}">${KEY_NAMES[k]}</option>`).join("")}
            </select>
            <input class="cname" placeholder="Name (optional)" maxlength="24">
          </div>
          <div class="row"><span class="preview">—</span><button class="primary" data-addcustom>Add combo</button></div>
          ${customHtml ? `<h4>Your combos</h4><div class="lib">${customHtml}</div>` : ""}
        </section>
        <section>${presetHtml}</section>
      </div>`;
    ed.hidden = false;

    const mods = () => [...ed.querySelectorAll(".mods input:checked")].map((i) => i.value);
    const keys = () => [...mods(), ed.querySelector(".mainkey").value].filter(Boolean);
    const upd = () => (ed.querySelector(".preview").textContent = keys().length ? comboLabel(keys()) : "—");
    ed.querySelectorAll(".mods input, .mainkey").forEach((i) => i.addEventListener("change", upd));

    ed.querySelector("[data-close]").onclick = () => (ed.hidden = true);
    ed.querySelector("[data-addcustom]").onclick = () => {
      const k = keys();
      if (!k.length) return;
      const name = ed.querySelector(".cname").value.trim() || comboLabel(k);
      const id = "c" + Date.now().toString(36);
      this.custom.push({ id, name, keys: k });
      this.layout.push(id);
      this.save();
      this.render();
      this.openEditor();
    };
    ed.querySelectorAll(".lib-item").forEach((b) =>
      b.addEventListener("click", (e) => {
        const del = e.target.dataset?.del;
        if (del) {
          this.custom = this.custom.filter((c) => c.id !== del);
          this.layout = this.layout.filter((x) => x !== del);
        } else {
          const id = b.dataset.id;
          const i = this.layout.indexOf(id);
          if (i >= 0) this.layout.splice(i, 1); else this.layout.push(id);
        }
        this.save();
        this.render();
        this.openEditor();
      }),
    );
  }
}

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}
