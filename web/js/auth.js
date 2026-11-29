import { sb, h, put, toast, errMsg, loginEmail, settings } from './common.js';

// Sign-in / sign-up screen. Calls onDone() after a successful sign-in.
export function authScreen(root, onDone, { adminHint = false } = {}) {
  let mode = 'login';
  const render = () => {
    const idf = h('input', { name: 'idf', type: 'text', autocomplete: 'username', required: true, placeholder: 'e.g. 012-345 6789 or name@email.com' });
    const pw = h('input', { name: 'pw', type: 'password', autocomplete: mode === 'login' ? 'current-password' : 'new-password', required: true, minlength: 6 });
    const name = h('input', { name: 'name', type: 'text', autocomplete: 'name', required: true, placeholder: 'As in IC' });
    const btn = h('button', { class: 'btn primary block', type: 'submit' }, mode === 'login' ? 'Sign in' : 'Create account');

    const form = h('form', {
      class: 'stack',
      onsubmit: async (e) => {
        e.preventDefault();
        btn.disabled = true;
        try {
          const { email, phone } = loginEmail(idf.value);
          if (mode === 'login') {
            const { error } = await sb.auth.signInWithPassword({ email, password: pw.value });
            if (error) throw error;
            onDone();
          } else {
            const { data, error } = await sb.auth.signUp({
              email, password: pw.value,
              options: { data: { full_name: name.value.trim(), phone, login: phone ? 'phone' : 'email' } },
            });
            if (error) throw error;
            if (!data.session) {
              toast('Account created. Ask your admin to turn off "Confirm email" in Supabase, then sign in.', 'err');
              mode = 'login'; render(); return;
            }
            onDone();
          }
        } catch (err) {
          toast(errMsg(err), 'err');
        } finally { btn.disabled = false; }
      },
    },
      mode === 'signup' ? h('label', {}, 'Full name', name) : null,
      h('label', {}, 'Phone number or email', idf),
      h('label', {}, 'Password', pw),
      btn);

    put(root, h('div', { class: 'auth-card' },
      h('div', { class: 'brand-mark' }, h('img', { src: '/icons/icon.svg', alt: '' })),
      h('h1', { 'data-company': '' }, settings.company_name),
      h('p', { class: 'muted' }, adminHint ? 'Admin dashboard' : (mode === 'login' ? 'Sign in to clock in and out.' : 'New staff: create your account. Your admin will approve it.')),
      form,
      h('p', { class: 'center small' },
        mode === 'login'
          ? h('a', { href: '#', onclick: (e) => { e.preventDefault(); mode = 'signup'; render(); } }, 'New staff? Create an account')
          : h('a', { href: '#', onclick: (e) => { e.preventDefault(); mode = 'login'; render(); } }, 'Already have an account? Sign in')),
      mode === 'login' ? h('p', { class: 'center small muted' }, 'Forgot your password? Ask your admin to reset it.') : null,
    ));
  };
  render();
}

export async function signOut() {
  await sb.auth.signOut();
  location.reload();
}
