// Avisos de vencimento: ativação do push neste aparelho, preferências e histórico.
import { sb, run, rpc } from './supabase.js';
import { CONFIG } from './config.js';
import { html, fmtDateTime } from './utils.js';
import { icon, load, empty, bindActions, toast, confirmDialog, fieldsHtml, wireForm } from './ui.js';
import { store, refresh } from './store.js';
import { isIOS, isStandalone } from './pwa.js';

const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const fromB64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const toB64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function deviceName() {
  const ua = navigator.userAgent;
  const os = isIOS() ? 'iPhone ou iPad' : /android/i.test(ua) ? 'Android' : /windows/i.test(ua) ? 'Windows' : /mac/i.test(ua) ? 'Mac' : 'Outro aparelho';
  const browser = /edg\//i.test(ua) ? 'Edge' : /firefox/i.test(ua) ? 'Firefox' : /chrome|crios/i.test(ua) ? 'Chrome' : /safari/i.test(ua) ? 'Safari' : 'navegador';
  return `${os}, ${browser}`;
}
// getRegistration (e não "ready") para nunca ficar esperando se o Service Worker falhou.
const subscription = async () => (supported() ? (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription() : null);
const save = (s) => rpc('save_push_subscription', { p_endpoint: s.endpoint, p_p256dh: toB64(s.getKey('p256dh')), p_auth: toB64(s.getKey('auth')), p_device: deviceName() });

async function enable() {
  if (!CONFIG.VAPID_PUBLIC_KEY) throw Object.assign(new Error('Falta a chave VAPID em js/config.js. Veja docs/INSTALACAO.md.'), { friendly: true });
  if (await Notification.requestPermission() !== 'granted') throw Object.assign(new Error('Permissão negada. Libere as notificações deste site nas configurações do navegador.'), { friendly: true });
  const registration = await navigator.serviceWorker.ready;
  const key = fromB64(CONFIG.VAPID_PUBLIC_KEY);
  let s = await registration.pushManager.getSubscription();
  // Chave VAPID trocada: a inscrição antiga deixou de servir.
  if (s && toB64(s.options.applicationServerKey || new ArrayBuffer(0)) !== toB64(key)) { await s.unsubscribe(); s = null; }
  try { s ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }); } catch (e) {
    console.error('push:', e);
    throw Object.assign(new Error('Este navegador recusou a inscrição para notificações. Tente no Chrome, Edge ou Safari.'), { friendly: true });
  }
  await save(s);
}
/** Ao entrar: renova o registro deste aparelho, caso o navegador tenha trocado o endereço. */
export async function syncSubscription() {
  try { const s = await subscription(); if (s && Notification.permission === 'granted') await save(s); } catch (e) { console.warn('push:', e); }
}
/** Ao sair: este aparelho deixa de receber avisos da conta. */
export async function removeThisDevice() {
  try { const s = await subscription(); if (s) { await run(sb.from('push_subscriptions').delete().eq('endpoint', s.endpoint)); await s.unsubscribe(); } } catch (e) { console.warn('push:', e); }
}
async function sendTest() {
  const { error } = await sb.functions.invoke('send-reminders', { body: { action: 'test' } });
  if (error) {
    let detail; try { detail = (await error.context.json()).error; } catch { /* função fora do ar */ }
    throw Object.assign(new Error(detail || 'Não foi possível enviar. Confira se a função send-reminders está publicada.'), { friendly: true });
  }
  toast('Teste enviado. A notificação deve chegar em instantes.');
}

const PREFS = [
  { name: 'notify_enabled', label: 'Receber avisos de vencimento', type: 'checkbox' },
  { name: 'd7', label: '7 dias antes', type: 'checkbox', half: true, show: (v) => v.notify_enabled }, { name: 'd3', label: '3 dias antes', type: 'checkbox', half: true, show: (v) => v.notify_enabled },
  { name: 'd1', label: '1 dia antes', type: 'checkbox', half: true, show: (v) => v.notify_enabled }, { name: 'd0', label: 'No dia do vencimento', type: 'checkbox', half: true, show: (v) => v.notify_enabled },
  { name: 'notify_time', label: 'Horário dos avisos', type: 'time', required: true, half: true, show: (v) => v.notify_enabled },
  { name: 'notify_overdue_time', label: 'Horário das atrasadas', type: 'time', required: true, half: true, show: (v) => v.notify_enabled && v.notify_overdue },
  { name: 'notify_overdue', label: 'Avisar todo dia enquanto estiver atrasada', type: 'checkbox', show: (v) => v.notify_enabled },
];
const ALERT = { d7: 'calendar', d3: 'calendar', d1: 'clock', d0: 'clock', overdue: 'alert', test: 'bell' };
const DELIVERY = { sent: 'enviada ao aparelho', pending: 'na fila de envio', sending: 'enviando', failed: 'falha no envio', no_device: 'sem aparelho ativado' };

function deviceCard(current, devices) {
  const others = devices.filter((d) => d.endpoint !== current?.endpoint), on = current && devices.some((d) => d.endpoint === current.endpoint);
  let body;
  if (isIOS() && !isStandalone()) body = html`<p>No iPhone e no iPad, os avisos só funcionam com o aplicativo instalado:</p><ol><li>Abra este endereço no Safari.</li><li>Toque em Compartilhar.</li><li>Escolha "Adicionar à Tela de Início".</li><li>Abra pelo novo ícone e volte a esta tela.</li></ol><p class="hint">É preciso ter o iOS 16.4 ou mais recente.</p>`;
  else if (!supported()) body = html`<p>Este navegador não aceita notificações. Use Chrome, Edge, Firefox ou Safari atualizado, com o endereço em HTTPS.</p>`;
  else if (Notification.permission === 'denied') body = html`<p>As notificações deste site estão bloqueadas. Libere nas configurações do navegador e recarregue a página.</p>`;
  else body = on ? html`<p class="ok-line">${icon('check')}Ativado neste aparelho, mesmo com o aplicativo fechado.</p><div class="actions"><button type="button" class="btn" data-action="test">Enviar teste</button><button type="button" class="btn" data-action="disable">Desativar aqui</button></div>`
    : html`<p>Receba os avisos mesmo com o aplicativo fechado.</p><div class="actions"><button type="button" class="btn btn-primary" data-action="enable">${icon('bell')}Ativar neste aparelho</button></div>`;
  return html`<section class="card"><h2>Este aparelho</h2>${body}${others.length > 0 && html`<h3>Outros aparelhos</h3><ul class="rows">${others.map((d) => html`<li class="row"><span class="row-icon">${icon('phone')}</span><span class="row-main"><strong>${d.device_name || 'Aparelho'}</strong><small>Ativado em ${fmtDateTime(d.created_at)}</small></span><button type="button" class="icon-btn" data-action="forget" data-id="${d.id}" aria-label="Remover aparelho" title="Remover">${icon('trash')}</button></li>`)}</ul>`}</section>`;
}

export function render(root) {
  const p = store.profile;
  const show = async () => {
    await load(root, () => Promise.all([
      run(sb.from('notifications').select('*').order('created_at', { ascending: false }).limit(100)),
      run(sb.from('push_subscriptions').select('*').order('created_at')), subscription()]),
    ([list, devices, current]) => html`<div class="cols"><section class="card"><div class="card-head"><h2>Histórico</h2>${list.some((n) => !n.read_at) && html`<button type="button" class="btn btn-small" data-action="readAll">Marcar todas como lidas</button>`}</div>
        ${list.length ? html`<ul class="rows">${list.map((n) => html`<li class="row ${n.read_at ? '' : 'unread'}"><span class="row-icon ${n.alert_type === 'overdue' ? 'danger' : ''}">${icon(ALERT[n.alert_type])}</span><a class="row-main" href="${n.url}" data-action="open" data-id="${n.id}" data-url="${n.url}"><strong>${n.title}</strong><small>${n.body}</small><small>${fmtDateTime(n.created_at)}, ${DELIVERY[n.push_status]}</small></a></li>`)}</ul>` : empty('bell', 'Nenhum aviso ainda', 'Quando uma conta estiver perto de vencer, o aviso aparece aqui e no seu aparelho.')}</section>
      <div class="stack">${deviceCard(current, devices)}<section class="card"><h2>Quando avisar</h2><form data-prefs>${fieldsHtml(PREFS, { ...p, notify_time: p.notify_time.slice(0, 5), notify_overdue_time: p.notify_overdue_time.slice(0, 5), ...Object.fromEntries([7, 3, 1, 0].map((d) => [`d${d}`, p.notify_days.includes(d)])) })}<div class="form-actions"><button type="submit" class="btn btn-primary">Salvar preferências</button></div></form><p class="hint">O envio acontece em até 15 minutos depois do horário escolhido. Para silenciar só uma conta, abra a conta e desligue os avisos dela.</p></section></div></div>`);
    const form = root.querySelector('[data-prefs]');
    if (form) wireForm(form, PREFS, { onSubmit: async (v) => {
      await run(sb.from('profiles').update({ notify_enabled: v.notify_enabled, ...(v.notify_enabled && { notify_days: [7, 3, 1, 0].filter((d) => v[`d${d}`]), notify_overdue: v.notify_overdue, notify_time: v.notify_time, ...(v.notify_overdue_time && { notify_overdue_time: v.notify_overdue_time }) }) }).eq('id', store.user.id));
      await refresh('profile'); toast('Preferências salvas.');
    } });
  };
  const read = (q) => run(q.is('read_at', null)).then(() => dispatchEvent(new Event('app:notifications')));
  bindActions(root, {
    enable: async () => { await enable(); toast('Avisos ativados neste aparelho.'); await show(); }, test: sendTest,
    disable: async () => { if (await confirmDialog({ title: 'Desativar neste aparelho?', text: 'Os avisos continuarão no histórico e nos outros aparelhos.', confirm: 'Desativar' })) { await removeThisDevice(); await show(); } },
    forget: async ({ id }) => { await run(sb.from('push_subscriptions').delete().eq('id', id)); toast('Aparelho removido.'); await show(); },
    readAll: async () => { await read(sb.from('notifications').update({ read_at: new Date().toISOString() }).eq('user_id', store.user.id)); await show(); },
    open: async ({ id, url }) => { await read(sb.from('notifications').update({ read_at: new Date().toISOString() }).eq('id', id)); if (url === location.hash) await show(); else location.hash = url; },
  });
  show();
}
