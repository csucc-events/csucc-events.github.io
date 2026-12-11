// Coordinator: events, sessions, ID design, facilitators, registrants, reports and clearing records.
import { db, files, eq, staffAdmin } from './sb.js';
import { h, $, friendly, toast, modal, busy, download, csv, xlsx, stamp, eventDates, safeFile, fmtDateTime, confirmBox } from './util.js';
import { shell, registerWorker } from './shell.js';
import { requireStaff } from './staffauth.js';
import { designFor } from './design.js';
import { renderId, canvasToPng, idFileName, layoutOf, printWidth, drawQr, drawText, loadFonts, DEFAULT_LAYOUT } from './idcard.js';

const app = $('#app');
const sh = shell('Coordinator');
registerWorker();
let me = null, events = [], current = null, tab = 'overview';
const TABS = [['overview', 'Overview'], ['details', 'Details'], ['sessions', 'Sessions'], ['design', 'ID design'], ['facilitators', 'Facilitators'], ['registrants', 'Registrants'], ['report', 'Report & cleanup']];
loadFonts();

async function main() {
  ({ staff: me } = await requireStaff(app, sh, ['coordinator'], 'Coordinator sign-in'));
  await refresh();
  if (events.length) current = events[0];
  render();
}

async function refresh(id) {
  events = await db.select('events', 'select=*&order=starts_on.desc.nullslast,created_at.desc');
  const want = id || current?.id;
  current = events.find((e) => e.id === want) || null;
}

function render() {
  const left = h('aside',
    h('div.row.between', h('h3', { style: { margin: 0 } }, 'Events'), h('button.btn.small', { onclick: newEvent }, '+ New event')),
    h('div.evlist', { style: { marginTop: '10px' } }, events.length ? events.map((e) => h('button' + (current?.id === e.id ? '.on' : ''), {
      onclick: () => { current = e; tab = 'overview'; render(); },
    }, h('div.t', e.title), h('div.small.muted', h('span.pill.' + e.status, e.status), ' ', e.code, e.starts_on ? ' · ' + eventDates(e) : ''))) : h('p.muted.small', 'No events yet.')),
    h('hr'),
    h('button.btn.ghost', { style: { width: '100%' }, onclick: staffPage }, 'Staff (coordinators and facilitators)'));
  app.replaceChildren(h('div.split', left, current ? eventPanel(current) : h('div.card', h('h2', 'Welcome'), h('p', 'Create an event to begin.'), h('button.btn', { onclick: newEvent }, '+ New event'))));
}

function eventPanel(e) {
  const body = h('div');
  const tabs = h('div.tabs', TABS.map(([k, label]) => h('button' + (tab === k ? '.on' : ''), { onclick: () => { tab = k; render(); } }, label)));
  const panel = h('section', h('div.card', h('div.row.between', h('div', h('h2', { style: { margin: 0 } }, e.title), h('div.muted.small', `${e.code} · ${[eventDates(e), e.venue].filter(Boolean).join(' · ')}`)), h('span.pill.' + e.status, e.status)), h('div', { style: { height: '12px' } }), tabs, body));
  const views = { overview, details, sessions, design, facilitators, registrants, report };
  Promise.resolve(views[tab](e, body)).catch((x) => body.replaceChildren(h('div.notice.bad', friendly(x))));
  return panel;
}

// ------------------------------------------------------------------ new event
function newEvent() {
  const code = h('input', { type: 'text', placeholder: 'SINAG2026', maxLength: 24, style: { textTransform: 'uppercase' } });
  const title = h('input', { type: 'text', placeholder: 'SINAG 2026: Students’ Research Colloquium' });
  const day = h('input', { type: 'date' });
  const venue = h('input', { type: 'text' });
  const err = h('div.notice.bad.hidden');
  const ok = h('button.btn', 'Create event');
  const m = modal([h('h3', 'New event'),
    h('div.field', h('label', 'Event code ', h('span.hint', '(letters, numbers, dashes; used in the registration link)')), code),
    h('div.field', h('label', 'Title'), title),
    h('div.grid2', h('div.field', h('label', 'Date'), day), h('div.field', h('label', 'Venue'), venue)),
    h('div.field', err),
    h('div.row.end', h('button.btn.ghost', { onclick: () => m.close() }, 'Cancel'), ok)]);
  ok.onclick = async () => {
    const c = code.value.trim().toUpperCase().replace(/\s+/g, '');
    if (!/^[A-Z0-9-]{3,24}$/.test(c)) { err.textContent = 'The code needs 3 to 24 letters, numbers or dashes.'; err.classList.remove('hidden'); return; }
    if (!title.value.trim()) { err.textContent = 'Please enter a title.'; err.classList.remove('hidden'); return; }
    busy(ok, true);
    try {
      const [ev] = await db.insert('events', { code: c, title: title.value.trim(), venue: venue.value.trim(), starts_on: day.value || null, ends_on: day.value || null });
      await db.insert('sessions', { event_id: ev.id, name: 'Whole event', sort: 0 });
      m.close();
      await refresh(ev.id); tab = 'details'; render();
      toast('Event created. Add its sessions and ID design next.', 'good');
    } catch (x) { err.textContent = x.code === '23505' ? 'That event code is already used.' : friendly(x); err.classList.remove('hidden'); }
    finally { busy(ok, false); }
  };
  code.focus();
}

// ------------------------------------------------------------------ overview
async function overview(e, body) {
  const link = new URL(`./?e=${encodeURIComponent(e.code)}`, location.href).href;
  const qr = h('canvas', { width: 360, height: 360, style: { width: '150px', height: '150px', borderRadius: '8px', border: '1px solid #ddd' } });
  drawQr(qr.getContext('2d'), link, 180, 180, 360, { quiet: 0.08 });
  const statusRow = h('div.row',
    e.status !== 'open' ? h('button.btn', { onclick: () => setStatus(e, 'open') }, 'Open registration') : h('button.btn.ghost', { onclick: () => setStatus(e, 'closed') }, 'Close registration'),
    e.status !== 'draft' ? h('button.btn.ghost.small', { onclick: () => setStatus(e, 'draft') }, 'Back to draft (hidden)') : null);
  const stats = h('div', h('p.muted', 'Loading counts…'));
  body.replaceChildren(
    h('div.notice' + (e.status === 'open' ? '.good' : '.warn'), e.status === 'open' ? 'Registration is open: the event is listed on the registration page.' : e.status === 'draft' ? 'Draft: participants cannot see this event yet.' : 'Registration is closed. Facilitators can still scan and register walk-ins.'),
    h('div', { style: { height: '12px' } }), statusRow, h('hr'),
    h('h3', 'Registration link'),
    h('div.row', { style: { alignItems: 'flex-start' } }, qr, h('div.grow',
      h('input', { type: 'text', value: link, readOnly: true, onclick: (ev) => ev.target.select() }),
      h('div.row', { style: { marginTop: '8px' } },
        h('button.btn.small', { onclick: () => { navigator.clipboard?.writeText(link); toast('Link copied.'); } }, 'Copy link'),
        h('button.btn.small.ghost', { onclick: () => qr.toBlob((b) => download(b, `${e.code} registration QR.png`)) }, 'Download QR'),
        h('a.btn.small.ghost', { href: link, target: '_blank', rel: 'noopener' }, 'Open')),
      h('p.small.muted', { style: { marginTop: '8px' } }, 'Post the link or print the QR so participants can register.'))),
    h('hr'), h('h3', 'Numbers so far'), stats);
  const c = await db.rpc('event_counts', { p_event: e.id });
  stats.replaceChildren(
    h('div', h('span.stat', h('b', c.registrations), 'registered'), ...Object.entries(c.by_role || {}).map(([r, n]) => h('span.stat', h('b', n), r))),
    c.sessions.length ? h('table.list', { style: { marginTop: '8px' } }, h('tr', h('th', 'Session'), h('th', 'Timed in'), h('th', 'Timed out')),
      c.sessions.map((s) => h('tr', h('td', s.name), h('td', s.in), h('td', s.out)))) : h('p.muted', 'No sessions yet: add them in Sessions.'),
    h('button.btn.ghost.small', { style: { marginTop: '10px' }, onclick: () => render() }, 'Refresh'));
}

async function setStatus(e, status) {
  if (status === 'open' && !e.design_path && !(await confirmBox('No ID design yet', 'Participants would get a plain CSU card instead of your design. Open registration anyway?', 'Open anyway'))) return;
  try { await db.update('events', `id=${eq(e.id)}`, { status }); await refresh(); render(); toast(`Registration is now ${status}.`, 'good'); }
  catch (x) { toast(friendly(x), 'bad'); }
}

// ------------------------------------------------------------------ details
function details(e, body) {
  const f = {
    code: h('input', { type: 'text', value: e.code, maxLength: 24 }),
    title: h('input', { type: 'text', value: e.title }),
    venue: h('input', { type: 'text', value: e.venue }),
    starts: h('input', { type: 'date', value: e.starts_on || '' }),
    ends: h('input', { type: 'date', value: e.ends_on || '' }),
    capacity: h('input', { type: 'number', min: 1, value: e.capacity || '', placeholder: 'No limit' }),
    description: h('textarea', { maxLength: 1000 }, e.description || ''),
    roles: h('textarea', { rows: 4 }, (e.roles || []).join('\n')),
  };
  const save = h('button.btn', 'Save details');
  save.onclick = async () => {
    const code = f.code.value.trim().toUpperCase();
    const roles = [...new Set(f.roles.value.split(/\n|,/).map((s) => s.trim()).filter(Boolean))];
    if (!/^[A-Z0-9-]{3,24}$/.test(code)) return toast('The code needs 3 to 24 letters, numbers or dashes.', 'bad');
    if (!roles.length) return toast('List at least one role.', 'bad');
    if (code !== e.code && !(await confirmBox('Change the event code?', 'The registration link changes with it. Links already shared will stop working.', 'Change it'))) return;
    busy(save, true);
    try {
      await db.update('events', `id=${eq(e.id)}`, {
        code, title: f.title.value.trim(), venue: f.venue.value.trim(), starts_on: f.starts.value || null, ends_on: f.ends.value || f.starts.value || null,
        capacity: f.capacity.value ? Number(f.capacity.value) : null, description: f.description.value.trim(), roles,
      });
      await refresh(); render(); toast('Saved.', 'good');
    } catch (x) { toast(x.code === '23505' ? 'That event code is already used.' : friendly(x), 'bad'); }
    finally { busy(save, false); }
  };
  body.replaceChildren(h('div.stack',
    h('div.grid2', h('div', h('label', 'Event code'), f.code), h('div', h('label', 'Title'), f.title)),
    h('div.grid2', h('div', h('label', 'First day'), f.starts), h('div', h('label', 'Last day'), f.ends)),
    h('div.grid2', h('div', h('label', 'Venue'), f.venue), h('div', h('label', 'Capacity ', h('span.hint', '(blank: no limit)')), f.capacity)),
    h('div', h('label', 'Description ', h('span.hint', '(shown on the registration page)')), f.description),
    h('div', h('label', 'Roles participants can choose ', h('span.hint', '(one per line)')), f.roles),
    h('div.row.end', save)));
}

// ------------------------------------------------------------------ sessions
async function sessions(e, body) {
  const rows = await db.select('sessions', `event_id=${eq(e.id)}&select=*&order=sort.asc,name.asc`);
  const toLocal = (iso) => { if (!iso) return ''; const d = new Date(iso); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
  const list = h('div.stack');
  rows.forEach((s, i) => {
    const name = h('input', { type: 'text', value: s.name });
    const st = h('input', { type: 'datetime-local', value: toLocal(s.starts_at) });
    const en = h('input', { type: 'datetime-local', value: toLocal(s.ends_at) });
    const save = h('button.btn.small', 'Save');
    save.onclick = async () => {
      busy(save, true);
      try { await db.update('sessions', `id=${eq(s.id)}`, { name: name.value.trim() || s.name, starts_at: st.value ? new Date(st.value).toISOString() : null, ends_at: en.value ? new Date(en.value).toISOString() : null, sort: i }); toast('Session saved.', 'good'); }
      catch (x) { toast(friendly(x), 'bad'); } finally { busy(save, false); }
    };
    const del = h('button.btn.small.danger.ghost', 'Delete');
    del.onclick = async () => {
      if (!(await confirmBox('Delete this session?', `“${s.name}” and every time in and time out recorded for it will be deleted. This cannot be undone.`, 'Delete', true))) return;
      try { await db.remove('sessions', `id=${eq(s.id)}`); render(); } catch (x) { toast(friendly(x), 'bad'); }
    };
    list.append(h('div.card.flat', { style: { margin: 0 } }, h('div.grid2', h('div', h('label', `Session ${i + 1}`), name), h('div.row', { style: { alignItems: 'flex-end', height: '100%' } }, save, del)),
      h('div.grid2', { style: { marginTop: '8px' } }, h('div', h('label', 'Starts ', h('span.hint', '(optional)')), st), h('div', h('label', 'Ends ', h('span.hint', '(optional)')), en))));
  });
  const nm = h('input', { type: 'text', placeholder: 'e.g. Morning: Opening Program' });
  const add = h('button.btn', 'Add session');
  add.onclick = async () => {
    if (!nm.value.trim()) return nm.focus();
    busy(add, true);
    try { await db.insert('sessions', { event_id: e.id, name: nm.value.trim(), sort: rows.length }); render(); }
    catch (x) { toast(friendly(x), 'bad'); } finally { busy(add, false); }
  };
  body.replaceChildren(h('p.muted', 'Attendance is recorded per session: facilitators pick a session, then scan time in and time out.'), list,
    h('div.row', { style: { marginTop: '14px' } }, h('div.grow', nm), add));
}

// ------------------------------------------------------------------ ID design
async function design(e, body) {
  const L = structuredClone(layoutOf(e));
  const sample = { full_name: 'Juan Dela Cruz', role: e.roles?.[0] || 'Student', code: 'K7QM-4XPD' };
  let sel = 'qr', dimg = null;
  const canvas = h('canvas');
  const controls = h('div.stack');
  const chips = h('div.chips');
  const info = h('p.small.muted');
  const fileIn = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', class: 'hidden' });
  const upload = h('button.btn.ghost', { onclick: () => fileIn.click() }, e.design_path ? 'Replace design' : 'Upload design');
  const save = h('button.btn', 'Save layout');
  const pw = h('input', { type: 'number', min: 20, max: 300, step: 0.1, value: L.printWidthMm || '', placeholder: 'automatic' });

  body.replaceChildren(
    h('p.muted', 'Upload the ID design (PNG or JPG, at least 600 pixels wide, under 5 MB). Then drag the QR code, name, role and code into place. The sample below shows how a participant’s ID will look.'),
    h('div.designer', h('div', canvas, info), h('div.stack',
      h('div.row', upload, fileIn, h('button.btn.ghost', { onclick: sampleDownload }, 'Download a sample ID')),
      h('div', h('label', 'Move or resize'), chips),
      controls,
      h('div', h('label', 'Printed width in mm ', h('span.hint', '(blank: automatic from the design; a standard ID card is 54 mm wide)')), pw),
      h('div.row', save, h('button.btn.ghost.small', { onclick: () => { Object.assign(L, structuredClone(DEFAULT_LAYOUT)); draw(); showControls(); } }, 'Reset positions')))));

  try { ({ img: dimg } = await designFor(e)); }
  catch { info.textContent = 'The design could not be loaded.'; return; }
  if (!e.design_path) info.textContent = 'No design uploaded yet: this is the plain CSU card participants would get.';
  else info.textContent = `Design: ${dimg.naturalWidth} × ${dimg.naturalHeight} pixels. Printed ${printWidth(L, dimg.naturalWidth, dimg.naturalHeight)} mm wide.`;
  canvas.width = dimg.naturalWidth; canvas.height = dimg.naturalHeight;
  showChips(); showControls(); draw();

  function showChips() {
    chips.replaceChildren(...[['qr', 'QR code'], ['name', 'Name'], ['role', 'Role'], ['code', 'Code']].map(([k, t]) =>
      h('button' + (sel === k ? '.on' : ''), { onclick: () => { sel = k; showChips(); showControls(); draw(); } }, t)));
  }
  function slider(label, key, min, max, step) {
    const s = L[sel];
    const out = h('span.hint', Number(s[key]).toFixed(3));
    const input = h('input', { type: 'range', min, max, step, value: s[key], style: { width: '100%' }, oninput: (ev) => { s[key] = Number(ev.target.value); out.textContent = s[key].toFixed(3); draw(); } });
    return h('div', h('label', label, ' ', out), input);
  }
  function showControls() {
    const s = L[sel];
    if (sel === 'qr') { controls.replaceChildren(slider('Size (share of the width)', 'size', 0.1, 0.7, 0.001), h('p.small.muted', 'Keep a white margin around the QR, as in the design’s circle.')); return; }
    controls.replaceChildren(
      slider('Text size', 'size', 0.0, 0.14, 0.001),
      slider('Widest the text may be (share of the width)', 'width', 0.15, 1, 0.01),
      h('div.grid2',
        h('div', h('label', 'Color'), h('input', { type: 'color', value: s.color, style: { width: '100%', height: '44px' }, oninput: (ev) => { s.color = ev.target.value; draw(); } })),
        h('div', h('label', 'Weight'), h('select', { onchange: (ev) => { s.weight = Number(ev.target.value); draw(); } }, [400, 500, 600, 700, 800, 900].map((w) => h('option', { value: w, selected: w === s.weight }, w))))),
      h('div.grid2',
        h('div', h('label', 'Font'), h('select', { onchange: (ev) => { s.font = ev.target.value; draw(); } }, h('option', { value: 'Orbitron', selected: s.font === 'Orbitron' }, 'Orbitron'), h('option', { value: 'Sans', selected: s.font !== 'Orbitron' }, 'Plain sans-serif'))),
        h('label.check', { style: { marginTop: '28px' } }, h('input', { type: 'checkbox', checked: !!s.upper, onchange: (ev) => { s.upper = ev.target.checked; draw(); } }), 'CAPITAL LETTERS')),
      sel === 'code' ? h('p.small.muted', 'Text size 0 hides the code. It is useful when a QR will not scan: a facilitator can type it.') : null);
  }
  function draw() {
    const W = canvas.width, H = canvas.height, x = canvas.getContext('2d');
    x.clearRect(0, 0, W, H); x.drawImage(dimg, 0, 0, W, H);
    drawQr(x, sample.code, L.qr.x * W, L.qr.y * H, L.qr.size * W);
    drawText(x, sample.full_name, L.name, W, H); drawText(x, sample.role, L.role, W, H);
    if (L.code.size > 0) drawText(x, sample.code, L.code, W, H);
    // outline what is selected
    const s = L[sel]; x.save(); x.strokeStyle = '#ff2fd0'; x.lineWidth = Math.max(2, W / 300); x.setLineDash([W / 60, W / 90]);
    if (sel === 'qr') { const q = s.size * W; x.strokeRect(s.x * W - q / 2, s.y * H - q / 2, q, q); }
    else { const tw = s.width * W, th = s.size * W; x.strokeRect(s.x * W - tw / 2, s.y * H - th * 0.95, tw, th * 1.2); }
    x.restore();
  }
  // drag the selected item
  let drag = null;
  canvas.addEventListener('pointerdown', (ev) => {
    const r = canvas.getBoundingClientRect();
    drag = { px: ev.clientX, py: ev.clientY, x: L[sel].x, y: L[sel].y, w: r.width, h: r.height };
    canvas.setPointerCapture(ev.pointerId);
  });
  canvas.addEventListener('pointermove', (ev) => {
    if (!drag) return;
    L[sel].x = Math.min(1, Math.max(0, drag.x + (ev.clientX - drag.px) / drag.w));
    L[sel].y = Math.min(1, Math.max(0, drag.y + (ev.clientY - drag.py) / drag.h));
    draw();
  });
  canvas.addEventListener('pointerup', () => { drag = null; });

  save.onclick = async () => {
    busy(save, true);
    L.printWidthMm = pw.value ? Number(pw.value) : null;
    try { await db.update('events', `id=${eq(e.id)}`, { layout: L }); await refresh(); toast('Layout saved.', 'good'); }
    catch (x) { toast(friendly(x), 'bad'); } finally { busy(save, false); }
  };
  async function sampleDownload() {
    L.printWidthMm = pw.value ? Number(pw.value) : null;
    const c = await renderId(dimg, sample, L);
    download(await canvasToPng(c, printWidth(L, c.width, c.height)), `${e.code} sample Event ID.png`);
  }
  fileIn.onchange = async () => {
    const file = fileIn.files[0]; fileIn.value = '';
    if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return toast('Please choose a PNG, JPG or WebP picture.', 'bad');
    if (file.size > 5 * 1024 * 1024) return toast('The picture is larger than 5 MB. Export it smaller.', 'bad');
    const probe = await new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = URL.createObjectURL(file); });
    if (!probe) return toast('That file is not a picture this browser can read.', 'bad');
    if (probe.naturalWidth < 600 && !(await confirmBox('Small design', `The picture is only ${probe.naturalWidth} pixels wide, so IDs will look blurry, especially printed. Use it anyway?`, 'Use it'))) return;
    busy(upload, true, 'Uploading…');
    try {
      const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[file.type];
      const path = `${e.id}/${Date.now()}.${ext}`;
      await files.upload('designs', path, file);
      await db.update('events', `id=${eq(e.id)}`, { design_path: path });
      if (e.design_path) files.remove('designs', [e.design_path]).catch(() => {});
      await refresh(); render(); toast('Design uploaded. Check the positions and save the layout.', 'good');
    } catch (x) { toast(friendly(x), 'bad'); } finally { busy(upload, false); }
  };
}

// ------------------------------------------------------------------ facilitators
async function facilitators(e, body) {
  const [staff, assigned] = await Promise.all([db.select('staff', 'select=*&order=full_name.asc'), db.select('event_facilitators', `event_id=${eq(e.id)}&select=user_id`)]);
  const on = new Set(assigned.map((a) => a.user_id));
  const facs = staff.filter((s) => s.role === 'facilitator');
  const count = h('b', on.size);
  body.replaceChildren(
    h('p.muted', 'Tick the facilitators who will scan at this event (at most 10). Coordinators can always scan.'),
    h('p', count, ' of 10 assigned'),
    facs.length ? h('div.stack', facs.map((s) => h('label.check', h('input', {
      type: 'checkbox', checked: on.has(s.user_id), onchange: async (ev) => {
        const box = ev.target;
        try {
          if (box.checked) { await db.insert('event_facilitators', { event_id: e.id, user_id: s.user_id }); on.add(s.user_id); }
          else { await db.remove('event_facilitators', `event_id=${eq(e.id)}&user_id=${eq(s.user_id)}`); on.delete(s.user_id); }
          count.textContent = on.size;
        } catch (x) { box.checked = !box.checked; toast(friendly(x), 'bad'); }
      },
    }), h('span', h('b', s.full_name || s.email), h('span.muted', ` · ${s.email}`))))) : h('div.notice', 'No facilitators yet. Add them under Staff (left).'));
}

// ------------------------------------------------------------------ registrants
async function registrants(e, body) {
  const rows = await db.all('registrations', `event_id=${eq(e.id)}&select=*&order=full_name.asc`);
  const q = h('input', { type: 'search', placeholder: 'Search name, code, email or affiliation' });
  const tbody = h('tbody');
  const show = () => {
    const s = q.value.trim().toLowerCase();
    const list = s ? rows.filter((r) => [r.full_name, r.code, r.email, r.affiliation, r.role].join(' ').toLowerCase().includes(s)) : rows;
    tbody.replaceChildren(...list.slice(0, 500).map((r) => h('tr',
      h('td', h('b', r.full_name), h('div.tiny.muted', r.email)), h('td', r.code), h('td', r.role), h('td', r.affiliation), h('td.tiny', r.source === 'walk-in' ? 'Walk-in' : 'Online', h('br'), fmtDateTime(r.created_at)),
      h('td', h('button.btn.small.ghost', { onclick: () => viewId(e, r) }, 'ID'), ' ', h('button.btn.small.danger.ghost', { onclick: () => removeReg(r) }, 'Delete')))));
    if (list.length > 500) tbody.append(h('tr', h('td', { colSpan: 6 }, `Showing 500 of ${list.length}. Search to narrow.`)));
  };
  q.oninput = show;
  async function removeReg(r) {
    if (!(await confirmBox('Delete this registration?', `${r.full_name} (${r.code}) and their attendance will be deleted. Their QR code will stop working.`, 'Delete', true))) return;
    try { await db.remove('registrations', `id=${eq(r.id)}`); rows.splice(rows.indexOf(r), 1); show(); toast('Deleted.'); } catch (x) { toast(friendly(x), 'bad'); }
  }
  body.replaceChildren(h('div.row.between', h('p', { style: { margin: 0 } }, h('b', rows.length), ' registered'), h('div.grow', { style: { maxWidth: '360px' } }, q)),
    h('div.tablewrap', { style: { marginTop: '10px' } }, h('table.list', h('thead', h('tr', h('th', 'Name'), h('th', 'Code'), h('th', 'Role'), h('th', 'Affiliation'), h('th', 'Registered'), h('th', ''))), tbody)));
  show();
}

export async function viewId(e, r) {
  const m = modal([h('p.muted', 'Making the ID…')]);
  try {
    const { img, layout } = await designFor(e);
    const c = await renderId(img, r, layout);
    const blob = await canvasToPng(c, printWidth(layout, c.width, c.height));
    m.box.replaceChildren(h('div.bigid', h('img', { src: URL.createObjectURL(blob), alt: '' })),
      h('div.row.end', { style: { marginTop: '12px' } }, h('button.btn.ghost', { onclick: () => m.close() }, 'Close'), h('button.btn', { onclick: () => download(blob, idFileName(e, r)) }, 'Download')));
  } catch (x) { m.box.replaceChildren(h('div.notice.bad', friendly(x)), h('button.btn', { onclick: () => m.close() }, 'Close')); }
}

// ------------------------------------------------------------------ report and cleanup
async function reportData(e) {
  const [regs, sess, staff] = await Promise.all([
    db.all('registrations', `event_id=${eq(e.id)}&select=*&order=full_name.asc`),
    db.select('sessions', `event_id=${eq(e.id)}&select=*&order=sort.asc,name.asc`),
    db.select('staff', 'select=user_id,full_name,email')]);
  const att = sess.length ? await db.all('attendance', `session_id=in.(${sess.map((s) => s.id).join(',')})&select=registration_id,session_id,kind,scanned_at,recorded_by`) : [];
  const key = (r, s, k) => `${r}|${s}|${k}`;
  const map = new Map(att.map((a) => [key(a.registration_id, a.session_id, a.kind), a]));
  const who = new Map(staff.map((s) => [s.user_id, s.full_name || s.email]));
  return { regs, sess, att, map, key, who };
}

function attendanceRows(e, d) {
  const header = ['No.', 'Code', 'Full name', 'Role', 'Affiliation', 'Email', 'Registered', 'Registered at'];
  d.sess.forEach((s) => header.push(`${s.name}: time in`, `${s.name}: time out`));
  header.push('Sessions attended');
  const rows = d.regs.map((r, i) => {
    const row = [i + 1, r.code, r.full_name, r.role, r.affiliation, r.email, r.source === 'walk-in' ? 'Walk-in' : 'Online', stamp(r.created_at)];
    let n = 0;
    d.sess.forEach((s) => {
      const tin = d.map.get(d.key(r.id, s.id, 'in')), tout = d.map.get(d.key(r.id, s.id, 'out'));
      if (tin) n++;
      row.push(tin ? stamp(tin.scanned_at) : '', tout ? stamp(tout.scanned_at) : '');
    });
    row.push(n);
    return row;
  });
  return { header, rows };
}

async function report(e, body) {
  const xl = h('button.btn', 'Attendance report (Excel)');
  const cs = h('button.btn.ghost', 'Same, as CSV');
  const pr = h('button.btn.ghost', 'Print a paper attendance sheet');
  xl.onclick = () => run(xl, async () => {
    const d = await reportData(e);
    const { header, rows } = attendanceRows(e, d);
    const title = [e.title, `${e.code} · ${[eventDates(e), e.venue].filter(Boolean).join(' · ')}`, `Attendance report generated ${stamp(new Date().toISOString())} (Philippine time)`];
    const summaryHead = ['Session', 'Registered', 'Timed in', 'Timed out', 'In but not out'];
    const summary = d.sess.map((s) => {
      const ins = d.att.filter((a) => a.session_id === s.id && a.kind === 'in'), outs = d.att.filter((a) => a.session_id === s.id && a.kind === 'out');
      const outSet = new Set(outs.map((a) => a.registration_id));
      return [s.name, d.regs.length, ins.length, outs.length, ins.filter((a) => !outSet.has(a.registration_id)).length];
    });
    const roles = [...new Set(d.regs.map((r) => r.role))];
    const byRole = roles.map((role) => [role, d.regs.filter((r) => r.role === role).length, ...d.sess.map((s) => d.att.filter((a) => a.session_id === s.id && a.kind === 'in' && d.regs.find((r) => r.id === a.registration_id)?.role === role).length)]);
    const scans = d.att.map((a) => { const r = d.regs.find((x) => x.id === a.registration_id); const s = d.sess.find((x) => x.id === a.session_id); return [stamp(a.scanned_at), s?.name || '', a.kind === 'in' ? 'Time in' : 'Time out', r?.code || '', r?.full_name || '', d.who.get(a.recorded_by) || '']; }).sort((a, b) => a[0].localeCompare(b[0]));
    download(xlsx([
      { name: 'Attendance', title, header, rows, widths: [6, 12, 30, 16, 28, 28, 11, 19, ...d.sess.flatMap(() => [19, 19]), 10] },
      { name: 'Summary', title, header: summaryHead, rows: [...summary, [], ['Role', 'Registered', ...d.sess.map((s) => `${s.name}: timed in`)], ...byRole], widths: [30, 12, 12, 12, 14] },
      { name: 'All scans', title, header: ['Scanned at', 'Session', 'Kind', 'Code', 'Full name', 'Scanned by'], rows: scans, widths: [19, 26, 10, 12, 30, 24] },
    ]), safeFile(`${e.code} attendance report`) + '.xlsx');
  });
  cs.onclick = () => run(cs, async () => { const d = await reportData(e); const { header, rows } = attendanceRows(e, d); download(csv([header, ...rows]), safeFile(`${e.code} attendance report`) + '.csv'); });
  pr.onclick = () => run(pr, () => printSheet(e));
  const clear = h('button.btn.danger.ghost', 'Clear registrations and attendance');
  const del = h('button.btn.danger', 'Delete the whole event');
  clear.onclick = () => cleanup(e, false);
  del.onclick = () => cleanup(e, true);
  body.replaceChildren(
    h('h3', 'Reports'), h('p.muted', 'The Excel report has the attendance list (time in and time out for every session), a summary, and every scan with who scanned it. Times are Philippine time.'),
    h('div.row', xl, cs, pr), h('hr'),
    h('div.card.flat.dangerzone', h('h3', 'Free up storage'),
      h('p', h('b', 'Clear'), ' removes every registration and attendance record but keeps the event, its sessions and its ID design. ', h('b', 'Delete'), ' removes everything, design included.'),
      h('p.small.muted', 'Neither can be undone. Download the report first.'),
      h('div.row', clear, del)));
}

async function run(btn, fn) { busy(btn, true, 'Preparing…'); try { await fn(); } catch (x) { toast(friendly(x), 'bad'); } finally { busy(btn, false); } }

async function cleanup(e, whole) {
  const typed = h('input', { type: 'text', placeholder: e.code, autocomplete: 'off' });
  const go = h('button.btn.danger', whole ? 'Delete the event' : 'Clear the records');
  const dl = h('button.btn.ghost', 'Download the report first');
  const m = modal([h('h3', whole ? `Delete ${e.title}?` : `Clear the records of ${e.title}?`),
    h('p', whole ? 'The event, its sessions, ID design, registrations and attendance will be deleted.' : 'All registrations and attendance of this event will be deleted. Participants’ QR codes will stop working.'),
    h('div.notice.bad', 'This cannot be undone.'),
    h('div.row', { style: { margin: '12px 0' } }, dl),
    h('label', `Type the event code (${e.code}) to confirm`), typed,
    h('div.row.end', { style: { marginTop: '14px' } }, h('button.btn.ghost', { onclick: () => m.close() }, 'Cancel'), go)]);
  dl.onclick = () => run(dl, async () => { const d = await reportData(e); const { header, rows } = attendanceRows(e, d); download(xlsx([{ name: 'Attendance', title: [e.title, `Report before clearing, ${stamp(new Date().toISOString())}`], header, rows }]), safeFile(`${e.code} attendance report`) + '.xlsx'); });
  go.onclick = async () => {
    if (typed.value.trim().toUpperCase() !== e.code) { toast('The code does not match.', 'bad'); typed.focus(); return; }
    busy(go, true, 'Deleting…');
    try {
      if (whole) {
        if (e.design_path) await files.remove('designs', [e.design_path]).catch(() => {});
        await db.remove('events', `id=${eq(e.id)}`);
        current = null;
      } else {
        await db.remove('registrations', `event_id=${eq(e.id)}`);
      }
      m.close(); await refresh(); if (!current && events.length) current = events[0]; tab = 'overview'; render();
      toast(whole ? 'Event deleted.' : 'Records cleared.', 'good');
    } catch (x) { toast(friendly(x), 'bad'); busy(go, false); }
  };
}

async function printSheet(e) {
  const [regs, sess] = await Promise.all([db.all('registrations', `event_id=${eq(e.id)}&select=*&order=full_name.asc`), db.select('sessions', `event_id=${eq(e.id)}&select=*&order=sort.asc,name.asc`)]);
  const pick = sess.length > 1 ? await new Promise((res) => {
    const m = modal([h('h3', 'Which session?'), h('div.stack', sess.map((s) => h('button.btn.ghost', { style: { width: '100%' }, onclick: () => { m.close(); res(s); } }, s.name)))]);
  }) : sess[0];
  const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  const w = window.open('', '_blank');
  if (!w) return toast('Allow pop-ups for this page to print.', 'bad');
  w.document.write(`<!doctype html><meta charset="utf-8"><title>${esc(e.code)} attendance sheet</title>
<style>body{font:11pt Arial,sans-serif;margin:16mm}h1{font:bold 15pt Georgia,serif;margin:0}p{margin:2px 0 10px}table{width:100%;border-collapse:collapse}th,td{border:1px solid #888;padding:5px 6px;text-align:left;vertical-align:top}th{background:#e9f1e6;font-size:9pt}td.n{width:28px}td.t{width:80px}tr{page-break-inside:avoid}</style>
<h1>${esc(e.title)}</h1><p>${esc([eventDates(e), e.venue].filter(Boolean).join(' · '))}<br>Session: <b>${esc(pick?.name || '')}</b> · ${regs.length} registered · printed ${esc(stamp(new Date().toISOString()))}</p>
<table><tr><th>No.</th><th>Code</th><th>Full name</th><th>Role</th><th>Affiliation</th><th>Time in</th><th>Time out</th></tr>
${regs.map((r, i) => `<tr><td class="n">${i + 1}</td><td>${esc(r.code)}</td><td>${esc(r.full_name)}</td><td>${esc(r.role)}</td><td>${esc(r.affiliation)}</td><td class="t"></td><td class="t"></td></tr>`).join('')}
</table><script>window.onload=()=>print()<\/script>`);
  w.document.close();
}

// ------------------------------------------------------------------ staff
function newPassword() {
  const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const b = crypto.getRandomValues(new Uint8Array(10));
  return [...b].map((x) => chars[x % chars.length]).join('');
}

function passwordShown(who, email, password) {
  const m = modal([h('h3', 'Give these to ' + who),
    h('p', 'Sign-in page: ', h('b', new URL('./facilitator.html', location.href).href)),
    h('div.notice', h('div', 'Email: ', h('b', email)), h('div', 'Password: ', h('b', { style: { fontFamily: 'monospace', fontSize: '1.15rem' } }, password))),
    h('p.small.muted', { style: { marginTop: '10px' } }, 'They can change it after signing in (Password, at the top). This password is not shown again.'),
    h('div.row.end', h('button.btn.ghost', { onclick: () => { navigator.clipboard?.writeText(`Email: ${email}\nPassword: ${password}`); toast('Copied.'); } }, 'Copy'), h('button.btn', { onclick: () => m.close() }, 'Done'))]);
}

async function staffPage() {
  const list = h('div');
  const email = h('input', { type: 'email', placeholder: 'name@example.com', autocomplete: 'off' });
  const name = h('input', { type: 'text', placeholder: 'Full name', autocomplete: 'off' });
  const role = h('select', h('option', { value: 'facilitator' }, 'Facilitator'), h('option', { value: 'coordinator' }, 'Coordinator'));
  const pass = h('input', { type: 'text', value: newPassword(), autocomplete: 'off', style: { fontFamily: 'monospace' } });
  const add = h('button.btn', 'Create login');
  const m = modal([h('h3', 'Staff'),
    h('p.small.muted', 'Create a login for a coordinator or facilitator. A temporary password is suggested; they can change it after signing in.'),
    h('div.grid2', h('div', h('label', 'Email'), email), h('div', h('label', 'Full name'), name)),
    h('div.grid2', { style: { marginTop: '10px' } }, h('div', h('label', 'Role'), role),
      h('div', h('label', 'Temporary password ', h('span.hint', '(at least 8 characters)')), h('div.row', { style: { flexWrap: 'nowrap' } }, h('div.grow', pass), h('button.btn.small.ghost', { onclick: () => { pass.value = newPassword(); } }, 'New')))),
    h('div.row.end', { style: { marginTop: '10px' } }, add), h('hr'), list,
    h('div.row.end', h('button.btn.ghost', { onclick: () => m.close() }, 'Close'))], { wide: true });

  async function load() {
    const rows = await db.select('staff', 'select=*&order=role.asc,full_name.asc');
    list.replaceChildren(h('div.tablewrap', h('table.list', h('tr', h('th', 'Name'), h('th', 'Email'), h('th', 'Role'), h('th', '')), rows.map((s) => h('tr',
      h('td', s.full_name), h('td', s.email), h('td', s.role),
      h('td', s.user_id === me.user_id ? h('span.tiny.muted', 'you') : h('div.row',
        h('button.btn.small.ghost', { onclick: () => changeRole(s) }, s.role === 'coordinator' ? 'Make facilitator' : 'Make coordinator'),
        h('button.btn.small.ghost', { onclick: () => resetPassword(s) }, 'New password'),
        h('button.btn.small.danger.ghost', { onclick: () => removeStaff(s) }, 'Remove'))))))));
  }
  async function changeRole(s) {
    try { await db.rpc('add_staff', { p_email: s.email, p_role: s.role === 'coordinator' ? 'facilitator' : 'coordinator', p_full_name: s.full_name }); load(); }
    catch (x) { toast(friendly(x), 'bad'); }
  }
  async function resetPassword(s) {
    const pw = newPassword();
    if (!(await confirmBox('Set a new password?', `${s.full_name || s.email} will need the new password to sign in. Their current one stops working.`, 'Set new password'))) return;
    try { await staffAdmin({ action: 'set_password', user_id: s.user_id, password: pw }); passwordShown(s.full_name || s.email, s.email, pw); }
    catch (x) { toast(friendly(x), 'bad'); }
  }
  async function removeStaff(s) {
    if (!(await confirmBox('Remove this person?', `${s.full_name || s.email} will be removed from the staff and their login deleted. Attendance they recorded stays.`, 'Remove', true))) return;
    try { await staffAdmin({ action: 'remove', user_id: s.user_id }); load(); toast('Removed.'); }
    catch (x) {
      if (x.code !== 'FUNCTION_MISSING') return toast(friendly(x), 'bad');
      try { await db.remove('staff', `user_id=${eq(s.user_id)}`); load(); toast('Removed from the staff. Their login is still in Supabase (the staff-admin function is not installed).'); }
      catch (y) { toast(friendly(y), 'bad'); }
    }
  }
  add.onclick = async () => {
    const em = email.value.trim().toLowerCase(), nm = name.value.trim(), pw = pass.value.trim();
    if (!em || !nm) return toast('Enter the email and full name.', 'bad');
    if (pw.length < 8) return toast('The password needs at least 8 characters.', 'bad');
    busy(add, true, 'Creating…');
    try {
      await staffAdmin({ action: 'create', email: em, password: pw, full_name: nm, role: role.value });
      passwordShown(nm, em, pw);
      email.value = ''; name.value = ''; pass.value = newPassword(); load();
    } catch (x) {
      if (x.code === 'EMAIL_EXISTS' || x.code === 'FUNCTION_MISSING') {
        // the login exists already (or was made in Supabase by hand): just give it the role
        try {
          await db.rpc('add_staff', { p_email: em, p_role: role.value, p_full_name: nm });
          email.value = ''; name.value = ''; load();
          toast(x.code === 'EMAIL_EXISTS' ? 'That login already existed: it now has the role. Use New password if they need one.' : 'Added the existing login with its role.', 'good');
        } catch (y) { toast(friendly(y.code === 'USER_NOT_FOUND' && x.code === 'FUNCTION_MISSING' ? x : y), 'bad'); }
      } else toast(friendly(x), 'bad');
    } finally { busy(add, false); }
  };
  load().catch((x) => list.replaceChildren(h('div.notice.bad', friendly(x))));
}

main().catch((x) => app.replaceChildren(h('div.card', h('div.notice.bad', friendly(x)), h('button.btn', { onclick: () => location.reload() }, 'Reload'))));
