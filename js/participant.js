// Participants: see open events, register, and download the Event ID with its QR code.
import { db, eq } from './sb.js';
import { h, $, eventDates, friendly, busy, download, toast } from './util.js';
import { shell } from './shell.js';
import { designFor, designUrl } from './design.js';
import { renderId, canvasToPng, idFileName, printWidth, loadFonts } from './idcard.js';

const app = $('#app');
const PENDING = 'csuet.pendingId';            // the last registration on this phone, until its ID is saved
shell('Event Registration and Attendance');
loadFonts();

const params = new URLSearchParams(location.search);

async function start() {
  const pending = readPending();
  if (pending) return showId(pending.event, pending.person, true);
  const code = (params.get('e') || '').toUpperCase();
  try {
    if (code) {
      const rows = await db.select('events', `code=${eq(code)}&select=*`);
      if (!rows.length) return notFound(code);
      return form(rows[0]);
    }
    list(await db.select('events', 'status=eq.open&select=*&order=starts_on.asc.nullslast,title.asc'));
  } catch (e) {
    app.replaceChildren(h('div.card', h('div.notice.bad', friendly(e)), h('p'), h('button.btn', { onclick: start }, 'Try again')));
  }
}

function list(events) {
  const hero = h('section.hero', h('h1', 'Event registration'), h('p', 'Choose an event, register, and download your Event ID. Its QR code is your ticket in.'));
  if (!events.length) {
    app.replaceChildren(hero, h('div.card', h('h3', 'No events are open for registration right now.'), h('p.muted', 'Please check again later, or ask the event organizers for the registration link.')));
    return;
  }
  app.replaceChildren(hero, ...events.map((e) => h('div.card.event',
    h('div.thumb', designUrl(e) ? h('img', { src: designUrl(e), alt: '', loading: 'lazy' }) : null),
    h('div.grow',
      h('h3', e.title),
      h('div.meta', [eventDates(e), e.venue].filter(Boolean).join(' · ')),
      e.description ? h('p.small', { style: { margin: '6px 0 10px' } }, e.description) : h('div', { style: { height: '10px' } }),
      h('button.btn', { onclick: () => { history.pushState({}, '', `?e=${encodeURIComponent(e.code)}`); form(e); } }, 'Register')))));
}

function notFound(code) {
  app.replaceChildren(h('div.card', h('h3', 'Event not found'),
    h('p.muted', `There is no open event with the code ${code}. Registration may have closed, or the link may be mistyped.`),
    h('a.btn.ghost', { href: './' }, 'See open events')));
}

function form(e) {
  window.scrollTo(0, 0);
  if (e.status !== 'open') {
    app.replaceChildren(h('div.card', h('h2', e.title), h('div.notice.warn', 'Registration for this event is closed.'), h('p'), h('a.btn.ghost', { href: './' }, 'See open events')));
    return;
  }
  const err = h('div.notice.bad.hidden');
  const name = h('input', { type: 'text', id: 'f-name', required: true, maxLength: 120, autocomplete: 'name', autocapitalize: 'words' });
  const mail = h('input', { type: 'email', id: 'f-mail', required: true, maxLength: 200, autocomplete: 'email', inputMode: 'email' });
  const role = h('select', { id: 'f-role', required: true }, h('option', { value: '' }, 'Choose your role'), ...e.roles.map((r) => h('option', { value: r }, r)));
  const aff = h('input', { type: 'text', id: 'f-aff', required: true, maxLength: 160, autocapitalize: 'words' });
  const ok = h('input', { type: 'checkbox', id: 'f-ok', required: true });
  const submit = h('button.btn.big', { type: 'submit' }, 'Register and get my Event ID');
  const f = h('form', { novalidate: true, onsubmit: send },
    h('div.field', h('label', { for: 'f-name' }, 'Full name ', h('span.hint', '(as it should appear on your ID)')), name),
    h('div.field', h('label', { for: 'f-mail' }, 'Email'), mail),
    h('div.field', h('label', { for: 'f-role' }, 'Role'), role),
    h('div.field', h('label', { for: 'f-aff' }, 'Affiliation ', h('span.hint', '(program and year, school, or office)')), aff),
    h('div.field.notice.small', h('label.check', { for: 'f-ok' }, ok, h('span',
      'I agree that Caraga State University may use my name, email, role and affiliation to register me for this event, record my attendance, and prepare its attendance report. ',
      'The data is stored with the university\'s hosting provider (Supabase, Singapore) and is deleted when the event coordinator clears this event\'s records. ',
      'Data Privacy Act of 2012 (RA 10173).'))),
    err, h('div.field', submit));

  app.replaceChildren(
    h('div.row', { style: { marginBottom: '10px' } }, h('a.linkbtn', { href: './' }, '← All events')),
    h('section.hero', h('h1', e.title), h('p', [eventDates(e), e.venue].filter(Boolean).join(' · '))),
    h('div.card', e.description ? h('p', e.description) : null,
      h('div.notice.warn.small', h('b', 'Important: '), 'after registering you must download your Event ID. Its QR code is scanned at the entrance.'),
      h('hr'), f));

  async function send(ev) {
    ev.preventDefault();
    err.classList.add('hidden');
    const bad = (msg, input) => { err.textContent = msg; err.classList.remove('hidden'); input?.focus(); };
    if (name.value.trim().length < 2) return bad('Please enter your full name.', name);
    if (!mail.checkValidity() || !mail.value.trim()) return bad('Please enter a valid email address.', mail);
    if (!role.value) return bad('Please choose your role.', role);
    if (aff.value.trim().length < 2) return bad('Please enter your program and year, school, or office.', aff);
    if (!ok.checked) return bad('Please tick the box to agree to the privacy notice.', ok);
    busy(submit, true, 'Registering…');
    try {
      const r = await db.rpc('register', { p_event: e.code, p_full_name: name.value, p_email: mail.value, p_role: role.value, p_affiliation: aff.value, p_consent: true });
      const person = { full_name: r.full_name, role: r.role, code: r.code, affiliation: r.affiliation };
      savePending(e, person);
      showId(e, person, false);
    } catch (x) {
      bad(friendly(x));
    } finally { busy(submit, false); }
  }
}

// ------------------------------------------------------------------ the ID must be saved before leaving
function readPending() { try { return JSON.parse(localStorage.getItem(PENDING)); } catch { return null; } }
function savePending(event, person) {
  const e = { id: event.id, code: event.code, title: event.title, design_path: event.design_path, layout: event.layout, starts_on: event.starts_on, ends_on: event.ends_on, venue: event.venue };
  try { localStorage.setItem(PENDING, JSON.stringify({ event: e, person, at: Date.now() })); } catch { /* private window */ }
}
function clearPending() { try { localStorage.removeItem(PENDING); } catch { /* ignore */ } }

async function showId(event, person, returning) {
  let saved = false;
  const guard = (ev) => { if (!saved) { ev.preventDefault(); ev.returnValue = ''; } };
  window.addEventListener('beforeunload', guard);

  const img = h('img.idcard', { alt: `Event ID of ${person.full_name}` });
  const dl = h('button.btn.gold.big', { disabled: true }, 'Download my Event ID');
  const share = h('button.btn.light.big.hidden', { style: { marginTop: '10px' } }, 'Save or share (Photos, Messenger…)');
  const done = h('button.btn.ghost.big.done', { disabled: true, style: { color: '#fff', borderColor: 'rgba(255,255,255,.5)' } }, 'I have saved my Event ID');
  const gate = h('div.idgate', h('div.idgate-in',
    h('div.alarm', h('span.big', returning ? 'Your Event ID is not saved yet' : 'Download your Event ID now'),
      'You need its QR code to enter. Download it before you leave this page.'),
    img,
    h('div.code', person.code),
    h('div.note', `${person.full_name} · ${person.role}`),
    h('div', { style: { marginTop: '16px' } }, dl, share),
    h('ol.steps',
      h('li', 'Tap ', h('b', 'Download my Event ID'), '. It is saved as a picture on your phone.'),
      h('li', 'Check that it is in your Downloads or Photos.'),
      h('li', 'At the venue, show the QR code to a facilitator. Brightness up helps.')),
    done,
    h('p.note', { style: { marginTop: '14px' } }, 'Keep this code too: ', h('b', person.code), '. If you lose the picture, a facilitator at the venue can show your ID again.')));
  document.body.append(gate);
  document.body.classList.add('no-scroll');

  let blob = null;
  try {
    const { img: design, layout } = await designFor(event);
    const canvas = await renderId(design, person, layout);
    blob = await canvasToPng(canvas, printWidth(layout, canvas.width, canvas.height));
    img.src = URL.createObjectURL(blob);
    dl.disabled = false;
    const file = new File([blob], idFileName(event, person), { type: 'image/png' });
    if (navigator.canShare?.({ files: [file] })) {
      share.classList.remove('hidden');
      share.onclick = async () => {
        try { await navigator.share({ files: [file], title: `${event.code} Event ID` }); markSaved(); }
        catch (x) { if (x.name !== 'AbortError') toast('Sharing did not work here. Use Download instead.', 'bad'); }
      };
    }
  } catch (x) {
    console.error(x);
    img.replaceWith(h('div.notice.bad', { style: { color: '#000' } }, 'The ID picture could not be made on this phone. Write down your code: ', h('b', person.code), '. A facilitator can find you by it.'));
    done.disabled = false;
  }
  dl.onclick = () => { download(blob, idFileName(event, person)); markSaved(); };
  function markSaved() { done.disabled = false; dl.textContent = 'Download again'; }
  done.onclick = () => {
    saved = true;
    clearPending();
    window.removeEventListener('beforeunload', guard);
    gate.remove();
    document.body.classList.remove('no-scroll');
    thanks(event, person);
  };
}

function thanks(event, person) {
  app.replaceChildren(h('div.card',
    h('h2', 'You are registered'),
    h('p', `${person.full_name}, you are registered for `, h('b', event.title), '.'),
    h('p.muted', `Your code is ${person.code}. Bring your Event ID (on your phone or printed) to the venue.`),
    h('div.row', h('a.btn.ghost', { href: './' }, 'See other events'))));
}

window.addEventListener('popstate', () => location.reload());
start();
