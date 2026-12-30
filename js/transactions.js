// Contas a pagar e receitas: listar, cadastrar, editar, duplicar, pagar, cancelar e excluir.
import { sb, run, rpc, runAll } from './supabase.js';
import { html, money, sum, today, fmtDate, fmtDateTime, newId, options, METHODS, debounce, plural, download, toCsv, dueText, daysBetween, FREQUENCIES } from './utils.js';
import { icon, load, empty, bindActions, formModal, openModal, confirmDialog, toast, badge, facts, methodName } from './ui.js';
import { period, periodBar, bindPeriod } from './period.js';
import { store, account, category, categoryOptions, accountOptions, changed } from './store.js';
import { pay, payById, undo, commitmentRow } from './payments.js';

const WORDS = {
  expense: { one: 'conta a pagar', new: 'Nova conta a pagar', edit: 'Editar conta', saved: 'Conta salva.', due: 'Vencimento', paid: 'Paga', pay: 'Pagar', undo: 'Desfazer pagamento', already: 'Já foi paga', from: 'Conta usada no pagamento' },
  income: { one: 'receita', new: 'Nova receita', edit: 'Editar receita', saved: 'Receita salva.', due: 'Previsão', paid: 'Recebida', pay: 'Receber', undo: 'Desfazer recebimento', already: 'Já foi recebida', from: 'Conta de destino' },
};
const statusOf = (t) => (t.status === 'pending' && t.due_date < today() ? 'overdue' : t.status);
const statusBadge = (t) => { const s = statusOf(t); return t.kind === 'income' ? badge(s === 'paid' ? 'received' : s, { pending: 'Prevista', overdue: 'Não recebida' }[s]) : badge(s); };
const value = (t) => t.paid_amount ?? t.amount;
const asCommitment = (t) => ({ ref_type: 'transaction', ref_id: t.id, kind: t.kind, title: t.description, remaining: t.amount, paid_amount: 0, due_date: t.due_date });

// ---------- Formulário ----------
export function edit(t, kind, { duplicate = false } = {}) {
  const w = WORDS[kind], isNew = !t || duplicate, locked = !isNew && t.status === 'paid';
  const id = isNew ? newId() : t.id;
  const fields = [
    { name: 'description', label: 'Descrição', required: true, maxlength: 140, placeholder: kind === 'income' ? 'Ex.: Salário' : 'Ex.: Conta de luz' },
    { name: 'amount', label: 'Valor', type: 'money', required: true, half: true, disabled: locked, help: locked ? `Para mudar o valor ou a conta, use "${w.undo}" antes.` : '' },
    { name: 'due_date', label: w.due, type: 'date', required: true, half: true },
    { name: 'category_id', label: 'Categoria', type: 'select', half: true, options: categoryOptions(kind, t?.category_id) },
    { name: 'payment_method', label: 'Forma de pagamento', type: 'select', half: true, options: options(METHODS, 'Não informar') },
    { name: 'account_id', label: w.from, type: 'select', disabled: locked, options: accountOptions(t?.account_id, 'Decidir na hora') },
    ...(isNew ? [
      { name: 'repeat', label: 'Repetir', type: 'select', options: options(FREQUENCIES, 'Não repetir') },
      { name: 'end_date', label: 'Repetir até', type: 'date', half: true, show: (v) => v.repeat },
      { name: 'max_occurrences', label: 'Quantidade de vezes', type: 'number', min: 1, max: 1000, step: 1, half: true, show: (v) => v.repeat, help: 'Em branco, repete sem fim.' },
      { name: 'paid', label: w.already, type: 'checkbox', show: (v) => !v.repeat },
      { name: 'paid_date', label: 'Data do pagamento', type: 'date', required: true, max: today(), show: (v) => !v.repeat && v.paid }] : []),
    { name: 'notes', label: 'Observações', type: 'textarea' },
    ...(kind === 'expense' ? [{ name: 'alerts_enabled', label: 'Avisar antes do vencimento', type: 'checkbox' }] : []),
  ];
  formModal({
    title: isNew ? w.new : w.edit, fields, submit: 'Salvar',
    values: { due_date: today(), alerts_enabled: true, ...t, paid_date: today(), paid: false, repeat: '' },
    validate: (v) => ({
      ...(v.paid && !v.account_id && { account_id: 'Escolha a conta para registrar o pagamento.' }),
      ...(v.repeat && v.end_date && v.end_date < v.due_date && { end_date: 'Precisa ser depois do primeiro vencimento.' }) }),
    onSubmit: async (v) => {
      const data = { kind, description: v.description, amount: locked ? t.amount : v.amount, due_date: v.due_date, category_id: v.category_id, payment_method: v.payment_method,
        account_id: locked ? t.account_id : v.account_id, notes: v.notes, alerts_enabled: v.alerts_enabled ?? false };
      if (v.repeat) await rpc('save_recurring', { p_id: id, p_data: { ...data, start_date: v.due_date, frequency: v.repeat, end_date: v.end_date, max_occurrences: v.max_occurrences } });
      else await rpc('save_transaction', { p_id: id, p_data: data, p_pay: v.paid ? { account_id: v.account_id, date: v.paid_date, method: v.payment_method } : null });
      toast(v.repeat ? 'Recorrência criada. Mude o mês para ver os próximos lançamentos.' : w.saved);
      await changed();
    },
  });
}

// ---------- Detalhes ----------
const FIELD_NAMES = { description: 'Descrição', amount: 'Valor', due_date: 'Vencimento', status: 'Situação', paid_date: 'Data do pagamento', paid_amount: 'Valor pago', category_id: 'Categoria', account_id: 'Conta', payment_method: 'Forma de pagamento', notes: 'Observações', alerts_enabled: 'Avisos' };
const show = (k, v) => (v == null || v === '' ? 'vazio' : k.includes('amount') ? money(v) : k.endsWith('date') ? fmtDate(v) : k === 'category_id' ? category(v)?.name || 'categoria excluída' : k === 'account_id' ? account(v)?.name || 'conta excluída'
  : k === 'payment_method' ? methodName(v) : k === 'status' ? { paid: 'Paga', pending: 'Pendente', cancelled: 'Cancelada' }[v] : typeof v === 'boolean' ? (v ? 'ligados' : 'desligados') : v);
function logEntry(l) {
  const changes = l.action === 'UPDATE' ? Object.keys(FIELD_NAMES).filter((k) => JSON.stringify(l.old_data[k]) !== JSON.stringify(l.new_data[k])) : [];
  return html`<li><time>${fmtDateTime(l.created_at)}</time>${l.action === 'INSERT' ? 'Lançamento criado' : changes.length ? changes.map((k) => html`<span>${FIELD_NAMES[k]}: ${show(k, l.old_data[k])} para <b>${show(k, l.new_data[k])}</b></span>`) : 'Atualização interna'}</li>`;
}
export async function details(id) {
  const [t, log] = await Promise.all([
    run(sb.from('transactions').select('*').eq('id', id).maybeSingle()),
    run(sb.from('audit_log').select('*').eq('record_id', id).order('created_at', { ascending: false }).limit(50))]);
  if (!t) return toast('Este lançamento não existe mais.', 'error');
  const w = WORDS[t.kind], s = statusOf(t), btn = (action, ic, label, cls = '') => html`<button type="button" class="btn ${cls}" data-action="${action}">${icon(ic)}${label}</button>`;
  const d = openModal({ title: t.description, body: html`
    <div class="detail-top"><strong class="big">${money(value(t))}</strong>${statusBadge(t)}</div>
    ${facts([[w.due, `${fmtDate(t.due_date)}${t.status === 'pending' && t.kind === 'expense' ? ` (${dueText(daysBetween(today(), t.due_date))})` : ''}`], ['Pagamento', fmtDate(t.paid_date)], ['Valor original', t.paid_amount != null && t.paid_amount !== t.amount ? money(t.amount) : ''],
      ['Categoria', category(t.category_id)?.name], ['Conta', account(t.account_id)?.name], ['Forma', t.payment_method && methodName(t.payment_method)], ['Recorrência', t.recurring_id && html`<a href="#/recorrencias">Lançamento automático</a>`],
      ['Avisos', t.kind === 'expense' && (t.alerts_enabled ? 'Ligados' : 'Desligados')], ['Observações', t.notes]])}
    <div class="actions">${t.status === 'pending' && btn('pay', 'check', w.pay, 'btn-primary')}${t.status === 'paid' && btn('undo', 'undo', w.undo)}${btn('edit', 'edit', 'Editar')}${btn('copy', 'copy', 'Duplicar')}
      ${t.status === 'pending' && t.kind === 'expense' && btn('alerts', 'bell', t.alerts_enabled ? 'Desligar avisos' : 'Ligar avisos')}
      ${t.status === 'pending' && btn('cancel', 'ban', 'Cancelar lançamento')}${t.status === 'cancelled' && btn('reopen', 'undo', 'Reabrir')}${btn('remove', 'trash', 'Excluir', 'btn-danger-text')}</div>
    <details class="log"><summary>Histórico de alterações (${log.length})</summary><ul>${log.map(logEntry)}</ul></details>` });
  const act = async (name, args, message) => { await rpc(name, args); toast(message); d.close(); await changed(); };
  bindActions(d, {
    pay: async () => { d.close(); await pay(asCommitment(t)); }, undo: async () => { d.close(); await undo('transaction', id, t.kind === 'income'); },
    edit: () => { d.close(); edit(t, t.kind); }, copy: () => { d.close(); edit(t, t.kind, { duplicate: true }); },
    alerts: () => act('set_alerts', { p_type: 'transaction', p_id: id, p_enabled: !t.alerts_enabled }, t.alerts_enabled ? 'Avisos desligados.' : 'Avisos ligados.'),
    cancel: () => act('set_transaction_cancelled', { p_id: id, p_cancelled: true }, 'Lançamento cancelado.'), reopen: () => act('set_transaction_cancelled', { p_id: id, p_cancelled: false }, 'Lançamento reaberto.'),
    remove: async () => { if (await confirmDialog({ title: 'Excluir lançamento?', text: t.status === 'paid' ? 'Ele já foi pago: o valor voltará ao saldo da conta. Esta exclusão não pode ser desfeita.' : 'Esta exclusão não pode ser desfeita.', confirm: 'Excluir', danger: true })) await act('delete_transaction', { p_id: id }, 'Lançamento excluído.'); },
  });
}

// ---------- Lista ----------
const FILTERS = [['', 'Todas'], ['pending', 'Pendentes'], ['overdue', 'Atrasadas'], ['paid', 'Pagas'], ['cancelled', 'Canceladas']];
const INCOME_FILTERS = [['', 'Todas'], ['pending', 'Previstas'], ['overdue', 'Não recebidas'], ['paid', 'Recebidas'], ['cancelled', 'Canceladas']];

export function render(root, kind, query) {
  const w = WORDS[kind], filter = { status: query.get('situacao') || '', text: '', category: '' };
  if (query.get('de') && query.get('ate')) { const p = period(); if (p.from !== query.get('de') || p.to !== query.get('ate')) Object.assign(p, { mode: 'custom', from: query.get('de'), to: query.get('ate') }); }
  let rows = [], others = []; // others: faturas e parcelas, que também são contas a pagar
  root.innerHTML = html`
    <section class="toolbar"><div class="page-tools">${periodBar()}<div class="actions"><button type="button" class="btn" data-action="csv">${icon('download')}CSV</button><button type="button" class="btn btn-primary" data-action="new">${icon('plus')}${w.new}</button></div></div>
    <div class="filters"><div class="chips" role="group" aria-label="Situação">${(kind === 'income' ? INCOME_FILTERS : FILTERS).map(([v, l]) => html`<button type="button" data-action="status" data-value="${v}" aria-pressed="${v === filter.status}">${l}</button>`)}</div>
      <label class="search">${icon('search')}<input type="search" data-search placeholder="Pesquisar" aria-label="Pesquisar"></label>
      <select data-category aria-label="Categoria">${[['', 'Categorias'], ...categoryOptions(kind).slice(1)].map(([v, l]) => html`<option value="${v}">${l}</option>`)}</select></div></section>
    <div data-list></div>`;
  const list = root.querySelector('[data-list]');
  // Atrasadas aparecem de qualquer mês: uma conta esquecida não some ao virar o mês.
  const query2 = () => {
    let q = sb.from('transactions').select('*').eq('kind', kind);
    if (filter.status === 'overdue') q = q.eq('status', 'pending').lt('due_date', today());
    else { q = q.gte('due_date', period().from).lte('due_date', period().to); if (filter.status) q = q.eq('status', filter.status); }
    return q.order('due_date').order('id');
  };
  const queryOthers = () => {
    let q = sb.from('v_commitments').select('*').in('ref_type', ['invoice', 'loan']);
    if (filter.status === 'overdue') q = q.eq('status', 'overdue');
    else { q = q.gte('due_date', period().from).lte('due_date', period().to); if (filter.status === 'paid') q = q.eq('status', 'paid'); if (filter.status === 'pending') q = q.neq('status', 'paid'); }
    return q.order('due_date').order('ref_id');
  };
  const visibleOthers = () => others.filter((c) => (!filter.category || c.category_id === filter.category) && (!filter.text || c.title.toLocaleLowerCase('pt-BR').includes(filter.text)));
  const visible = () => rows.filter((t) => (!filter.category || t.category_id === filter.category)
    && (!filter.text || `${t.description} ${t.notes || ''} ${category(t.category_id)?.name || ''}`.toLocaleLowerCase('pt-BR').includes(filter.text)));
  const draw = () => {
    const v = visible(), o = visibleOthers(), active = v.filter((t) => t.status !== 'cancelled');
    if (!v.length && !o.length) return empty(kind === 'income' ? 'income' : 'receipt', rows.length + others.length ? 'Nada encontrado' : 'Nenhum lançamento aqui', rows.length + others.length ? 'Mude a pesquisa ou os filtros.' : `Adicione uma ${w.one} ou escolha outro período.`, html`<button type="button" class="btn" data-action="new">${w.new}</button>`);
    const paid = sum(active.filter((t) => t.status === 'paid'), value) + sum(o, (c) => c.paid_amount);
    const open = sum(active.filter((t) => t.status === 'pending'), value) + sum(o, (c) => c.remaining);
    const row = (t) => html`<li class="row ${t.status === 'cancelled' ? 'muted' : ''}"><span class="row-icon">${icon(category(t.category_id)?.icon || 'tag')}</span>
        <button type="button" class="row-main" data-action="open" data-id="${t.id}"><strong>${t.description}${t.recurring_id && html` <span class="inline-icon" title="Recorrente">${icon('repeat')}</span>`}</strong><small>${fmtDate(t.due_date)}${category(t.category_id) && `, ${category(t.category_id).name}`}</small></button>
        <span class="row-end"><b class="amount ${kind === 'income' ? 'in' : ''}">${money(value(t))}</b>${statusBadge(t)}</span>
        ${t.status === 'pending' && html`<button type="button" class="btn btn-small" data-action="pay" data-id="${t.id}">${w.pay}</button>`}</li>`;
    const all = [...v.map((t) => [t.due_date, row(t)]), ...o.map((c) => [c.due_date, commitmentRow(c)])].sort((a, b) => a[0].localeCompare(b[0]));
    return html`<section class="card"><div class="card-head"><h2>${plural(all.length, 'lançamento', 'lançamentos')}</h2><p><b>${money(paid + open)}</b>, sendo ${money(paid)} ${kind === 'income' ? 'recebidos' : 'pagos'} e ${money(open)} ${kind === 'income' ? 'a receber' : 'a pagar'}</p></div>
      <ul class="rows">${all.map((x) => x[1])}</ul></section>`;
  };
  const refreshList = () => load(list, async () => { [rows, others] = await Promise.all([runAll(query2), kind === 'expense' && filter.status !== 'cancelled' ? runAll(queryOthers) : []]); }, draw);
  const redrawBar = () => { root.querySelector('.period').outerHTML = periodBar(); refreshList(); };

  bindPeriod(root, redrawBar);
  bindActions(root, {
    new: () => edit(null, kind), open: ({ id }) => details(id), pay: ({ id, type }) => (type ? payById(type, id) : pay(asCommitment(rows.find((t) => t.id === id)))),
    status: ({ value: v }) => { filter.status = v; root.querySelectorAll('[data-action=status]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.value === v)); return refreshList(); },
    csv: () => {
      const v = visible();
      const o = visibleOthers();
      if (!v.length && !o.length) return toast('Não há lançamentos para exportar.', 'error');
      download(`${kind === 'income' ? 'receitas' : 'contas-a-pagar'}-${period().from}.csv`, toCsv([w.due, 'Descrição', 'Categoria', 'Valor', 'Situação', 'Pagamento', 'Valor pago', 'Forma', 'Conta', 'Observações'],
        v.map((t) => [fmtDate(t.due_date), t.description, category(t.category_id)?.name, +t.amount, { paid: w.paid, pending: 'Pendente', overdue: 'Atrasada', cancelled: 'Cancelada' }[statusOf(t)], fmtDate(t.paid_date), t.paid_amount == null ? '' : +t.paid_amount, t.payment_method && methodName(t.payment_method), account(t.account_id)?.name, t.notes])
          .concat(o.map((c) => [fmtDate(c.due_date), c.title, category(c.category_id)?.name, +c.amount, { paid: 'Paga', pending: 'Pendente', overdue: 'Atrasada' }[c.status], fmtDate(c.paid_date), +c.paid_amount || '', '', '', '']))), 'text/csv;charset=utf-8');
    },
  });
  root.querySelector('[data-search]').addEventListener('input', debounce((e) => { filter.text = e.target.value.trim().toLocaleLowerCase('pt-BR'); list.innerHTML = draw(); }));
  root.querySelector('[data-category]').addEventListener('change', (e) => { filter.category = e.target.value; list.innerHTML = draw(); });
  refreshList();
  if (query.get('id')) { const id = query.get('id'); history.replaceState(null, '', `#/${kind === 'income' ? 'receitas' : 'contas'}`); details(id).catch((e) => toast(e.message, 'error')); }
}
