// A small client for Supabase's web API (sign-in, tables, functions, file storage), with no library.
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

const SESSION_KEY = 'csuet.session';
let session = load();

function load() {
  try { return JSON.parse(localStorage.getItem(SESSION_KEY)) || null; } catch { return null; }
}
function store(s) {
  session = s;
  try { s ? localStorage.setItem(SESSION_KEY, JSON.stringify(s)) : localStorage.removeItem(SESSION_KEY); } catch { /* private window */ }
}

export class ApiError extends Error {
  constructor(message, status, code) { super(message); this.status = status; this.code = code; }
}

// Database errors raised as  raise exception 'EVENT_FULL'  come back with that word as the message.
function readError(status, body) {
  let msg = '', code = '';
  if (body && typeof body === 'object') {
    msg = body.message || body.msg || body.error_description || body.error || '';
    code = body.code || body.error_code || '';
  } else if (typeof body === 'string') msg = body;
  const word = /^[A-Z_]{4,}$/.test(msg) ? msg : '';
  return new ApiError(word || msg || `Request failed (${status})`, status, word || code);
}

async function request(path, { method = 'GET', body, headers = {}, auth = true, raw = false } = {}) {
  if (auth) await fresh();
  const h = { apikey: SUPABASE_KEY, ...headers };
  if (auth && session?.access_token) h.Authorization = `Bearer ${session.access_token}`;
  if (body !== undefined && !(body instanceof Blob) && !(body instanceof ArrayBuffer)) {
    h['Content-Type'] = h['Content-Type'] || 'application/json';
    body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(SUPABASE_URL + path, { method, headers: h, body });
  } catch (e) {
    throw new ApiError('OFFLINE', 0, 'OFFLINE');
  }
  const text = await res.text();
  let data = null;
  if (text) { try { data = JSON.parse(text); } catch { data = text; } }
  if (!res.ok) {
    if (res.status === 401 && auth && session) { store(null); }
    throw readError(res.status, data);
  }
  return raw ? res : data;
}

// ------------------------------------------------------------------ sign-in
export function currentUser() { return session?.user || null; }

export async function signIn(email, password) {
  const data = await request('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password }, auth: false });
  store(withExpiry(data));
  return data.user;
}

// a signed-in person changes their own password (no admin rights needed)
export async function changePassword(password) {
  await request('/auth/v1/user', { method: 'PUT', body: { password } });
}

// the staff-admin server function (supabase/functions/staff-admin)
export async function staffAdmin(body) {
  try { return await request('/functions/v1/staff-admin', { method: 'POST', body }); }
  catch (e) {
    if (e.status === 404 && !/^[A-Z_]+$/.test(e.message)) throw new ApiError('FUNCTION_MISSING', 404, 'FUNCTION_MISSING');
    throw e;
  }
}

export async function signOut() {
  try { if (session) await request('/auth/v1/logout', { method: 'POST' }); } catch { /* signing out offline is fine */ }
  store(null);
}

function withExpiry(d) { return { ...d, expires_at_ms: Date.now() + (d.expires_in || 3600) * 1000 }; }

async function fresh() {
  if (!session?.refresh_token) return;
  if (Date.now() < session.expires_at_ms - 60_000) return;
  if (!navigator.onLine) return;                          // keep the old token; offline work does not need it
  try {
    const d = await request('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: session.refresh_token }, auth: false });
    store(withExpiry(d));
  } catch (e) {
    if (e.status === 400 || e.status === 401) store(null);
  }
}

// ------------------------------------------------------------------ tables and functions
export const db = {
  select: (table, query = '') => request(`/rest/v1/${table}?${query}`),
  // every row, past the server's 1000-row page limit
  async all(table, query = '') {
    const out = [];
    for (let offset = 0; ; offset += 1000) {
      const page = await request(`/rest/v1/${table}?${query}${query ? '&' : ''}limit=1000&offset=${offset}`);
      out.push(...page);
      if (page.length < 1000) return out;
    }
  },
  insert: (table, rows) => request(`/rest/v1/${table}`, { method: 'POST', body: rows, headers: { Prefer: 'return=representation' } }),
  update: (table, query, patch) => request(`/rest/v1/${table}?${query}`, { method: 'PATCH', body: patch, headers: { Prefer: 'return=representation' } }),
  remove: (table, query) => request(`/rest/v1/${table}?${query}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } }),
  rpc: (fn, args = {}) => request(`/rest/v1/rpc/${fn}`, { method: 'POST', body: args }),
};

// ------------------------------------------------------------------ files (ID designs)
export const files = {
  publicUrl: (bucket, path) => `${SUPABASE_URL}/storage/v1/object/public/${bucket}/${path.split('/').map(encodeURIComponent).join('/')}`,
  upload: (bucket, path, blob) => request(`/storage/v1/object/${bucket}/${path}`, { method: 'POST', body: blob, headers: { 'Content-Type': blob.type || 'application/octet-stream', 'x-upsert': 'false' } }),
  remove: (bucket, paths) => request(`/storage/v1/object/${bucket}`, { method: 'DELETE', body: { prefixes: paths } }),
};

export const eq = (v) => `eq.${encodeURIComponent(v)}`;
