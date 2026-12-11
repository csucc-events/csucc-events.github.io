// CSU Event Tracker: staff-admin (a Supabase Edge Function).
// Lets a coordinator create a staff login with a password, set a new password, or remove a login.
// The admin key stays here on Supabase; the web page never sees it.
// Deploy: Supabase > Edge Functions > Deploy a new function > Via Editor, name it  staff-admin,
// paste this whole file, Deploy. Then turn OFF "Verify JWT with legacy secret" (this code checks the caller itself).
//
// Requests (POST, JSON, with the coordinator's own sign-in token):
//   {action: "create", email, password, full_name, role: "coordinator" | "facilitator"}
//   {action: "set_password", user_id, password}
//   {action: "remove", user_id}

const URL_ = Deno.env.get('SUPABASE_URL') ?? '';

// the admin key: the classic service role key, the new secret key, or a secret you add named ADMIN_KEY
function adminKey(): string {
  const direct = Deno.env.get('ADMIN_KEY') || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || Deno.env.get('SUPABASE_SECRET_KEY');
  if (direct) return direct;
  try {
    const keys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}');
    const first = keys.default ?? Object.values(keys)[0];
    if (typeof first === 'string') return first;
  } catch { /* not set */ }
  return '';
}

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const fail = (code: string, status = 400) => reply({ error: code }, status);

function adminHeaders(key: string): Record<string, string> {
  // new sb_secret_ keys go in apikey only; classic JWT keys in both
  const h: Record<string, string> = { apikey: key, 'Content-Type': 'application/json' };
  if (!key.startsWith('sb_')) h.Authorization = `Bearer ${key}`;
  return h;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return fail('METHOD_NOT_ALLOWED', 405);
  const key = adminKey();
  if (!URL_ || !key) return fail('ADMIN_KEY_MISSING', 500);
  const admin = adminHeaders(key);

  // 1. who is asking? (their own sign-in token, checked by Supabase Auth)
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!token) return fail('NOT_SIGNED_IN', 401);
  const who = await fetch(`${URL_}/auth/v1/user`, { headers: { apikey: req.headers.get('apikey') ?? key, Authorization: `Bearer ${token}` } });
  if (!who.ok) return fail('NOT_SIGNED_IN', 401);
  const caller = await who.json();

  // 2. only coordinators
  const me = await fetch(`${URL_}/rest/v1/staff?user_id=eq.${caller.id}&select=role`, { headers: admin });
  const rows = me.ok ? await me.json() : [];
  if (!rows[0] || rows[0].role !== 'coordinator') return fail('NOT_ALLOWED', 403);

  let body: Record<string, string>;
  try { body = await req.json(); } catch { return fail('BAD_REQUEST'); }
  const password = String(body.password ?? '');

  if (body.action === 'create') {
    const email = String(body.email ?? '').trim().toLowerCase();
    const full_name = String(body.full_name ?? '').trim().replace(/\s+/g, ' ');
    const role = String(body.role ?? '');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return fail('EMAIL_INVALID');
    if (full_name.length < 2) return fail('NAME_INVALID');
    if (!['coordinator', 'facilitator'].includes(role)) return fail('ROLE_INVALID');
    if (password.length < 8) return fail('PASSWORD_SHORT');
    const made = await fetch(`${URL_}/auth/v1/admin/users`, {
      method: 'POST', headers: admin,
      body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { full_name } }),
    });
    const user = await made.json();
    if (!made.ok) {
      const msg = JSON.stringify(user);
      if (/already|exists|registered/i.test(msg)) return fail('EMAIL_EXISTS', 409);
      if (/password/i.test(msg)) return fail('PASSWORD_WEAK');
      return reply({ error: 'CREATE_FAILED', detail: user }, 400);
    }
    const st = await fetch(`${URL_}/rest/v1/staff?on_conflict=user_id`, {
      method: 'POST', headers: { ...admin, Prefer: 'resolution=merge-duplicates,return=representation' },
      body: JSON.stringify({ user_id: user.id, email, full_name, role }),
    });
    if (!st.ok) return reply({ error: 'ROLE_FAILED', detail: await st.text() }, 500);
    return reply({ ok: true, user_id: user.id });
  }

  if (body.action === 'set_password' || body.action === 'remove') {
    const id = String(body.user_id ?? '');
    if (!/^[0-9a-f-]{36}$/i.test(id)) return fail('BAD_REQUEST');
    if (id === caller.id && body.action === 'remove') return fail('NOT_YOURSELF');
    const target = await fetch(`${URL_}/rest/v1/staff?user_id=eq.${id}&select=user_id`, { headers: admin });
    if (!(target.ok && (await target.json()).length)) return fail('NOT_STAFF', 404);
    if (body.action === 'set_password') {
      if (password.length < 8) return fail('PASSWORD_SHORT');
      const r = await fetch(`${URL_}/auth/v1/admin/users/${id}`, { method: 'PUT', headers: admin, body: JSON.stringify({ password }) });
      if (!r.ok) return reply({ error: /password/i.test(await r.text()) ? 'PASSWORD_WEAK' : 'UPDATE_FAILED' }, 400);
      return reply({ ok: true });
    }
    const r = await fetch(`${URL_}/auth/v1/admin/users/${id}`, { method: 'DELETE', headers: admin });  // the staff row goes with it
    if (!r.ok) return reply({ error: 'REMOVE_FAILED' }, 400);
    return reply({ ok: true });
  }

  return fail('BAD_REQUEST');
});
