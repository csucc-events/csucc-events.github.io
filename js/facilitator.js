// Facilitator: pick an event and session, scan Event IDs for time in and time out (works offline),
// find a participant and show their ID, and register walk-ins.
import { db, files, eq, currentUser } from './sb.js';
import { h, $, friendly, toast, modal, busy, download, normalizeCode, newCode, uuid, fmtTime, fmtDateTime, eventDates } from './util.js';
import { shell, registerWorker } from './shell.js';
import { requireStaff, rememberStaff } from './staffauth.js';
import { designFor, designUrl, blobToDataUrl } from './design.js';
import { renderId, canvasToPng, idFileName, printWidth, loadFonts } from './idcard.js';

const app = $('#app');
const sh = shell('Facilitator');
registerWorker();
loadFonts();

// ------------------------------------------------------------------ what the phone keeps (survives losing the signal)
const K = {
  events: (u) => `csuet.f.events.${u}`,
  pack: (e) => `csuet.f.pack.${e}`,               // {event, sessions, roster, design, at}
  att: (s) => `csuet.f.att.${s}`,                 // {code: {in: iso, out: iso}}
  queue: 'csuet.f.queue',                         // scans not yet sent
  walkins: 'csuet.f.walkins',                     // walk-ins made offline, not yet sent
  problems: 'csuet.f.problems',
  choice: 'csuet.f.choice',                       // {event, session, mode}
  device: 'csuet.f.device',
};
const get = (k, d = null) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } };
const put = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { toast('This phone is out of storage space for the app.', 'bad'); return false; } };

let me = null, pack = null, session = null, mode = 'in', view = 'scan';
const device = get(K.device) || (() => { const d = 'Phone ' + newCode().slice(0, 4); put(K.device, d); return d; })();

async function main() {
  const r = await requireStaff(app, sh, ['facilitator', 'coordinator'], 'Facilitator sign-in');
  me = r.staff || { user_id: r.user.id, full_name: r.user.email, role: 'facilitator' };
  if (!r.offline) rememberStaff(me);
  const choice = get(K.choice);
  if (choice?.event && get(K.pack(choice.event))) {
    pack = get(K.pack(choice.event));
    session = pack.sessions.find((s) => s.id === choice.session) || null;
    mode = choice.mode || 'in';
    if (session) { screen(); refreshPack(true); return; }
  }
  pickEvent();
}

// ------------------------------------------------------------------ choose the event and the session
async function pickEvent() {
  stopCamera();
  app.replaceChildren(h('div.card.muted', 'Loading your events…'));
  let events = get(K.events(me.user_id), []);
  try {
    if (me.role === 'coordinator') events = await db.select('events', 'select=*&order=starts_on.desc.nullslast');
    else {
      const mine = await db.select('event_facilitators', `user_id=${eq(me.user_id)}&select=event_id`);
      events = mine.length ? await db.select('events', `id=in.(${mine.map((m) => m.event_id).join(',')})&select=*&order=starts_on.desc.nullslast`) : [];
    }
    put(K.events(me.user_id), events);
  } catch (e) { if (e.code !== 'OFFLINE') toast(friendly(e), 'bad'); }
  app.replaceChildren(h('h2', 'Choose the event'),
    events.length ? h('div.stack', events.map((e) => h('button.card', { style: { width: '100%', textAlign: 'left', cursor: 'pointer', font: 'inherit' }, onclick: () => openEvent(e) },
      h('b', e.title), h('div.small.muted', `${e.code}${e.starts_on ? ' · ' + eventDates(e) : ''}`), get(K.pack(e.id)) ? h('div.tiny', { style: { color: 'var(--good)' } }, '✓ Ready offline on this phone') : null)))
      : h('div.card', h('p', 'No events are assigned to you yet.'), h('p.muted', 'Ask the event coordinator to add you as a facilitator, then reload this page.')));
}

async function openEvent(e) {
  app.replaceChildren(h('div.card.muted', 'Getting the event ready for offline use…'));
  try { pack = await downloadPack(e); }
  catch (x) {
    pack = get(K.pack(e.id));
    if (!pack) { app.replaceChildren(h('div.card', h('div.notice.bad', friendly(x)), h('p'), h('button.btn', { onclick: pickEvent }, 'Back'))); return; }
    toast('Offline: using what this phone saved earlier.', 'bad');
  }
  pickSession();
}

// event, sessions, every registrant and the ID design, saved on the phone
async function downloadPack(e) {
  const [sessions, roster] = await Promise.all([
    db.select('sessions', `event_id=${eq(e.id)}&select=*&order=sort.asc,name.asc`),
    db.all('registrations', `event_id=${eq(e.id)}&select=id,code,full_name,email,role,affiliation,source&order=full_name.asc`)]);
  let design = get(K.pack(e.id))?.design || null;
  const old = get(K.pack(e.id));
  if (e.design_path && (!design || old?.event?.design_path !== e.design_path)) {
    try { const res = await fetch(designUrl(e)); design = await blobToDataUrl(await res.blob()); } catch { /* keep the old one */ }
  }
  if (!e.design_path) design = null;
  const p = { event: e, sessions, roster: mergeWalkins(e.id, roster), design, at: new Date().toISOString() };
  put(K.pack(e.id), p);
  return p;
}

function mergeWalkins(eventId, roster) {
  const pending = get(K.walkins, []).filter((w) => w.event_id === eventId && !roster.some((r) => r.code === w.code));
  return [...roster, ...pending.map((w) => ({ ...w, pending: true }))];
}

function pickSession() {
  const e = pack.event;
  app.replaceChildren(
    h('div.row', { style: { marginBottom: '10px' } }, h('button.linkbtn', { onclick: pickEvent }, '← Events')),
    h('h2', e.title), h('p.muted', `Ready offline · ${pack.roster.length} registered · updated ${fmtTime(pack.at)}`),
    h('h3', 'Choose the session'),
    pack.sessions.length ? h('div.stack', pack.sessions.map((s) => h('button.btn.ghost.big', { onclick: () => { session = s; saveChoice(); screen(); refreshPack(false); } }, s.name)))
      : h('div.notice.warn', 'This event has no sessions yet. Ask the coordinator to add one.'));
}

function saveChoice() { put(K.choice, { event: pack.event.id, session: session?.id, mode }); }

// ------------------------------------------------------------------ main screen
let els = {};
function screen() {
  stopCamera();
  const tabs = h('div.tabs', [['scan', 'Scan'], ['find', 'Find & show ID'], ['walkin', 'Walk-in']].map(([k, t]) => h('button' + (view === k ? '.on' : ''), { onclick: () => { view = k; screen(); } }, t)));
  els.status = h('div.status');
  els.counts = h('div.counts');
  const head = h('div.card', { style: { padding: '12px 14px' } },
    h('div.row.between', h('div.grow', h('b', pack.event.title), h('div.small.muted', session.name)),
      h('button.btn.small.ghost', { onclick: () => { stopCamera(); pickSession(); } }, 'Change')),
    h('div', { style: { height: '8px' } }), els.status);
  const body = h('div');
  app.replaceChildren(head, tabs, body);
  ({ scan: scanView, find: findView, walkin: walkinView })[view](body);
  status(); counts();
}

function status() {
  if (!els.status) return;
  const q = get(K.queue, []).length + get(K.walkins, []).length;
  const online = navigator.onLine;
  const probs = get(K.problems, []);
  els.status.replaceChildren(h('span.dot.' + (online ? 'on' : 'off')), online ? 'Online' : 'Offline: scans are saved on this phone',
    h('span', { style: { marginLeft: 'auto' } }, q ? `${q} waiting to send` : 'All sent'),
    probs.length ? h('button.btn.small.danger.ghost', { onclick: showProblems }, `${probs.length} not accepted`) : null);
}

function attOf() { return get(K.att(session.id), {}); }
function counts() {
  if (!els.counts) return;
  const att = attOf();
  const vals = Object.values(att);
  els.counts.replaceChildren(h('div', h('b', pack.roster.length), 'registered'), h('div', h('b', vals.filter((v) => v.in).length), 'timed in'), h('div', h('b', vals.filter((v) => v.out).length), 'timed out'));
}

// ------------------------------------------------------------------ scanning
let stream = null, detector = null, loopTimer = null, lastCode = '', lastAt = 0, audio = null;
const work = document.createElement('canvas');

function scanView(body) {
  els.result = h('div.result.wait', h('div.nm', 'Ready'), h('div.sub', 'Point the camera at the QR code on the Event ID.'));
  els.video = h('video', { playsInline: true, muted: true, autoplay: true });
  els.idle = h('div.idle', h('div', h('p', 'The camera is off.'), h('button.btn.gold.big', { onclick: startCamera }, 'Start scanning')));
  els.hud = h('div.hud.hidden', h('button.btn.small.light', { onclick: stopCamera }, 'Stop'), h('button.btn.small.light.hidden', { id: 'torch', onclick: toggleTorch }, 'Light'));
  const box = h('div.scanner', els.video, h('div.frame'), els.idle, els.hud);
  const modeBox = h('div.mode', h('button.in' + (mode === 'in' ? '.on' : ''), { onclick: () => setMode('in') }, 'TIME IN'), h('button.out' + (mode === 'out' ? '.on' : ''), { onclick: () => setMode('out') }, 'TIME OUT'));
  const manual = h('input', { type: 'text', placeholder: 'Type a code, e.g. K7QM-4XPD', autocapitalize: 'characters', autocomplete: 'off' });
  body.append(h('div.stack', modeBox, box, els.result, els.counts,
    h('form.row', { onsubmit: (ev) => { ev.preventDefault(); handle(manual.value, 'typed'); manual.value = ''; } }, h('div.grow', manual), h('button.btn', 'Record')),
    h('p.tiny.muted', 'A USB or Bluetooth QR scanner also works: click the box above and scan. Each scan is saved on this phone first and sent when there is a signal.')));
  function setMode(m) { mode = m; saveChoice(); modeBox.children[0].classList.toggle('on', m === 'in'); modeBox.children[1].classList.toggle('on', m === 'out'); show('wait', m === 'in' ? 'TIME IN' : 'TIME OUT', 'Ready for the next ID.'); }
}

async function startCamera() {
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    audio.resume?.();
  } catch { /* no sound on this phone */ }
  if (!navigator.mediaDevices?.getUserMedia) { toast('This browser cannot use the camera here. Use Chrome, over https.', 'bad'); return; }
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
  } catch (e) {
    toast(e.name === 'NotAllowedError' ? 'Camera permission was refused. Allow the camera for this site in Chrome’s settings.' : 'The camera could not start: ' + e.message, 'bad');
    return;
  }
  els.video.srcObject = stream;
  await els.video.play().catch(() => {});
  els.idle.classList.add('hidden'); els.hud.classList.remove('hidden');
  const track = stream.getVideoTracks()[0];
  if (track?.getCapabilities?.().torch) $('#torch')?.classList.remove('hidden');
  detector = null;
  if ('BarcodeDetector' in window) {
    try { if ((await window.BarcodeDetector.getSupportedFormats()).includes('qr_code')) detector = new window.BarcodeDetector({ formats: ['qr_code'] }); } catch { detector = null; }
  }
  loop();
}

let torchOn = false;
async function toggleTorch() {
  const t = stream?.getVideoTracks()[0];
  try { torchOn = !torchOn; await t.applyConstraints({ advanced: [{ torch: torchOn }] }); } catch { toast('The light is not available.', 'bad'); }
}

function stopCamera() {
  clearTimeout(loopTimer); loopTimer = null;
  stream?.getTracks().forEach((t) => t.stop()); stream = null;
  if (els.video) els.video.srcObject = null;
  els.idle?.classList.remove('hidden'); els.hud?.classList.add('hidden');
}

async function loop() {
  if (!stream) return;
  const v = els.video;
  if (v.readyState >= 2 && v.videoWidth) {
    try {
      let text = null;
      if (detector) {
        const found = await detector.detect(v);
        text = found[0]?.rawValue || null;
      } else if (window.jsQR) {
        const scale = Math.min(1, 640 / v.videoWidth);
        work.width = Math.round(v.videoWidth * scale); work.height = Math.round(v.videoHeight * scale);
        const x = work.getContext('2d', { willReadFrequently: true });
        x.drawImage(v, 0, 0, work.width, work.height);
        const img = x.getImageData(0, 0, work.width, work.height);
        text = window.jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' })?.data || null;
      }
      if (text) handle(text, 'camera');
    } catch (e) { console.warn(e); }
  }
  loopTimer = setTimeout(loop, detector ? 90 : 140);
}

function beep(kind) {
  try { navigator.vibrate?.(kind === 'ok' ? 80 : [60, 60, 60, 60, 160]); } catch { /* ignore */ }
  if (!audio) return;
  try {
    const tones = kind === 'ok' ? [[1320, 0, 0.09]] : kind === 'dup' ? [[660, 0, 0.08], [660, 0.12, 0.08]] : [[220, 0, 0.32]];
    for (const [f, at, d] of tones) {
      const o = audio.createOscillator(), g = audio.createGain();
      o.frequency.value = f; o.type = kind === 'err' ? 'square' : 'sine';
      g.gain.setValueAtTime(0.0001, audio.currentTime + at);
      g.gain.exponentialRampToValueAtTime(0.35, audio.currentTime + at + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + at + d);
      o.connect(g).connect(audio.destination); o.start(audio.currentTime + at); o.stop(audio.currentTime + at + d + 0.02);
    }
  } catch { /* ignore */ }
}

function show(kind, name, sub) {
  if (!els.result) return;
  els.result.className = 'result ' + kind;
  els.result.replaceChildren(h('div.nm', name), h('div.sub', sub));
}

// one scan, from the camera, a USB scanner or typed
function handle(raw, how) {
  const code = normalizeCode(raw);
  const now = Date.now();
  if (code && code === lastCode && now - lastAt < 2500) return;     // the same ID still in front of the camera
  lastCode = code || raw; lastAt = now;
  if (!code) { show('err', 'Not an Event ID', 'This QR code is not a participant code.'); beep('err'); return; }
  const person = pack.roster.find((r) => r.code === code);
  const att = attOf();
  const rec = att[code] || {};
  const label = mode === 'in' ? 'Time in' : 'Time out';
  if (mode === 'in' && rec.out) {                                     // time out may come first; time in may not follow it
    show('err', person?.full_name || code, `Already timed out at ${fmtTime(rec.out)}. Time in is not allowed after time out.`);
    beep('err'); return;
  }
  if (rec[mode]) {
    show('dup', person?.full_name || code, `Already ${mode === 'in' ? 'timed in' : 'timed out'} at ${fmtTime(rec[mode])}. Nothing new recorded.`);
    beep('dup'); return;
  }
  const at = new Date().toISOString();
  rec[mode] = at; att[code] = rec;
  put(K.att(session.id), att);
  const q = get(K.queue, []);
  q.push({ id: uuid(), code, session_id: session.id, kind: mode, scanned_at: at, device: `${device} · ${me.full_name || ''}`.slice(0, 80) });
  put(K.queue, q);
  if (person) {
    const warn = mode === 'out' && !rec.in ? ' (no time in recorded)' : '';
    show('ok', person.full_name, `${person.role} · ${label} ${fmtTime(at)}${warn}`);
    beep('ok');
  } else {
    show('wait', code, `${label} saved. Not in this phone's list yet: checking with the server…`);
    beep('dup');
  }
  status(); counts();
  sync();
}

// ------------------------------------------------------------------ sending what was saved
let syncing = false;
async function sync() {
  if (syncing || !navigator.onLine) { status(); return; }
  syncing = true;
  try {
    // walk-ins first: their scans need them to exist
    let w = get(K.walkins, []);
    for (const item of [...w]) {
      const r = await db.rpc('register_walkin', { p_event: item.event_id, p_full_name: item.full_name, p_email: item.email, p_role: item.role, p_affiliation: item.affiliation, p_code: item.code });
      if (r.code !== item.code) {                                       // the code was taken: fix the scans that used it
        const q = get(K.queue, []).map((s) => (s.code === item.code ? { ...s, code: r.code } : s));
        put(K.queue, q);
        addProblem(`Walk-in ${item.full_name} got a new code ${r.code} (show them their ID again).`);
      }
      w = get(K.walkins, []).filter((x) => x.code !== item.code); put(K.walkins, w);
    }
    let q = get(K.queue, []);
    while (q.length) {
      const batch = q.slice(0, 50);
      const answers = await db.rpc('record_scans', { p_scans: batch });
      const done = new Set();
      for (const a of answers) {
        done.add(a.id);
        const s = batch.find((b) => b.id === a.id);
        if (a.status === 'duplicate' && s) {
          const att = get(K.att(s.session_id), {});
          if (att[s.code]) { att[s.code][s.kind] = a.at; put(K.att(s.session_id), att); }
        } else if (['unknown', 'other_event', 'not_allowed', 'after_out'].includes(a.status) && s) {
          const why = { unknown: 'is not registered', other_event: 'is registered for a different event', not_allowed: 'could not be recorded (no access to this event)',
            after_out: `was already timed out at ${fmtTime(a.at)} on another phone, so the time in was refused` }[a.status];
          if (a.status === 'after_out') { const att = get(K.att(s.session_id), {}); att[s.code] = { ...(att[s.code] || {}), out: a.at }; put(K.att(s.session_id), att); }
          addProblem(`${s.code} ${why} (${s.kind === 'in' ? 'time in' : 'time out'} at ${fmtTime(s.scanned_at)}).`);
          const att = get(K.att(s.session_id), {});
          if (att[s.code]) { delete att[s.code][s.kind]; put(K.att(s.session_id), att); }
          if (session?.id === s.session_id && lastCode === s.code) { show('err', s.code, `Not accepted: this code ${why}.`); beep('err'); }
        } else if (a.status === 'recorded' && s && session?.id === s.session_id && lastCode === s.code && !pack.roster.find((r) => r.code === s.code)) {
          show('ok', a.full_name, `${a.role} · ${s.kind === 'in' ? 'Time in' : 'Time out'} ${fmtTime(s.scanned_at)}`); beep('ok');
          refreshPack(false);
        }
      }
      q = get(K.queue, []).filter((s) => !done.has(s.id));
      put(K.queue, q);
      if (!answers.length) break;
    }
  } catch (e) {
    if (e.code !== 'OFFLINE') console.warn('sync', e);
  } finally {
    syncing = false;
    status(); counts();
  }
}

function addProblem(text) { const p = get(K.problems, []); p.push({ text, at: new Date().toISOString() }); put(K.problems, p.slice(-100)); status(); }
function showProblems() {
  const m = modal([h('h3', 'Scans that were not accepted'), h('p.small.muted', 'These codes were saved on this phone but the server did not accept them.'),
    h('ul', get(K.problems, []).map((p) => h('li', `${fmtTime(p.at)}: ${p.text}`))),
    h('div.row.end', h('button.btn.ghost', { onclick: () => { put(K.problems, []); m.close(); status(); } }, 'Clear the list'), h('button.btn', { onclick: () => m.close() }, 'Close'))]);
}

// the server's view: new registrations and other phones' scans
async function refreshPack(quiet) {
  if (!navigator.onLine || !pack) return;
  try {
    const events = await db.select('events', `id=${eq(pack.event.id)}&select=*`);
    if (!events.length) { toast('This event is no longer available to you.', 'bad'); return; }
    pack = await downloadPack(events[0]);
    session = pack.sessions.find((s) => s.id === session?.id) || session;
    if (session) {
      const rows = await db.all('attendance', `session_id=${eq(session.id)}&select=registration_id,kind,scanned_at`);
      const byId = new Map(pack.roster.map((r) => [r.id, r.code]));
      const att = attOf();
      for (const a of rows) {
        const code = byId.get(a.registration_id);
        if (!code) continue;
        att[code] = att[code] || {};
        if (!att[code][a.kind] || a.scanned_at < att[code][a.kind]) att[code][a.kind] = a.scanned_at;
      }
      put(K.att(session.id), att);
    }
    counts(); status();
    if (!quiet) toast(`Up to date: ${pack.roster.length} registered.`);
  } catch (e) { if (e.code !== 'OFFLINE' && !quiet) toast(friendly(e), 'bad'); }
}

// ------------------------------------------------------------------ find a participant and show the ID
function findView(body) {
  const q = h('input', { type: 'search', placeholder: 'Name, code or email', autocomplete: 'off' });
  const list = h('div.stack');
  const run = () => {
    const s = q.value.trim().toLowerCase();
    const code = normalizeCode(s);
    const hits = !s ? [] : pack.roster.filter((r) => (code && r.code === code) || r.full_name.toLowerCase().includes(s) || (r.email || '').toLowerCase().includes(s) || r.code.toLowerCase().includes(s)).slice(0, 30);
    list.replaceChildren(...(s && !hits.length ? [h('p.muted', 'No one found on this phone’s list. If they registered in the last minutes, tap Update list.')] : hits.map(personRow)));
  };
  q.oninput = run;
  body.append(h('div.stack', h('div.row', h('div.grow', q), h('button.btn.ghost.small', { onclick: () => refreshPack(false).then(run) }, 'Update list')), list,
    h('p.tiny.muted', `${pack.roster.length} on this phone’s list, updated ${fmtTime(pack.at)}.`)));
  q.focus();
}

function personRow(r) {
  const rec = attOf()[r.code] || {};
  return h('div.card.flat', { style: { margin: 0, padding: '12px' } },
    h('div.row.between', h('div.grow', h('b', r.full_name), h('div.small.muted', `${r.role} · ${r.affiliation || ''}`), h('div.tiny', r.code, r.pending ? ' · walk-in, not sent yet' : '')),
      h('div.tiny', { style: { textAlign: 'right' } }, rec.in ? `In ${fmtTime(rec.in)}` : 'Not in', h('br'), rec.out ? `Out ${fmtTime(rec.out)}` : '')),
    h('div.row', { style: { marginTop: '8px' } },
      h('button.btn.small', { onclick: () => showId(r) }, 'Show ID'),
      h('button.btn.small.ghost', { onclick: () => { handleFor(r); } }, mode === 'in' ? 'Record time in' : 'Record time out')));
}

function handleFor(r) {
  view = 'scan'; screen();
  lastCode = ''; handle(r.code, 'manual');
}

async function showId(r) {
  const m = modal([h('p.muted', 'Making the ID…')]);
  try {
    const { img, layout } = await designFor(pack.event, pack.design);
    const c = await renderId(img, r, layout);
    const blob = await canvasToPng(c, printWidth(layout, c.width, c.height));
    const file = new File([blob], idFileName(pack.event, r), { type: 'image/png' });
    const canShare = navigator.canShare?.({ files: [file] });
    m.box.replaceChildren(
      h('div.bigid', h('img', { src: URL.createObjectURL(blob), alt: `Event ID of ${r.full_name}` })),
      h('p.small.muted', { style: { textAlign: 'center', marginTop: '10px' } }, 'The participant can photograph this screen, or you can download or share the picture.'),
      h('div.row.end', h('button.btn.ghost', { onclick: () => m.close() }, 'Close'),
        canShare ? h('button.btn.ghost', { onclick: async () => { try { await navigator.share({ files: [file], title: 'Event ID' }); } catch (x) { if (x.name !== 'AbortError') toast('Sharing failed.', 'bad'); } } }, 'Share') : null,
        h('button.btn', { onclick: () => download(blob, file.name) }, 'Download')));
  } catch (x) { m.box.replaceChildren(h('div.notice.bad', friendly(x)), h('button.btn', { onclick: () => m.close() }, 'Close')); }
}

// ------------------------------------------------------------------ walk-ins
function walkinView(body) {
  const e = pack.event;
  const name = h('input', { type: 'text', autocapitalize: 'words' });
  const mail = h('input', { type: 'email', inputMode: 'email', placeholder: 'optional' });
  const role = h('select', h('option', { value: '' }, 'Choose'), ...e.roles.map((r) => h('option', { value: r }, r)));
  const aff = h('input', { type: 'text', autocapitalize: 'words' });
  const also = h('input', { type: 'checkbox', checked: true });
  const ok = h('button.btn.big', 'Register walk-in');
  body.append(h('form.card', { onsubmit: async (ev) => {
    ev.preventDefault();
    if (name.value.trim().length < 2) return toast('Enter the full name.', 'bad');
    if (!role.value) return toast('Choose a role.', 'bad');
    if (mail.value && !mail.checkValidity()) return toast('Check the email address.', 'bad');
    busy(ok, true, 'Registering…');
    const person = { event_id: e.id, full_name: name.value.trim().replace(/\s+/g, ' '), email: mail.value.trim().toLowerCase(), role: role.value, affiliation: aff.value.trim(), code: newCode(), source: 'walk-in' };
    try {
      if (navigator.onLine) {
        try {
          const r = await db.rpc('register_walkin', { p_event: e.id, p_full_name: person.full_name, p_email: person.email, p_role: person.role, p_affiliation: person.affiliation, p_code: person.code });
          Object.assign(person, { id: r.id, code: r.code });
        } catch (x) { if (x.code !== 'OFFLINE') throw x; queueWalkin(person); }
      } else queueWalkin(person);
      pack.roster.push(person); put(K.pack(e.id), pack);
      name.value = ''; mail.value = ''; role.value = ''; aff.value = '';
      if (also.checked) { const was = mode; mode = 'in'; lastCode = ''; handle(person.code, 'walk-in'); mode = was; }
      showId(person);
      status(); counts();
    } catch (x) { toast(friendly(x), 'bad'); } finally { busy(ok, false); }
  } },
  h('h3', 'Register a walk-in'), h('p.small.muted', 'For people who did not register online. Works offline too; it is sent when there is a signal.'),
  h('div.field', h('label', 'Full name'), name), h('div.field', h('label', 'Email'), mail), h('div.field', h('label', 'Role'), role),
  h('div.field', h('label', 'Affiliation ', h('span.hint', '(program and year, school, or office)')), aff),
  h('label.check.field', also, h('span', `Also record their time in for ${session.name}`)),
  h('div.field', ok)));
}
function queueWalkin(p) { const w = get(K.walkins, []); w.push(p); put(K.walkins, w); }

// ------------------------------------------------------------------ keep sending
window.addEventListener('online', () => { status(); sync(); refreshPack(true); });
window.addEventListener('offline', status);
document.addEventListener('visibilitychange', () => { if (document.hidden) stopCamera(); });
setInterval(() => { if (navigator.onLine && (get(K.queue, []).length || get(K.walkins, []).length)) sync(); }, 5000);
setInterval(() => { if (session && document.visibilityState === 'visible') refreshPack(true); }, 30000);

main().catch((x) => app.replaceChildren(h('div.card', h('div.notice.bad', friendly(x)), h('button.btn', { onclick: () => location.reload() }, 'Reload'))));
