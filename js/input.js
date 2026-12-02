// Touch → mouse. Two modes:
//   trackpad: the phone screen is a laptop touchpad (relative movement, precise)
//   touch:    tap exactly where you want to click (direct)
// Shared gestures:
//   pinch = zoom (and move while pinching) · two-finger drag = scroll, or move the view when zoomed in
//   two-finger tap / long press = right click · three-finger tap = middle click
//   triple tap = back to the whole screen, centred
// Mouse/trackpad on a laptop browser maps 1:1.

const TAP_MS = 250;
const TAP_SLOP = 8;
const LONG_PRESS_MS = 500;
const MULTI_TAP_GAP = 300;   // max time between taps of a double / triple tap
const MULTI_TAP_DIST = 40;   // and max distance (css px)
const TRIPLE_WAIT = 150;     // when zoomed in, the 2nd click of a double tap waits this long for a 3rd tap
const MAX_ZOOM = 6;
const WHEEL_PER_PX = 4;      // wheel units (120 = one notch) per css px of two-finger drag
const SETTLE_MS = 250;       // pointer reports from the PC are applied once the finger has been still this long
const PENDING_MAX_AGE = 1500; // a move not confirmed by the PC after this long is treated as lost

export class InputController {
  constructor(session, { stage, layer, video, cursor }) {
    this.session = session;
    this.stage = stage;
    this.layer = layer;
    this.video = video;
    this.cursorEl = cursor;
    this.mode = localStorage.getItem("rc.mouseMode") || "trackpad";
    this.sensitivity = parseFloat(localStorage.getItem("rc.sensitivity") || "1");
    this.screen = { w: 1920, h: 1080 };
    this.zoom = 1;
    this.tx = 0;
    this.ty = 0;
    this.base = 1;
    this.rect = { left: 0, top: 0, width: 1, height: 1 };
    this.pointers = new Map();
    this.gesture = null;
    this.heldButtons = new Set();
    this.taps = { n: 0, t: 0, x: 0, y: 0 };
    this.pendingClick = null; // delayed 2nd click of a double tap (zoomed in only)
    this.inertia = null;

    // cursor state (PC pixels)
    this.cur = { x: 960, y: 540, visible: true };
    this.reported = { x: 960, y: 540, seq: 0 };
    this.pending = []; // [{seq, dx, dy}] not yet acknowledged by PC
    this.moveSeq = 0;
    this.absSeq = 0;      // seq of the last absolute move (tap): older reports are out of date
    this.absAt = 0;
    this.settleTimer = null;
    this.acc = { dx: 0, dy: 0, wy: 0, wx: 0 };
    this.shapes = new Map();

    this.bind();
    this.layout();
  }

  setMode(mode) {
    this.mode = mode;
    localStorage.setItem("rc.mouseMode", mode);
  }

  setScreen(w, h) {
    this.screen = { w, h };
    this.layout();
  }

  // ---------- view transform ----------
  layout() {
    const r = this.stage.getBoundingClientRect();
    this.rect = { left: r.left, top: r.top, width: r.width || 1, height: r.height || 1 };
    const { w, h } = this.screen;
    this.base = Math.min(this.rect.width / w, this.rect.height / h);
    this.layer.style.width = `${w * this.base}px`;
    this.layer.style.height = `${h * this.base}px`;
    this.clampPan();
    this.applyTransform();
  }

  clampPan() {
    const W = this.rect.width, H = this.rect.height;
    const cw = this.screen.w * this.base * this.zoom;
    const ch = this.screen.h * this.base * this.zoom;
    this.tx = cw <= W ? (W - cw) / 2 : Math.min(0, Math.max(W - cw, this.tx));
    this.ty = ch <= H ? (H - ch) / 2 : Math.min(0, Math.max(H - ch, this.ty));
  }

  applyTransform() {
    this.layer.style.transform = `translate3d(${this.tx}px, ${this.ty}px, 0) scale(${this.zoom})`;
    this.drawCursor();
  }

  /** Whole screen, centred. Animated so it's clear what happened. */
  resetZoom() {
    this.zoom = 1;
    this.layer.classList.add("animate");
    clearTimeout(this.animTimer);
    this.animTimer = setTimeout(() => this.layer.classList.remove("animate"), 220);
    this.layout();
  }

  get zoomed() { return this.zoom > 1.01; }

  toPc(clientX, clientY) {
    const s = this.base * this.zoom;
    return {
      x: Math.max(0, Math.min(this.screen.w - 1, (clientX - this.rect.left - this.tx) / s)),
      y: Math.max(0, Math.min(this.screen.h - 1, (clientY - this.rect.top - this.ty) / s)),
    };
  }

  // Keep the cursor visible when zoomed in (trackpad mode).
  follow() {
    if (!this.zoomed) return;
    const s = this.base * this.zoom;
    const W = this.rect.width, H = this.rect.height;
    const px = this.cur.x * s + this.tx;
    const py = this.cur.y * s + this.ty;
    const m = Math.min(W, H) * 0.15;
    let moved = false;
    if (px < m) { this.tx += m - px; moved = true; }
    if (px > W - m) { this.tx -= px - (W - m); moved = true; }
    if (py < m) { this.ty += m - py; moved = true; }
    if (py > H - m) { this.ty -= py - (H - m); moved = true; }
    if (moved) { this.clampPan(); this.applyTransform(); }
  }

  // ---------- cursor overlay ----------
  onCursor(msg) {
    // msg: {x, y, v, s (last applied move seq), id (shape)}
    this.reported = { x: msg.x, y: msg.y, seq: msg.s ?? this.reported.seq };
    this.cur.visible = msg.v !== false;
    if (msg.id != null) this.setShape(msg.id);
    // While the finger is moving, the phone's own prediction is right and reports are already behind it
    // (they travel back over the network, and Windows can report the spot from one move earlier).
    // Taking them then makes the pointer jump back and forth, so line up only once movement stops.
    if (this.settleTimer) this.drawCursor();
    else this.settle();
  }

  /** Lines the pointer up with where the PC says it is, plus the moves the PC hasn't applied yet. */
  settle() {
    clearTimeout(this.settleTimer);
    this.settleTimer = null;
    const r = this.reported;
    const now = performance.now();
    // From before the last tap: out of date. Time-limited, since the PC's count restarts if the PC agent restarts.
    if (r.seq < this.absSeq && now - this.absAt < PENDING_MAX_AGE) { this.drawCursor(); return; }
    // Moves on the unreliable channel can be lost; after a while the PC's position is the truth.
    this.pending = this.pending.filter((p) => p.seq > r.seq && now - p.t < PENDING_MAX_AGE);
    let x = r.x, y = r.y;
    for (const p of this.pending) { x += p.dx; y += p.dy; }
    this.cur.x = this.clampX(x);
    this.cur.y = this.clampY(y);
    this.drawCursor();
  }

  /** Called on every local move: hold off reports until the finger has been still for SETTLE_MS. */
  holdReports() {
    clearTimeout(this.settleTimer);
    this.settleTimer = setTimeout(() => this.settle(), SETTLE_MS);
  }

  onCursorShape(msg) {
    // msg: {id, png (base64), hx, hy, w, h}
    this.shapes.set(msg.id, msg);
    if (this.shapeId === msg.id) this.setShape(msg.id, true);
  }

  setShape(id, force) {
    if (this.shapeId === id && !force) return;
    const s = this.shapes.get(id);
    this.shapeId = id;
    if (!s) return;
    this.cursorEl.src = `data:image/png;base64,${s.png}`;
    this.cursorEl.style.width = `${s.w}px`;
    this.cursorEl.style.height = `${s.h}px`;
    this.hot = { x: s.hx, y: s.hy };
    this.drawCursor();
  }

  clampX(x) { return Math.max(0, Math.min(this.screen.w - 1, x)); }
  clampY(y) { return Math.max(0, Math.min(this.screen.h - 1, y)); }

  drawCursor() {
    const el = this.cursorEl;
    el.style.display = this.cur.visible ? "block" : "none";
    const h = this.hot || { x: 0, y: 0 };
    const k = this.base;
    // The layer is scaled by zoom; keep the cursor close to its normal size instead of magnifying it.
    const s = (k * Math.min(this.zoom, 1.5)) / this.zoom;
    el.style.transform = `translate3d(${this.cur.x * k - h.x * s}px, ${this.cur.y * k - h.y * s}px, 0) scale(${s})`;
  }

  // ---------- sending (immediately: no waiting for the next animation frame) ----------
  sendRelative(dx, dy) {
    const a = this.acc;
    a.dx += dx;
    a.dy += dy;
    this.cur.x = this.clampX(this.cur.x + dx);
    this.cur.y = this.clampY(this.cur.y + dy);
    this.drawCursor();
    this.follow();
    this.holdReports();
    const ix = Math.round(a.dx), iy = Math.round(a.dy);
    if (!ix && !iy) return;
    a.dx -= ix; a.dy -= iy;
    const seq = ++this.moveSeq;
    this.pending.push({ seq, dx: ix, dy: iy, t: performance.now() });
    if (this.pending.length > 240) this.pending.shift();
    this.session.sendInput({ t: "mm", dx: ix, dy: iy, s: seq });
  }

  sendAbsolute(x, y) {
    this.acc.dx = this.acc.dy = 0;
    this.cur.x = x;
    this.cur.y = y;
    this.drawCursor();
    this.holdReports();
    // Absolute moves go on the ordered channel so a following click always lands where you tapped.
    this.absSeq = ++this.moveSeq;
    this.absAt = performance.now();
    this.session.sendCtl({ t: "ma", x: Math.round(x), y: Math.round(y), s: this.absSeq });
    this.pending = [];
  }

  wheel(dy, dx = 0) {
    const a = this.acc;
    a.wy += dy;
    a.wx += dx;
    const wy = Math.trunc(a.wy), wx = Math.trunc(a.wx);
    if (!wy && !wx) return;
    a.wy -= wy; a.wx -= wx;
    this.session.sendInput({ t: "wh", dy: wy, dx: wx });
  }

  button(b, down) {
    this.session.sendCtl({ t: "mb", b, d: down });
  }

  click(b = 0) {
    if (this.heldButtons.has(b)) return; // latched from the mouse bar: don't release it
    this.button(b, true);
    this.button(b, false);
  }

  // ---------- gestures ----------
  bind() {
    const st = this.stage;
    st.addEventListener("pointerdown", (e) => this.onDown(e));
    st.addEventListener("pointermove", (e) => this.onMove(e));
    st.addEventListener("pointerup", (e) => this.onUp(e));
    st.addEventListener("pointercancel", (e) => this.onUp(e, true));
    st.addEventListener("contextmenu", (e) => e.preventDefault());
    st.addEventListener("wheel", (e) => {
      e.preventDefault();
      if (e.ctrlKey) {
        // trackpad pinch on laptops
        this.zoomAt(e.clientX, e.clientY, this.zoom * Math.exp(-e.deltaY / 200));
        return;
      }
      const k = e.deltaMode === 1 ? 40 : 1;
      this.wheel((-e.deltaY * k * 120) / 100, (e.deltaX * k * 120) / 100);
    }, { passive: false });
    const relayout = () => this.layout();
    window.addEventListener("resize", relayout);
    window.visualViewport?.addEventListener("resize", relayout);
    window.addEventListener("orientationchange", () => setTimeout(relayout, 250));
  }

  zoomAt(cx, cy, z) {
    z = Math.max(1, Math.min(MAX_ZOOM, z));
    const p = this.toPc(cx, cy);
    this.zoom = z;
    this.tx = cx - this.rect.left - p.x * this.base * z;
    this.ty = cy - this.rect.top - p.y * this.base * z;
    this.clampPan();
    this.applyTransform();
  }

  stopInertia() {
    if (this.inertia) cancelAnimationFrame(this.inertia.raf);
    this.inertia = null;
  }

  flushPendingClick() {
    if (!this.pendingClick) return;
    clearTimeout(this.pendingClick.timer);
    this.pendingClick = null;
    this.click(0);
  }

  onDown(e) {
    e.preventDefault();
    this.stopInertia();
    try { this.stage.setPointerCapture(e.pointerId); } catch {} // never let a capture failure drop the touch

    if (e.pointerType === "mouse") {
      const p = this.toPc(e.clientX, e.clientY);
      this.sendAbsolute(p.x, p.y);
      this.button(e.button === 2 ? 2 : e.button === 1 ? 1 : 0, true);
      return;
    }

    const now = performance.now();
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, t: now });
    const n = this.pointers.size;

    if (n === 1) {
      // A waiting double-tap click stays on hold while this touch could still become the 3rd tap.
      if (this.pendingClick) clearTimeout(this.pendingClick.timer);
      this.gesture = {
        kind: "one",
        start: now,
        moved: false,
        // tap, then touch again quickly and move = drag (trackpad mode)
        dragArmed: this.mode === "trackpad" && now - this.taps.t < MULTI_TAP_GAP,
        dragging: false,
        lastX: e.clientX,
        lastY: e.clientY,
        lastT: now,
      };
      clearTimeout(this.longTimer);
      this.longTimer = setTimeout(() => this.onLongPress(), LONG_PRESS_MS);
      if (this.mode === "touch") {
        const p = this.toPc(e.clientX, e.clientY);
        this.sendAbsolute(p.x, p.y);
      }
    } else if (n === 2) {
      clearTimeout(this.longTimer);
      this.flushPendingClick();
      if (this.gesture?.dragging) this.button(0, false);
      const [a, b] = [...this.pointers.values()];
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      this.gesture = {
        kind: "two",
        start: now,
        startDist: Math.max(Math.hypot(a.x - b.x, a.y - b.y), 1),
        startZoom: this.zoom,
        startMid: mid,
        lastMid: mid,
        lastT: now,
        vy: 0,
        vx: 0,
        pcAnchor: this.toPc(mid.x, mid.y),
        classified: null, // "pinch" | "scroll"
        moved: false,
      };
    } else if (n === 3) {
      clearTimeout(this.longTimer);
      this.gesture = { kind: "three", start: now, moved: false };
    }
  }

  onMove(e) {
    if (e.pointerType === "mouse") {
      const p = this.toPc(e.clientX, e.clientY);
      this.sendAbsolute(p.x, p.y);
      return;
    }
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    p.x = e.clientX;
    p.y = e.clientY;
    const g = this.gesture;
    if (!g) return;

    if (g.kind === "one") {
      const dist = Math.hypot(p.x - p.sx, p.y - p.sy);
      if (!g.moved && dist > TAP_SLOP) {
        g.moved = true;
        clearTimeout(this.longTimer);
        this.flushPendingClick();
        if (g.dragArmed || this.mode === "touch") {
          g.dragging = true;
          this.button(0, true);
        }
      }
      if (!g.moved) return;
      if (this.mode === "trackpad") {
        const now = performance.now();
        const fdx = p.x - g.lastX, fdy = p.y - g.lastY;
        const dt = Math.max(now - g.lastT, 1);
        const k = (this.sensitivity * pointerGain(Math.hypot(fdx, fdy) / dt)) / (this.base * this.zoom);
        this.sendRelative(fdx * k, fdy * k);
        g.lastX = p.x; g.lastY = p.y; g.lastT = now;
      } else {
        const pc = this.toPc(p.x, p.y);
        this.sendAbsolute(pc.x, pc.y);
      }
    } else if (g.kind === "two" && this.pointers.size >= 2) {
      const [a, b] = [...this.pointers.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const trans = Math.hypot(mid.x - g.startMid.x, mid.y - g.startMid.y);
      const spread = Math.abs(dist - g.startDist);
      if (!g.classified && (trans > 10 || spread > 10)) {
        g.classified = spread > trans * 0.8 ? "pinch" : "scroll";
        g.moved = true;
      }
      const now = performance.now();
      const dx = mid.x - g.lastMid.x, dy = mid.y - g.lastMid.y;
      if (g.classified === "pinch") {
        // Zoom around the fingers; moving them together pans at the same time.
        const z = Math.max(1, Math.min(MAX_ZOOM, g.startZoom * (dist / g.startDist)));
        this.zoom = z;
        this.tx = mid.x - this.rect.left - g.pcAnchor.x * this.base * z;
        this.ty = mid.y - this.rect.top - g.pcAnchor.y * this.base * z;
        this.clampPan();
        this.applyTransform();
      } else if (g.classified === "scroll") {
        let sx = dx, sy = dy;
        if (this.zoomed) {
          // Zoomed in: move the view; whatever is left once it hits an edge scrolls the PC.
          const bx = this.tx, by = this.ty;
          this.tx += dx; this.ty += dy;
          this.clampPan();
          this.applyTransform();
          sx = dx - (this.tx - bx);
          sy = dy - (this.ty - by);
        }
        if (Math.abs(sy) > 0.01 || Math.abs(sx) > 0.01) this.wheel(sy * WHEEL_PER_PX, -sx * WHEEL_PER_PX); // natural scrolling
        const dt = Math.max(now - g.lastT, 1);
        g.vy = 0.7 * g.vy + 0.3 * (sy / dt);
        g.vx = 0.7 * g.vx + 0.3 * (sx / dt);
      }
      g.lastMid = mid;
      g.lastT = now;
    } else if (g.kind === "three") {
      g.moved = true;
    }
  }

  onLongPress() {
    const g = this.gesture;
    if (!g || g.kind !== "one" || g.moved) return;
    this.flushPendingClick();
    g.longPressed = true;
    navigator.vibrate?.(15);
    this.click(2);
  }

  onUp(e, cancelled) {
    if (e.pointerType === "mouse") {
      this.button(e.button === 2 ? 2 : e.button === 1 ? 1 : 0, false);
      return;
    }
    const p = this.pointers.get(e.pointerId);
    this.pointers.delete(e.pointerId);
    const g = this.gesture;
    if (!g || !p) return;
    const now = performance.now();

    if (g.kind === "one") {
      clearTimeout(this.longTimer);
      if (g.dragging) this.button(0, false);
      else if (!cancelled && !g.moved && !g.longPressed && now - g.start < TAP_MS) this.onTap(now, p.x, p.y);
      else this.flushPendingClick();
      this.gesture = null;
    } else if (g.kind === "two") {
      if (this.pointers.size === 0) {
        if (!cancelled && !g.moved && now - g.start < TAP_MS + 100) this.click(2);
        else if (g.classified === "scroll") this.startInertia(g.vx, g.vy, now - g.lastT);
        else if (g.classified === "pinch" && this.zoom < 1.08) this.resetZoom(); // nearly 1×: snap to fit
        this.gesture = null;
      }
    } else if (g.kind === "three") {
      if (this.pointers.size === 0) {
        if (!cancelled && !g.moved && now - g.start < TAP_MS + 150) this.click(1);
        this.gesture = null;
      }
    }
  }

  /** Taps: 1 = click now. 2 = double click. 3 = back to the whole screen (when zoomed in). */
  onTap(now, x, y) {
    const t = this.taps;
    const near = Math.hypot(x - t.x, y - t.y) < MULTI_TAP_DIST;
    t.n = now - t.t < MULTI_TAP_GAP && near ? t.n + 1 : 1;
    t.t = now; t.x = x; t.y = y;

    if (t.n >= 3 && this.pendingClick) {
      // Third tap: drop the held click and reset the view.
      clearTimeout(this.pendingClick.timer);
      this.pendingClick = null;
      t.n = 0;
      t.t = 0; // a 4th tap starts fresh (and doesn't arm a drag)
      navigator.vibrate?.(10);
      this.resetZoom();
      return;
    }
    if (t.n === 2 && this.zoomed) {
      // Hold the 2nd click briefly in case a 3rd tap follows (still well inside Windows' double-click time).
      this.pendingClick = { timer: setTimeout(() => this.flushPendingClick(), TRIPLE_WAIT) };
      return;
    }
    this.flushPendingClick();
    this.click(0);
  }

  /** Two-finger flick keeps scrolling and slows down, like scrolling on the phone itself. */
  startInertia(vx, vy, sinceLastMove) {
    if (sinceLastMove > 80 || Math.hypot(vx, vy) < 0.3) return; // fingers had stopped: no flick
    let last = performance.now();
    const step = (t) => {
      const dt = Math.min(t - last, 50);
      last = t;
      const decay = Math.pow(0.995, dt); // ~0.92 per 16 ms frame
      vx *= decay; vy *= decay;
      if (Math.hypot(vx, vy) < 0.05) { this.inertia = null; return; }
      this.wheel(vy * dt * WHEEL_PER_PX, -vx * dt * WHEEL_PER_PX);
      this.inertia.raf = requestAnimationFrame(step);
    };
    this.inertia = { raf: requestAnimationFrame(step) };
  }

  // ---------- on-screen mouse bar ----------
  // tap = click, double-tap = hold the button down (for drag & drop), tap again = release
  bindMouseBar(bar) {
    const lastTap = {};
    bar.querySelectorAll("[data-btn]").forEach((el) => {
      const b = +el.dataset.btn;
      el.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        const now = performance.now();
        if (this.heldButtons.has(b)) {
          this.heldButtons.delete(b);
          el.classList.remove("held");
          this.button(b, false);
          lastTap[b] = 0;
          return;
        }
        if (now - (lastTap[b] || 0) < MULTI_TAP_GAP) {
          // second tap: the first one already clicked; now press and hold
          this.heldButtons.add(b);
          el.classList.add("held");
          this.button(b, true);
          navigator.vibrate?.(20);
          lastTap[b] = 0;
          return;
        }
        lastTap[b] = now;
        this.click(b);
      });
    });

    const strip = bar.querySelector(".scroll-strip");
    let lastY = null;
    strip.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      strip.setPointerCapture(e.pointerId);
      lastY = e.clientY;
    });
    strip.addEventListener("pointermove", (e) => {
      if (lastY == null) return;
      this.wheel((e.clientY - lastY) * 6);
      lastY = e.clientY;
    });
    const end = () => (lastY = null);
    strip.addEventListener("pointerup", end);
    strip.addEventListener("pointercancel", end);
  }

  releaseAll(bar) {
    for (const b of this.heldButtons) this.button(b, false);
    this.heldButtons.clear();
    bar?.querySelectorAll(".held").forEach((el) => el.classList.remove("held"));
  }
}

/**
 * Pointer acceleration for touchpad mode, by finger speed (css px per ms):
 * slow = precise (about 1:1 with the picture), fast = covers the screen in one swipe.
 */
function pointerGain(speed) {
  const t = Math.min(Math.max((speed - 0.08) / 1.4, 0), 1);
  return 0.6 + 2.2 * t * t * (3 - 2 * t); // smoothstep from 0.6× to 2.8×
}
