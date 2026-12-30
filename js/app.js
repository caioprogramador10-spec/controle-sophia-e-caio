// Ponto de entrada: sessão, rotas, menu, tema e avisos gerais.
import { sb, configured, run } from './supabase.js';
import { html } from './utils.js';
import { icon, toast, closeAllModals, openModal, bindActions, guard, applyTheme } from './ui.js';
import { store, refresh, clearStore } from './store.js';
import { registerServiceWorker } from './pwa.js';
import * as auth from './auth.js';
import * as dashboard from './dashboard.js';
import * as transactions from './transactions.js';
import * as recurring from './recurring.js';
import * as accounts from './accounts.js';
import * as cards from './cards.js';
import * as loans from './loans.js';
import * as notifications from './notifications.js';
import * as calendar from './calendar.js';
import * as reports from './reports.js';
import * as settings from './settings.js';

// rota: [título, ícone, função que desenha a tela]
const ROUTES = {
  painel: ['Painel', 'gauge', dashboard.render],
  contas: ['Contas a pagar', 'receipt', (r, p, q) => transactions.render(r, 'expense', q)],
  receitas: ['Receitas', 'income', (r, p, q) => transactions.render(r, 'income', q)],
  recorrencias: ['Recorrências', 'repeat', recurring.render],
  saldos: ['Contas e dinheiro', 'bank', accounts.render],
  cartoes: ['Cartões', 'card', cards.render],
  financiamentos: ['Financiamentos', 'contract', loans.render],
  calendario: ['Calendário', 'calendar', calendar.render],
  relatorios: ['Relatórios', 'chart', reports.render],
  notificacoes: ['Notificações', 'bell', notifications.render],
  perfil: ['Perfil e ajustes', 'gear', settings.render],
};
const TABS = ['painel', 'contas', null, 'cartoes', 'menu']; // null = botão de adicionar

const $ = (id) => document.getElementById(id);
const link = (key, current) => html`<a href="#/${key}" ${key === current ? 'aria-current=page' : ''}>${icon(ROUTES[key][1])}<span>${ROUTES[key][0]}</span></a>`;

function drawNav(current) {
  $('nav').innerHTML = html`${Object.keys(ROUTES).map((k) => link(k, current))}`;
  $('tabbar').innerHTML = html`${TABS.map((k) => (k === null
    ? html`<button type="button" class="tab-add" data-action="add" aria-label="Adicionar">${icon('plus')}</button>`
    : k === 'menu' ? html`<button type="button" data-action="menu" class="${TABS.includes(current) ? '' : 'current'}">${icon('menu')}<span>Mais</span></button>`
      : html`<a href="#/${k}" ${k === current ? 'aria-current=page' : ''}>${icon(ROUTES[k][1])}<span>${k === 'contas' ? 'Contas' : ROUTES[k][0]}</span></a>`))}`;
}
// No celular o topo é escuro nos dois temas, como a barra de baixo; no computador acompanha o tema.
const phone = matchMedia('(max-width: 900px)');
const paintTopbar = () => $('topbar').classList.toggle('noir', phone.matches);
phone.addEventListener('change', paintTopbar); paintTopbar();

async function drawTopbar() {
  const dark = document.documentElement.dataset.theme === 'dark';
  let unread = 0;
  try { unread = (await run(sb.from('notifications').select('id').is('read_at', null).limit(100))).length; } catch { /* o sino fica sem número */ }
  $('topbar-actions').innerHTML = html`
    <button type="button" class="btn btn-primary only-desktop" data-action="add">${icon('plus')}Adicionar</button>
    <button type="button" class="icon-btn" data-action="theme" aria-label="${dark ? 'Usar tema claro' : 'Usar tema escuro'}" title="${dark ? 'Tema claro' : 'Tema escuro'}">${icon(dark ? 'sun' : 'moon')}</button>
    <a class="icon-btn bell" href="#/notificacoes" aria-label="${unread ? `Notificações: ${unread} não lidas` : 'Notificações'}">${icon('bell')}${unread > 0 && html`<b>${unread > 99 ? '99+' : unread}</b>`}</a>`;
}

// ---------- Rotas ----------
let currentRoute = null;
function navigate() {
  if (!store.user) return;
  const [path, search] = location.hash.replace(/^#\/?/, '').split('?');
  const [key, param] = path.split('/');
  if (!ROUTES[key]) { location.replace('#/painel'); return; }
  closeAllModals();
  const [title, , render] = ROUTES[key];
  const page = document.createElement('div');
  page.className = `page page-${key}`;
  $('page-title').textContent = title;
  document.title = `${title} | Sophia e Caio`;
  drawNav(key);
  // Segura a altura enquanto a tela recarrega, para a rolagem não pular.
  const same = currentRoute === path;
  $('conteudo').style.minHeight = same ? `${$('conteudo').offsetHeight}px` : '';
  if (same) setTimeout(() => { $('conteudo').style.minHeight = ''; }, 1500);
  $('conteudo').replaceChildren(page);
  if (!same) scrollTo(0, 0);
  currentRoute = path;
  render(page, param ? decodeURIComponent(param) : null, new URLSearchParams(search));
}
const actions = {
  theme: async () => {
    const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    applyTheme(theme);
    store.profile.theme = theme;
    drawTopbar();
    await run(sb.from('profiles').update({ theme }).eq('id', store.user.id));
  },
  add: () => {
    const d = openModal({ title: 'O que você quer adicionar?', className: 'modal-small', body: html`<div class="choices">
      <button type="button" data-add="expense">${icon('receipt')}Conta a pagar</button><button type="button" data-add="income">${icon('income')}Receita</button>
      <button type="button" data-add="purchase">${icon('card')}Compra no cartão</button><button type="button" data-add="transfer">${icon('swap')}Transferência</button></div>` });
    d.addEventListener('click', (e) => {
      const kind = e.target.closest('[data-add]')?.dataset.add;
      if (!kind) return;
      d.close();
      guard(null, async () => ({ expense: () => transactions.edit(null, 'expense'), income: () => transactions.edit(null, 'income'), purchase: () => cards.editPurchase(), transfer: () => accounts.transfer() })[kind]());
    });
  },
  menu: () => {
    const d = openModal({ title: 'Menu', className: 'modal-small', body: html`<nav class="menu-list">${Object.keys(ROUTES).filter((k) => !TABS.includes(k)).map((k) => link(k))}</nav>` });
    d.addEventListener('click', (e) => { if (e.target.closest('a')) d.close(); });
  },
};

// ---------- Sessão ----------
async function enter(session) {
  if (store.user?.id === session.user.id) return;
  store.user = session.user;
  try {
    if (!navigator.onLine) throw new Error('Sem conexão. O aplicativo abre assim que a internet voltar.');
    await refresh();
  } catch (e) {
    store.user = null;
    if (e.code === 'PGRST116') { await auth.signOut(); return leave(); } // usuário não existe mais
    $('boot').hidden = false;
    $('boot').innerHTML = html`<p>${e.message}</p><button class="btn" type="button">Tentar de novo</button>`;
    $('boot').querySelector('button').onclick = () => location.reload();
    addEventListener('online', () => location.reload(), { once: true });
    return;
  }
  applyTheme(store.profile.theme);
  $('auth-view').hidden = true; $('auth-view').innerHTML = '';
  $('boot').hidden = true;
  $('app-view').hidden = false;
  drawTopbar();
  navigate();
  notifications.syncSubscription();
}
function leave() {
  clearStore();
  closeAllModals();
  $('conteudo').innerHTML = '';
  $('boot').hidden = true;
  auth.show('login');
}

async function start() {
  registerServiceWorker((m) => {
    if (m.type === 'navigate' && m.route.startsWith('#/')) location.hash = m.route;
    if (m.type === 'push' && store.user) drawTopbar();
  });
  const offline = () => { $('offline').hidden = navigator.onLine; };
  addEventListener('online', offline); addEventListener('offline', offline); offline();
  if (!configured) { $('boot').hidden = true; return auth.showSetup(); }

  // Erros de links de e-mail (expirado, já usado) chegam pelo endereço.
  const hash = new URLSearchParams(location.hash.replace(/^#\/?/, ''));
  const linkError = hash.get('error_code') || hash.get('error');
  let recovering = hash.get('type') === 'recovery';
  if (linkError) history.replaceState(null, '', location.pathname);

  bindActions($('tabbar'), actions);
  bindActions($('topbar-actions'), actions);
  document.querySelector('[data-skip]').addEventListener('click', (e) => { e.preventDefault(); $('conteudo').focus(); });
  addEventListener('hashchange', navigate);
  addEventListener('app:changed', () => { navigate(); drawTopbar(); });
  addEventListener('app:notifications', drawTopbar);
  addEventListener('app:password-updated', async () => { recovering = false; const { data } = await sb.auth.getSession(); if (data.session) enter(data.session); });

  const { data: { session } } = await sb.auth.getSession();
  sb.auth.onAuthStateChange((event, s) => {
    // setTimeout: chamar o Supabase dentro deste retorno trava a biblioteca.
    setTimeout(() => {
      if (event === 'PASSWORD_RECOVERY') { recovering = true; $('boot').hidden = true; auth.show('recovery'); }
      else if (event === 'SIGNED_OUT') leave();
      else if (event === 'USER_UPDATED' && s && store.user) store.user = s.user;
      else if (s && !recovering) enter(s);
    });
  });
  if (recovering && session) { $('boot').hidden = true; auth.show('recovery'); }
  else if (session) await enter(session);
  else leave();
  if (linkError) toast('O link expirou ou já foi usado. Peça um novo.', 'error');
}
start();
