// Contas bancárias, carteiras, Pix, poupança e dinheiro: saldos, extrato e transferências.
import { sb, run, rpc, runAll } from './supabase.js';
import { html, money, sum, today, fmtDate, newId, options, ACCOUNT_TYPES, ACCOUNT_ICONS, download, toCsv, plural } from './utils.js';
import { icon, load, empty, bindActions, formModal, confirmDialog, toast, methodName } from './ui.js';
import { store, account, accountOptions, changed } from './store.js';
import { period, periodBar, bindPeriod } from './period.js';
import { undo } from './payments.js';

function edit(a) {
  const fields = [
    { name: 'name', label: 'Nome', required: true, maxlength: 80, placeholder: 'Ex.: Conta corrente' },
    { name: 'type', label: 'Tipo', type: 'select', required: true, half: true, options: options(ACCOUNT_TYPES) },
    { name: 'institution', label: 'Instituição', maxlength: 80, half: true, show: (v) => v.type !== 'cash' },
    { name: 'initial_balance', label: 'Saldo inicial', type: 'money', negative: true, half: true, help: a ? 'Alterar o saldo inicial ajusta o saldo atual na mesma diferença.' : 'Quanto há nela hoje. Use "-" se estiver negativa.' },
    { name: 'color', label: 'Cor', type: 'color', required: true, half: true },
    { name: 'notes', label: 'Observações', type: 'textarea', help: 'Nunca anote senhas ou códigos de segurança.' },
    { name: 'include_in_total', label: 'Somar no total disponível', type: 'checkbox' },
  ];
  const id = a?.id || newId();
  formModal({
    title: a ? 'Editar conta' : 'Nova conta', fields, values: { type: 'bank', color: '#6b7030', include_in_total: true, ...a },
    onSubmit: async (v) => {
      v.initial_balance ??= 0;
      await run(a ? sb.from('accounts').update(v).eq('id', id) : sb.from('accounts').insert({ id, ...v }));
      toast('Conta salva.'); await changed();
    },
  });
}
export function transfer(from) {
  if (store.accounts.filter((a) => !a.is_archived).length < 2) { toast('Cadastre pelo menos duas contas para transferir.', 'error'); return; }
  const id = newId();
  formModal({
    title: 'Transferir entre contas', submit: 'Transferir', intro: 'Registra a movimentação aqui no aplicativo. A transferência real é feita no seu banco.',
    fields: [
      { name: 'from', label: 'De', type: 'select', required: true, options: accountOptions(null, 'Escolha…'), help: (v) => (account(v.from) ? `Saldo: ${money(account(v.from).current_balance)}` : '') },
      { name: 'to', label: 'Para', type: 'select', required: true, options: (v) => accountOptions(null, 'Escolha…').filter(([k]) => !k || k !== v.from) },
      { name: 'amount', label: 'Valor', type: 'money', required: true, half: true }, { name: 'date', label: 'Data', type: 'date', required: true, max: today(), half: true },
      { name: 'description', label: 'Descrição', maxlength: 140 }],
    values: { from, date: today() },
    onSubmit: async (v) => { await rpc('create_transfer', { p_id: id, p_from: v.from, p_to: v.to, p_amount: v.amount, p_date: v.date, p_description: v.description }); toast('Transferência registrada.'); await changed(); },
  });
}

const SOURCE = { transaction: 'receipt', invoice: 'card', loan: 'contract', transfer: 'swap' };
export const movementRow = (m, undoable = false) => html`<li class="row ${m.reversed_at ? 'muted' : ''}"><span class="row-icon">${icon(m.source === 'transaction' && m.direction === 'in' ? 'income' : SOURCE[m.source])}</span>
  <span class="row-main"><strong>${m.description}</strong><small>${fmtDate(m.occurred_on)}, ${account(m.account_id)?.name}${m.source !== 'transfer' && m.payment_method && `, ${methodName(m.payment_method)}`}${m.reversed_at && ', desfeito'}</small></span>
  <span class="row-end"><b class="amount ${m.direction === 'in' ? 'in' : ''}">${m.direction === 'in' ? '+' : '−'} ${money(m.amount)}</b></span>
  ${undoable && !m.reversed_at && html`<button type="button" class="icon-btn" data-action="undo" data-id="${m.id}" aria-label="Desfazer ${m.description}" title="Desfazer">${icon('undo')}</button>`}</li>`;

export function render(root, selected) {
  let moves = [];
  if (selected && !account(selected)) selected = null;
  const active = store.accounts.filter((a) => !a.is_archived), archived = store.accounts.filter((a) => a.is_archived);
  const tile = (a) => html`<li class="account ${a.id === selected ? 'selected' : ''}" style="--c:${a.color}"><a href="#/saldos${a.id === selected ? '' : `/${a.id}`}"><span class="account-type">${icon(ACCOUNT_ICONS[a.type])}${ACCOUNT_TYPES[a.type]}</span><strong>${a.name}</strong><small>${a.institution || ''}</small><b class="${a.current_balance < 0 ? 'neg' : ''}">${money(a.current_balance)}</b>
      <span class="inout">Entradas ${money(a.total_in)}<br>Saídas ${money(a.total_out)}</span></a>
    <span class="account-buttons"><button type="button" class="icon-btn" data-action="edit" data-id="${a.id}" aria-label="Editar ${a.name}" title="Editar">${icon('edit')}</button><button type="button" class="icon-btn" data-action="archive" data-id="${a.id}" aria-label="${a.is_archived ? 'Reativar' : 'Arquivar'} ${a.name}" title="${a.is_archived ? 'Reativar' : 'Arquivar'}">${icon(a.is_archived ? 'undo' : 'archive')}</button>
      ${a.total_in == 0 && a.total_out == 0 && html`<button type="button" class="icon-btn" data-action="remove" data-id="${a.id}" aria-label="Excluir ${a.name}" title="Excluir">${icon('trash')}</button>`}</span></li>`;
  root.innerHTML = html`<div class="page-tools"><p class="hint">Total disponível: <b>${money(sum(active.filter((a) => a.include_in_total), (a) => a.current_balance))}</b></p>
      <div class="actions"><button type="button" class="btn" data-action="transfer">${icon('swap')}Transferir</button><button type="button" class="btn btn-primary" data-action="new">${icon('plus')}Nova conta</button></div></div>
    ${active.length ? html`<ul class="accounts">${active.map(tile)}</ul>` : empty('bank', 'Nenhuma conta cadastrada', 'Cadastre banco, carteira digital, Pix, poupança ou dinheiro em espécie com o saldo de hoje.', html`<button type="button" class="btn btn-primary" data-action="new">Nova conta</button>`)}
    ${archived.length > 0 && html`<details class="archived"><summary>Arquivadas (${archived.length})</summary><ul class="accounts">${archived.map(tile)}</ul></details>`}
    <section class="card"><div class="card-head"><h2>Extrato${selected && ` de ${account(selected).name}`}</h2><div class="actions">${selected && html`<a class="btn btn-small" href="#/saldos">Ver todas</a>`}<button type="button" class="btn btn-small" data-action="csv">${icon('download')}CSV</button></div></div>${periodBar()}<div data-list></div></section>`;
  const list = root.querySelector('[data-list]');
  const show = () => load(list, async () => {
    moves = await runAll(() => { let q = sb.from('payment_history').select('*').is('reversed_at', null).gte('occurred_on', period().from).lte('occurred_on', period().to); if (selected) q = q.eq('account_id', selected); return q.order('occurred_on', { ascending: false }).order('created_at', { ascending: false }).order('id'); });
  }, () => (moves.length ? html`<p class="summary">${plural(moves.length, 'movimentação', 'movimentações')}: entraram ${money(sum(moves.filter((m) => m.direction === 'in'), (m) => m.amount))} e saíram ${money(sum(moves.filter((m) => m.direction === 'out'), (m) => m.amount))}${!selected && ', contando transferências'}.</p><ul class="rows">${moves.map((m) => movementRow(m, true))}</ul>` : html`<p class="hint">Nenhuma movimentação neste período.</p>`));
  bindPeriod(root, () => { root.querySelector('.period').outerHTML = periodBar(); show(); });
  bindActions(root, {
    new: () => edit(null), edit: ({ id }) => edit(account(id)), transfer: () => transfer(selected),
    archive: async ({ id }) => { const a = account(id); await run(sb.from('accounts').update({ is_archived: !a.is_archived }).eq('id', id)); toast(a.is_archived ? 'Conta reativada.' : 'Conta arquivada. O histórico foi mantido.'); await changed(); },
    remove: async ({ id }) => { if (!await confirmDialog({ title: 'Excluir conta?', text: `"${account(id).name}" será excluída.`, confirm: 'Excluir', danger: true })) return; await run(sb.from('accounts').delete().eq('id', id)); toast('Conta excluída.'); await changed(); },
    undo: async ({ id }) => {
      const m = moves.find((x) => x.id === id);
      if (m.source !== 'transfer') return undo(m.source, { transaction: m.transaction_id, loan: m.loan_installment_id, invoice: m.id }[m.source], m.direction === 'in');
      if (!await confirmDialog({ title: 'Desfazer transferência?', text: 'O valor volta para a conta de origem.', confirm: 'Desfazer' })) return;
      await rpc('cancel_transfer', { p_id: m.transfer_id }); toast('Transferência desfeita.'); await changed();
    },
    csv: () => { if (!moves.length) return toast('Não há movimentações para exportar.', 'error'); download(`extrato-${period().from}.csv`, toCsv(['Data', 'Conta', 'Descrição', 'Tipo', 'Forma', 'Valor'], moves.map((m) => [fmtDate(m.occurred_on), account(m.account_id)?.name, m.description, m.direction === 'in' ? 'Entrada' : 'Saída', methodName(m.payment_method), (m.direction === 'in' ? 1 : -1) * m.amount])), 'text/csv;charset=utf-8'); },
  });
  show();
}
