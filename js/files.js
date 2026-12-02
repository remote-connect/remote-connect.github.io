// File transfer: browse the PC, download to the phone, upload from the phone.
// Listing goes over the "ctl" channel; file bytes go over the separate "file" channel
// so a big transfer never delays your mouse and keyboard.

const CHUNK = 16 * 1024;
const HIGH_WATER = 1 << 20;

export class Files {
  constructor(session, { panel, toast }) {
    this.session = session;
    this.panel = panel;
    this.toast = toast;
    this.path = "";
    this.downloads = new Map();
    this.uploadQueue = [];
    this.uploading = null;
    this.render({ path: "", entries: [] });
  }

  open() {
    this.list(this.path);
  }

  list(path) {
    this.session.sendCtl({ t: "fs.list", path });
  }

  // ctl messages from the PC
  onCtl(m) {
    if (m.t === "fs.list") {
      if (m.error) { this.toast(m.error); return; }
      this.path = m.path;
      this.render(m);
    } else if (m.t === "up.done") {
      this.toast(`Saved to ${m.path}`);
      this.finishUpload(true);
      if (this.path && m.path.startsWith(this.path)) this.list(this.path);
    } else if (m.t === "up.err") {
      this.toast(`Upload failed: ${m.error}`);
      this.finishUpload(false);
    }
  }

  // file channel messages (JSON strings + binary chunks)
  onFile(data) {
    if (typeof data === "string") {
      const m = JSON.parse(data);
      if (m.t === "down.begin") {
        this.current = { id: m.id, name: m.name, size: m.size, parts: [], got: 0 };
        this.progress(m.name, 0, m.size, "down");
      } else if (m.t === "down.end" && this.current) {
        const d = this.current;
        this.current = null;
        this.saveBlob(new Blob(d.parts), d.name);
        this.progress(d.name, d.size, d.size, "down", true);
      } else if (m.t === "down.err") {
        this.toast(`Download failed: ${m.error}`);
        this.current = null;
      }
      return;
    }
    const d = this.current;
    if (!d) return;
    d.parts.push(data);
    d.got += data.byteLength;
    this.progress(d.name, d.got, d.size, "down");
  }

  saveBlob(blob, name) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 60_000);
  }

  download(path) {
    this.session.sendCtl({ t: "fs.get", path, id: Date.now().toString(36) });
  }

  pickUpload() {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.onchange = () => {
      for (const f of input.files) this.uploadQueue.push({ file: f, dir: this.path });
      this.pump();
    };
    input.click();
  }

  async pump() {
    if (this.uploading || !this.uploadQueue.length) return;
    const ch = this.session.file;
    if (!ch || ch.readyState !== "open") { this.toast("Not connected"); return; }
    const { file, dir } = this.uploadQueue.shift();
    const id = Date.now().toString(36);
    this.uploading = { id, name: file.name };
    ch.bufferedAmountLowThreshold = HIGH_WATER / 2;
    ch.send(JSON.stringify({ t: "up.begin", id, name: file.name, size: file.size, dir }));
    let off = 0;
    try {
      while (off < file.size) {
        if (ch.bufferedAmount > HIGH_WATER) {
          await new Promise((r) => ch.addEventListener("bufferedamountlow", r, { once: true }));
        }
        const buf = await file.slice(off, off + CHUNK).arrayBuffer();
        ch.send(buf);
        off += buf.byteLength;
        this.progress(file.name, off, file.size, "up");
      }
      ch.send(JSON.stringify({ t: "up.end", id }));
    } catch (e) {
      this.toast(`Upload failed: ${e.message}`);
      this.finishUpload(false);
    }
  }

  finishUpload() {
    this.uploading = null;
    this.pump();
  }

  progress(name, done, total, dir, finished) {
    let el = this.panel.querySelector(`.xfer[data-name="${CSS.escape(dir + name)}"]`);
    const list = this.panel.querySelector(".xfers");
    if (!el && list) {
      el = document.createElement("div");
      el.className = "xfer";
      el.dataset.name = dir + name;
      el.innerHTML = `<span class="xn"></span><progress max="1"></progress>`;
      el.querySelector(".xn").textContent = `${dir === "up" ? "To PC:" : "To phone:"} ${name}`;
      list.prepend(el);
    }
    if (!el) return;
    el.querySelector("progress").value = total ? done / total : 1;
    if (finished || done >= total) el.classList.add("done");
  }

  render(m) {
    const p = this.panel;
    const crumbs = m.path ? m.path.split("\\").filter(Boolean) : [];
    p.innerHTML = `
      <div class="fs-head">
        <button data-up ${m.path ? "" : "disabled"}><svg class="i"><use href="#i-up"/></svg>Up</button>
        <div class="crumbs">${m.path ? escapeHtml(m.path) : "This PC"}</div>
        <button class="primary" data-upload>Upload here</button>
      </div>
      <div class="fs-list"></div>
      <div class="xfers"></div>`;
    const list = p.querySelector(".fs-list");
    for (const e of m.entries || []) {
      const row = document.createElement("button");
      row.className = "fs-row";
      row.innerHTML = `<svg class="i fi"><use href="#i-${e.d ? "folder" : "file"}"/></svg><span class="fn"></span><span class="fs">${e.d ? "" : fmtSize(e.s)}</span>`;
      row.querySelector(".fn").textContent = e.label || e.n;
      row.onclick = () => {
        const full = e.full || (m.path ? m.path.replace(/\\?$/, "\\") + e.n : e.n);
        if (e.d) this.list(full);
        else if (confirm(`Download ${e.n} (${fmtSize(e.s)})?`)) this.download(full);
      };
      list.appendChild(row);
    }
    if (!m.entries?.length) list.innerHTML = `<div class="empty">${m.path ? "Empty folder" : "Loading…"}</div>`;
    p.querySelector("[data-up]").onclick = () => {
      if (!crumbs.length) return;
      const parent = m.parent ?? "";
      this.list(parent);
    };
    p.querySelector("[data-upload]").onclick = () => this.pickUpload();
  }
}

function fmtSize(n) {
  if (n == null) return "";
  const u = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(i ? 1 : 0)} ${u[i]}`;
}

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}
