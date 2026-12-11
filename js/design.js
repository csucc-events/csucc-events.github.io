// The ID design of an event: the coordinator's uploaded image, or a plain CSU card when there is none yet.
import { files } from './sb.js';
import { loadImage, layoutOf } from './idcard.js';

export const PLAIN_LAYOUT = {
  qr:   { x: 0.5, y: 0.64, size: 0.42 },
  name: { x: 0.5, y: 0.355, size: 0.072, width: 0.88, color: '#ffffff', weight: 800, upper: true, font: 'Orbitron' },
  role: { x: 0.5, y: 0.435, size: 0.046, width: 0.70, color: '#2b2300', weight: 800, upper: true, font: 'Orbitron' },
  code: { x: 0.5, y: 0.88, size: 0.042, width: 0.6, color: '#ffffff', weight: 700, upper: true, font: 'Orbitron' },
  printWidthMm: 54,
};

export function designUrl(event) {
  return event?.design_path ? files.publicUrl('designs', event.design_path) : null;
}

// {img, layout}: what renderId() needs
export async function designFor(event, cachedDataUrl = null) {
  const url = cachedDataUrl || designUrl(event);
  if (url) return { img: await loadImage(url), layout: layoutOf(event) };
  return { img: await loadImage(await plainCard(event)), layout: { ...PLAIN_LAYOUT } };
}

// A standard ID card (54 x 85.6 mm at 300 ppi) in CSU colors with the event's title
async function plainCard(event) {
  const W = 638, H = 1011;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d');
  const g = x.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#0c6b0a'); g.addColorStop(1, '#053306');
  x.fillStyle = g; x.fillRect(0, 0, W, H);
  x.fillStyle = '#fcc900'; x.fillRect(0, 168, W, 8);
  try {
    const seal = await loadImage(new URL('../assets/img/csu-seal.png', import.meta.url).href);
    const sh = 120, sw = sh * seal.naturalWidth / seal.naturalHeight;
    x.drawImage(seal, 34, 26, sw, sh);
  } catch { /* the card still works without the seal */ }
  x.fillStyle = '#fff'; x.textAlign = 'left';
  x.font = '600 30px Georgia, serif'; x.fillText('CARAGA STATE UNIVERSITY', 150, 80);
  x.font = '22px Georgia, serif'; x.fillStyle = '#dbe9d3'; x.fillText('Event ID', 150, 116);
  x.textAlign = 'center'; x.fillStyle = '#fcc900';
  x.font = '800 34px Orbitron, "Segoe UI", sans-serif';
  const t = (event?.title || '').toUpperCase();
  x.fillText(t.length > 26 ? t.slice(0, 25) + '…' : t, W / 2, 250);
  // role band and QR circle
  x.fillStyle = '#fcc900'; roundRect(x, W * 0.15, H * 0.398, W * 0.7, 54, 27); x.fill();
  x.fillStyle = '#fff'; x.beginPath(); x.arc(W / 2, H * 0.64, W * 0.3, 0, Math.PI * 2); x.fill();
  return c.toDataURL('image/png');
}

function roundRect(x, l, t, w, hgt, r) {
  x.beginPath(); x.moveTo(l + r, t); x.arcTo(l + w, t, l + w, t + hgt, r); x.arcTo(l + w, t + hgt, l, t + hgt, r);
  x.arcTo(l, t + hgt, l, t, r); x.arcTo(l, t, l + w, t, r); x.closePath();
}

export async function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = reject; r.readAsDataURL(blob); });
}
