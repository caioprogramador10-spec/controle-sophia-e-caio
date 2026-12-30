// Modelos de contas que se repetem. O banco gera os lançamentos; aqui só se administra o modelo.
import { sb, run, runAll, rpc } from './supabase.js';
import { html, money, today, fmtDate, options, METHODS, FREQUENCIES, newId, plural } from './utils.js';
import { icon, load, empty, bindActions, formModal, openModal, confirmDialog, toast } from './ui.js';
import { account, category, categoryOptions, accountOptions, changed } from './store.js';

function edit(r, kind = r?.kind || 'expense') {
  const id = r?.id || newId();
  formModal({
    title: r ? 'Editar recorrência' : kind === 'income' ? 'Nova receita recorrente' : 'Nova conta recorrente',
    intro: r ? 'As mudanças valem para os lançamentos pendentes de hoje em diante. O que já foi pago não muda.' : 'Os próximos 12 meses são criados agora. Os seguintes entram sozinhos.',
    fields: [
      { name: 'description', label: 'Descrição', required: true, maxlength: 140 },
      { name: 'amount', label: 'Valor', type: 'money', required: true, half: true },
      { name: 'frequency', label: 'Repetição', type: 'select', required: true, half: true, options: options(FREQUENCIES) },
      { name: 'start_date', label: 'Data inicial', type: 'date', required: true, half: true },
      { name: 'end_date', label: 'Data final', type: 'date', half: true },
      { name: 'max_occurrences', label: 'Quantidade de repetições', type: 'number', min: 1, max: 1000, step: 1, help: 'Em branco, repete sem fim ou até a data final.' },
      { name: 'category_id', label: 'Categoria', type: 'select', half: true, options: categoryOptions(kind, r?.category_id) },
      { name: 'payment_method', label: 'Forma de pagamento', type: 'select', half: true, options: options(METHODS, 'Não informar') },
      { name: 'account_id', label: 'Conta', type: 'select', options: accountOptions(r?.account_id, 'Decidir na hora') },
      { name: 'notes', label: 'Observações', type: 'textarea' },
      ...(kind === 'expense' ? [{ name: 'alerts_enabled', label: 'Avisar antes do vencimento', type: 'checkbox' }] : []),
    ],
    values: { start_date: today(), frequency: 'monthly', alerts_enabled: true, ...r },
    validate: (v) => (v.end_date && v.end_date < v.start_date ? { end_date: 'Precisa ser depois da data inicial.' } : {}),
    onSubmit: async (v) => { await rpc('save_recurring', { p_id: id, p_data: { ...v, kind, alerts_enabled: v.alerts_enabled ?? false } }); toast('Recorrência salva.'); await changed(); },
  });
}
function remove(r) {
  const d = openModal({ title: 'Excluir recorrência?', className: 'modal-small', body: html`<p>"${r.description}" deixará de se repetir. O que já foi pago continua no histórico.</p><div class="actions">
    <button type="button" class="btn btn-danger" data-action="all">Excluir também os pendentes de hoje em diante</button><button type="button" class="btn" data-action="keep">Manter os lançamentos já criados</button></div>` });
  const go = async (p_delete_pending) => { await rpc('delete_recurring', { p_id: r.id, p_delete_pending }); d.close(); toast('Recorrência excluída.'); await changed(); };
  bindActions(d, { all: () => go(true), keep: () => go(false) });
}

export function render(root) {
  let list = [];
  const draw = ([rows, next]) => {
    list = rows;
    const nextOf = (id) => next.find((t) => t.recurring_id === id);
    return html`<div class="page-tools"><p class="hint">Contas e receitas que se repetem. Os próximos 12 meses ficam sempre criados.</p>
      <div class="actions"><button type="button" class="btn" data-action="new" data-kind="income">${icon('plus')}Receita</button><button type="button" class="btn btn-primary" data-action="new" data-kind="expense">${icon('plus')}Conta</button></div></div>
      ${rows.length ? html`<section class="card"><h2>${plural(rows.length, 'recorrência', 'recorrências')}</h2><ul class="rows">${rows.map((r) => html`<li class="row ${r.is_active ? '' : 'muted'}"><span class="row-icon">${icon(category(r.category_id)?.icon || 'repeat')}</span>
        <button type="button" class="row-main" data-action="edit" data-id="${r.id}"><strong>${r.description}</strong><small>${FREQUENCIES[r.frequency]}, desde ${fmtDate(r.start_date)}${r.end_date && ` até ${fmtDate(r.end_date)}`}${r.max_occurrences && `, ${r.max_occurrences} vezes`}${account(r.account_id) && `, ${account(r.account_id).name}`}</small></button>
        <span class="row-end"><b class="amount ${r.kind === 'income' ? 'in' : ''}">${money(r.amount)}</b><small>${!r.is_active ? 'Pausada' : nextOf(r.id) ? `Próxima: ${fmtDate(nextOf(r.id).due_date)}` : 'Sem próximos'}</small></span>
        <span class="row-buttons"><button type="button" class="icon-btn" data-action="toggle" data-id="${r.id}" aria-label="${r.is_active ? 'Pausar' : 'Retomar'} ${r.description}" title="${r.is_active ? 'Pausar' : 'Retomar'}">${icon(r.is_active ? 'pause' : 'play')}</button>
          <button type="button" class="icon-btn" data-action="remove" data-id="${r.id}" aria-label="Excluir ${r.description}" title="Excluir">${icon('trash')}</button></span></li>`)}</ul></section>`
    : empty('repeat', 'Nenhuma recorrência', 'Cadastre aluguel, internet, assinaturas ou salário uma vez e deixe o resto com o aplicativo.')}`;
  };
  const byId = (id) => list.find((r) => r.id === id);
  bindActions(root, {
    new: ({ kind }) => edit(null, kind), edit: ({ id }) => edit(byId(id)), remove: ({ id }) => remove(byId(id)),
    toggle: async ({ id }) => { const r = byId(id); await rpc('set_recurring_active', { p_id: id, p_active: !r.is_active }); toast(r.is_active ? 'Recorrência pausada. Os lançamentos já criados continuam.' : 'Recorrência retomada.'); await changed(); },
  });
  load(root, () => Promise.all([
    run(sb.from('recurring_transactions').select('*').order('is_active', { ascending: false }).order('description')),
    runAll(() => sb.from('transactions').select('recurring_id,due_date').not('recurring_id', 'is', null).eq('status', 'pending').gte('due_date', today()).order('due_date').order('id'))]), draw);
}
