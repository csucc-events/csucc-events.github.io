// Sign-in shared by the Coordinator and Facilitator pages.
import { signIn, signOut, currentUser, db, eq, changePassword } from './sb.js';
import { h, friendly, busy, modal, toast } from './util.js';

// "Password" in the header: the signed-in person replaces their (temporary) password
export function passwordDialog() {
  const a = h('input', { type: 'password', autocomplete: 'new-password', minLength: 8 });
  const b = h('input', { type: 'password', autocomplete: 'new-password', minLength: 8 });
  const err = h('div.notice.bad.hidden');
  const ok = h('button.btn', 'Change password');
  const m = modal([h('h3', 'Change your password'),
    h('div.field', h('label', 'New password ', h('span.hint', '(at least 8 characters)')), a),
    h('div.field', h('label', 'Type it again'), b), h('div.field', err),
    h('div.row.end', h('button.btn.ghost', { onclick: () => m.close() }, 'Cancel'), ok)]);
  ok.onclick = async () => {
    err.classList.add('hidden');
    const bad = (t) => { err.textContent = t; err.classList.remove('hidden'); };
    if (a.value.length < 8) return bad('The password needs at least 8 characters.');
    if (a.value !== b.value) return bad('The two passwords are not the same.');
    busy(ok, true);
    try { await changePassword(a.value); m.close(); toast('Password changed. Use it next time you sign in.', 'good'); }
    catch (e) { bad(friendly(e)); } finally { busy(ok, false); }
  };
  a.focus();
}

// Resolves with {user, staff} once someone with one of the allowed roles is signed in.
export async function requireStaff(app, shellApi, roles, title) {
  for (;;) {
    let user = currentUser();
    if (user) {
      try {
        const rows = await db.select('staff', `user_id=${eq(user.id)}&select=*`);
        const me = rows[0];
        if (me && roles.includes(me.role)) {
          shellApi.setRight(h('span', me.full_name || me.email,
            h('button.btn.light.small', { onclick: passwordDialog, title: 'Change your password' }, 'Password'),
            h('button.btn.light.small', { onclick: async () => { await signOut(); location.reload(); } }, 'Sign out')));
          return { user, staff: me };
        }
        await notAllowed(app, me);
        continue;
      } catch (e) {
        if (e.code === 'OFFLINE') return { user, staff: cachedStaff(user) , offline: true };
        await signOut();
      }
    }
    await form(app, title);
  }
}

function cachedStaff(user) {
  try { return JSON.parse(localStorage.getItem('csuet.staff.' + user.id)); } catch { return null; }
}
export function rememberStaff(staff) {
  try { localStorage.setItem('csuet.staff.' + staff.user_id, JSON.stringify(staff)); } catch { /* ignore */ }
}

function form(app, title) {
  return new Promise((resolve) => {
    const email = h('input', { type: 'email', id: 's-mail', autocomplete: 'username', required: true });
    const pass = h('input', { type: 'password', id: 's-pass', autocomplete: 'current-password', required: true });
    const err = h('div.notice.bad.hidden');
    const btn = h('button.btn.big', { type: 'submit' }, 'Sign in');
    app.replaceChildren(h('div.card', { style: { maxWidth: '420px', margin: '30px auto' } },
      h('h2', title),
      h('form', {
        onsubmit: async (ev) => {
          ev.preventDefault();
          err.classList.add('hidden');
          busy(btn, true, 'Signing in…');
          try { await signIn(email.value.trim(), pass.value); resolve(); }
          catch (e) { err.textContent = friendly(e); err.classList.remove('hidden'); }
          finally { busy(btn, false); }
        },
      },
      h('div.field', h('label', { for: 's-mail' }, 'Email'), email),
      h('div.field', h('label', { for: 's-pass' }, 'Password'), pass),
      h('div.field', err), h('div.field', btn)),
      h('p.small.muted', { style: { marginTop: '12px' } }, 'Logins are created by the event coordinator.')));
    email.focus();
  });
}

function notAllowed(app, me) {
  return new Promise((resolve) => {
    app.replaceChildren(h('div.card', { style: { maxWidth: '480px', margin: '30px auto' } },
      h('h2', 'This page is not for your account'),
      h('p', me ? `Your account is a ${me.role}. ` : 'Your login has no role in the app yet. ', 'Ask the event coordinator to give you access.'),
      h('div.row', h('button.btn', { onclick: async () => { await signOut(); resolve(); } }, 'Sign in as someone else'),
        h('a.btn.ghost', { href: './' }, 'Registration page'))));
  });
}
