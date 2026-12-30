// Entrada, cadastro, confirmação de e-mail e recuperação de senha.
import { sb, errorMessage } from './supabase.js';
import { html } from './utils.js';
import { fieldsHtml, wireForm, toast } from './ui.js';

const view = () => document.getElementById('auth-view');
const redirectTo = () => location.origin + location.pathname;
async function call(promise) {
  const { data, error } = await promise;
  if (error) throw Object.assign(new Error(errorMessage(error)), { friendly: true, code: error.code });
  return data;
}
const EMAIL = { name: 'email', label: 'E-mail', type: 'email', required: true, autocomplete: 'email' };
const newPassword = [
  { name: 'password', label: 'Nova senha', type: 'password', required: true, minlength: 8, autocomplete: 'new-password', help: 'Pelo menos 8 caracteres.' },
  { name: 'repeat', label: 'Repita a senha', type: 'password', required: true, autocomplete: 'new-password' },
];
const samePassword = (v) => (v.password !== v.repeat ? { repeat: 'As senhas não são iguais.' } : {});

const SCREENS = {
  login: {
    title: 'Entrar', submit: 'Entrar', fields: [EMAIL, { name: 'password', label: 'Senha', type: 'password', required: true, autocomplete: 'current-password' }],
    links: [['forgot', 'Esqueci minha senha'], ['signup', 'Criar conta']],
    async send(v) {
      try { await call(sb.auth.signInWithPassword(v)); } catch (e) {
        if (e.code === 'email_not_confirmed') { show('confirm', v.email); }
        throw e;
      }
    },
  },
  signup: {
    title: 'Criar conta', submit: 'Criar conta',
    fields: [{ name: 'full_name', label: 'Seu nome', required: true, maxlength: 120, autocomplete: 'name' }, EMAIL, { ...newPassword[0], label: 'Senha' }, newPassword[1]],
    validate: samePassword, links: [['login', 'Já tenho conta']],
    async send(v) {
      const data = await call(sb.auth.signUp({ email: v.email, password: v.password, options: { data: { full_name: v.full_name }, emailRedirectTo: redirectTo() } }));
      if (!data.session) show('confirm', v.email);
    },
  },
  forgot: {
    title: 'Recuperar senha', intro: 'Enviaremos um link para você criar uma nova senha.', submit: 'Enviar link', fields: [EMAIL], links: [['login', 'Voltar para a entrada']],
    async send(v) {
      await call(sb.auth.resetPasswordForEmail(v.email, { redirectTo: redirectTo() }));
      show('sent', v.email);
    },
  },
  recovery: {
    title: 'Criar nova senha', submit: 'Salvar nova senha', fields: newPassword, validate: samePassword, links: [],
    async send(v) {
      await call(sb.auth.updateUser({ password: v.password }));
      toast('Senha alterada.');
      dispatchEvent(new Event('app:password-updated'));
    },
  },
};

const frame = (title, body) => html`<div class="auth-photo"><img src="assets/images/casal.webp" alt="Foto de Sophia e Caio" width="1066" height="1280"></div>
  <section class="auth-panel"><div class="auth-box"><div class="auth-brand"><img src="assets/images/monograma.webp" alt="Logo com as iniciais S e C" width="95" height="156"><div><p>Controle Sophia e Caio</p><small>Controle financeiro</small></div></div><div class="auth-card"><h1>${title}</h1>${body}</div></div></section>`;

export function show(name, email = '') {
  const root = view();
  root.hidden = false;
  document.getElementById('app-view').hidden = true;
  document.title = 'Controle Sophia e Caio';
  if (name === 'confirm' || name === 'sent') {
    const confirm = name === 'confirm';
    root.innerHTML = frame(confirm ? 'Confirme seu e-mail' : 'Verifique seu e-mail', html`
      <p>${confirm ? 'Enviamos um link de confirmação para' : 'Se houver uma conta com este endereço, o link de recuperação chegará em'} <strong>${email}</strong>. Confira também o spam.</p>
      <div class="auth-links">${confirm && html`<button type="button" class="btn" data-resend>Reenviar e-mail</button>`}<button type="button" class="link" data-go="login">Voltar para a entrada</button></div>`);
    root.querySelector('[data-resend]')?.addEventListener('click', async (e) => {
      e.target.disabled = true;
      try { await call(sb.auth.resend({ type: 'signup', email, options: { emailRedirectTo: redirectTo() } })); toast('E-mail reenviado.'); } catch (err) { toast(err.message, 'error'); }
      setTimeout(() => { e.target.disabled = false; }, 30000);
    });
  } else {
    const s = SCREENS[name];
    root.innerHTML = frame(s.title, html`${s.intro && html`<p>${s.intro}</p>`}<form>${fieldsHtml(s.fields, { email })}<button type="submit" class="btn btn-primary btn-block">${s.submit}</button></form>
      <div class="auth-links">${s.links.map(([to, label]) => html`<button type="button" class="link" data-go="${to}">${label}</button>`)}</div>`);
    wireForm(root.querySelector('form'), s.fields, { validate: s.validate, onSubmit: s.send });
  }
  root.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => show(b.dataset.go, root.querySelector('[name=email]')?.value || '')));
}

export function showSetup() {
  view().hidden = false;
  view().innerHTML = frame('Falta conectar o Supabase', html`<p>Preencha <code>js/config.js</code> com o endereço e a chave pública do seu projeto. O passo a passo está em <code>docs/INSTALACAO.md</code>.</p>`);
}
export const updatePassword = (password) => call(sb.auth.updateUser({ password }));
export const updateEmail = (email) => call(sb.auth.updateUser({ email }, { emailRedirectTo: redirectTo() }));
export const signOut = () => sb.auth.signOut({ scope: 'local' });
export { newPassword, samePassword };
