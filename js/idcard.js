// Builds a participant's Event ID: the coordinator's design with the QR code, name, role and code placed on it.
// Positions are fractions of the design's width and height, so any design size works.
import { crc32 } from './util.js';

// Measured on the SINAG 2026 design (685 x 1011 at 300 ppi): QR 16 mm in the white circle,
// name above the orange bar, role inside it, code under the QR.
export const DEFAULT_LAYOUT = {
  qr:   { x: 0.4993, y: 0.6785, size: 0.2774 },                                   // centre; size as a share of the width
  name: { x: 0.5007, y: 0.3709, size: 0.0648, width: 0.90, color: '#ffffff', weight: 800, upper: true, font: 'Orbitron' },
  role: { x: 0.5007, y: 0.4313, size: 0.0385, width: 0.50, color: '#0b2a01', weight: 800, upper: true, font: 'Orbitron' },
  code: { x: 0.4993, y: 0.8030, size: 0.0284, width: 0.30, color: '#2b2b2b', weight: 700, upper: true, font: 'Orbitron' },
  printWidthMm: null,                                                              // null: from the design's shape (below)
};

export function layoutOf(event) {
  const L = event?.layout || {};
  const merge = (k) => ({ ...DEFAULT_LAYOUT[k], ...(L[k] || {}) });
  return { qr: merge('qr'), name: merge('name'), role: merge('role'), code: merge('code'), printWidthMm: L.printWidthMm || null };
}

// Printed width in mm. Unless the coordinator set one, the long side is the standard card's 85.6 mm
// (a standard card is 54 x 85.6 mm; the SINAG design is 58 x 85.6 mm).
export function printWidth(layout, W, H) {
  if (layout.printWidthMm) return layout.printWidthMm;
  return W <= H ? Math.round(85.6 * W / H * 10) / 10 : 85.6;
}

let fontReady = null;
export function loadFonts() {
  if (!fontReady) {
    fontReady = (async () => {
      try {
        const url = new URL('../assets/fonts/Orbitron.ttf', import.meta.url).href;
        const face = new FontFace('Orbitron', `url("${url}")`, { weight: '400 900' });
        document.fonts.add(await face.load());
      } catch (e) { console.warn('Orbitron could not load; using the system font', e); }
    })();
  }
  return fontReady;
}

export function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('The ID design could not be loaded.'));
    img.src = src;
  });
}

// QR modules for a code (a global from assets/vendor/qrcode.js)
// Participant codes use the compact alphanumeric mode at the highest error correction (survives scratches
// and glare); links need byte mode and use medium correction to stay small.
export function qrMatrix(text) {
  const alnum = /^[0-9A-Z $%*+\-./:]*$/.test(text);
  const q = window.qrcode(0, alnum ? 'H' : 'M');
  q.addData(text, alnum ? 'Alphanumeric' : 'Byte');
  q.make();
  const n = q.getModuleCount();
  const m = [];
  for (let r = 0; r < n; r++) { const row = []; for (let c = 0; c < n; c++) row.push(q.isDark(r, c)); m.push(row); }
  return m;
}

export function drawQr(ctx, text, cx, cy, size, { quiet = 0.06, dark = '#000000', light = '#ffffff' } = {}) {
  const m = qrMatrix(text), n = m.length;
  const pad = Math.round(size * quiet);
  const cell = Math.floor((size - 2 * pad) / n);
  const inner = cell * n, outer = inner + 2 * pad;
  const x0 = Math.round(cx - outer / 2), y0 = Math.round(cy - outer / 2);
  ctx.fillStyle = light;
  ctx.fillRect(x0, y0, outer, outer);
  ctx.fillStyle = dark;
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (m[r][c]) ctx.fillRect(x0 + pad + c * cell, y0 + pad + r * cell, cell, cell);
  return { x: x0, y: y0, size: outer };
}

const fontStack = (f) => (f === 'Orbitron' ? 'Orbitron, "Segoe UI", Roboto, sans-serif' : '"Segoe UI", Roboto, Arial, sans-serif');

// One line if it fits, shrinking to 72% at most; otherwise two lines, balanced at a space.
export function drawText(ctx, text, spec, W, H) {
  if (!text) return;
  const s = spec.upper ? text.toUpperCase() : text;
  const maxW = spec.width * W;
  let px = spec.size * W;
  const font = (p) => `${spec.weight || 700} ${p}px ${fontStack(spec.font)}`;
  ctx.fillStyle = spec.color || '#000';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  const cx = spec.x * W, base = spec.y * H, capMid = base - 0.36 * px;
  ctx.font = font(px);
  let w = ctx.measureText(s).width;
  if (w <= maxW || w * 0.72 <= maxW || !s.includes(' ')) {
    const p = w > maxW ? px * maxW / w : px;
    ctx.font = font(p);
    ctx.fillText(s, cx, capMid + 0.36 * p);
    return;
  }
  // two lines
  const words = s.split(' ');
  let best = null;
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(' '), b = words.slice(i).join(' ');
    const ww = Math.max(ctx.measureText(a).width, ctx.measureText(b).width);
    if (!best || ww < best.w) best = { a, b, w: ww };
  }
  let p = Math.min(px * 0.86, px * maxW / best.w);
  ctx.font = font(p);
  const gap = 0.42 * p, cap = 0.72 * p;
  const top = capMid - (2 * cap + gap) / 2 - 0.35 * cap;        // lean upward: there is room above the name, little below
  ctx.fillText(best.a, cx, top + cap);
  ctx.fillText(best.b, cx, top + 2 * cap + gap);
}

// person: {full_name, role, code}; design: an <img>
export async function renderId(design, person, layout) {
  await loadFonts();
  const W = design.naturalWidth, H = design.naturalHeight;
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(design, 0, 0, W, H);
  const L = layout;
  drawQr(ctx, person.code, L.qr.x * W, L.qr.y * H, L.qr.size * W);
  drawText(ctx, person.full_name, L.name, W, H);
  drawText(ctx, person.role, L.role, W, H);
  if (L.code.size > 0) drawText(ctx, person.code, L.code, W, H);
  return canvas;
}

// PNG with its print size written in (pHYs), so Word and photo printers print it at ID-card size
export async function canvasToPng(canvas, printWidthMm) {
  const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
  if (!printWidthMm) return blob;
  const buf = new Uint8Array(await blob.arrayBuffer());
  const ppm = Math.round(canvas.width / (printWidthMm / 1000));
  const chunk = new Uint8Array(21);
  const dv = new DataView(chunk.buffer);
  dv.setUint32(0, 9);
  chunk.set([0x70, 0x48, 0x59, 0x73], 4);                    // "pHYs"
  dv.setUint32(8, ppm); dv.setUint32(12, ppm); chunk[16] = 1;
  dv.setUint32(17, crc32(chunk, 4, 17));
  const at = 33;                                              // right after the 8-byte signature and the IHDR chunk
  const out = new Uint8Array(buf.length + 21);
  out.set(buf.subarray(0, at)); out.set(chunk, at); out.set(buf.subarray(at), at + 21);
  return new Blob([out], { type: 'image/png' });
}

export function idFileName(event, person) {
  return `${event.code} Event ID - ${person.full_name}`.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim() + '.png';
}
