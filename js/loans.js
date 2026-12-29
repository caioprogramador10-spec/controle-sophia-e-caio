// Financiamentos, empréstimos, consórcios e outros parcelamentos.
import { sb, run, rpc } from './supabase.js';
import { html, money, sum, fmtDate, today, newId, options, LOAN_TYPES } from './utils.js';
import { icon, load, empty, bindActions, formModal, confirmDialog, toast, badge, meter, facts } from './ui.js';
import { category, categoryOptions, changed, store } from './store.js';
import { pay, undo } from './payments.js';

const LOAN_ICONS = { vehicle: 'car', real_estate: 'home', loan: 'cash', consortium: 'user', other: 'contract' };

function edit(l) {
  const id = l?.id || newId();
  formModal({
    title: l ? 'Editar financiamento' : 'Novo financiamento',
    intro: l ? 'Mudanças no valor da parcela ou na primeira data valem só para as parcelas pendentes.' : '',
    fields: [
      { name: 'name', label: 'Nome', required: true, maxlength: 80, placeholder: 'Ex.: Financiamento do carro' },
      { name: 'type', label: 'Tipo', type: 'select', required: true, half: true, options: options(LOAN_TYPES) }, { name: 'institution', label: 'Instituição financeira', maxlength: 80, half: true },
      { name: 'financed_amount', label: 'Valor financiado', type: 'money', required: true, half: true }, { name: 'installment_amount', label: 'Valor da parcela', type: 'money', required: true, half: true },
      { name: 'total_installments', label: 'Total de parcelas', type: 'number', min: 1, max: 600, step: 1, required: true, half: true },
      ...(l ? [] : [{ name: 'paid_count', label: 'Parcelas já pagas', type: 'number', min: 0, max: 600, step: 1, required: true, half: true, help: 'Pagas antes de usar o aplicativo. Não mexem no saldo.' }]),
      { name: 'first_due_date', label: 'Vencimento da 1ª parcela', type: 'date', required: true, half: true, help: 'A primeira do contrato, mesmo que já paga.' }, { name: 'interest_rate', label: 'Juros (% ao mês)', type: 'number', min: 0, max: 100, step: 'any', half: true },
      { name: 'category_id', label: 'Categoria', type: 'select', options: categoryOptions('expense', l?.category_id) }, { name: 'notes', label: 'Observações', type: 'textarea' }],
    values: { type: 'vehicle', paid_count: 0, first_due_date: today(), category_id: store.categories.find((c) => c.name === 'Financiamentos')?.id, ...l },
    validate: (v) => (v.paid_count > v.total_installments ? { paid_count: 'Não pode passar do total.' } : {}),
    onSubmit: async ({ paid_count: paid, ...v }) => { await rpc('save_loan', { p_id: id, p_data: v, p_paid_count: paid ?? 0 }); toast('Financiamento salvo.'); await changed(); },
  });
}

const tile = (l) => html`<li><a class="card loan" href="#/financiamentos/${l.id}"><span class="row-icon">${icon(LOAN_ICONS[l.type])}</span><span class="loan-name"><strong>${l.name}</strong><small>${LOAN_TYPES[l.type]}${l.institution && `, ${l.institution}`}</small></span>
  <span class="loan-values"><b>${money(l.installment_amount)}</b><small>por mês</small></span>${meter(l.paid_count, l.total_installments, `${l.paid_count} de ${l.total_installments} parcelas pagas`, 2)}
  <span class="cc-foot"><small>${l.paid_count} de ${l.total_installments} pagas, faltam ${l.remaining_count}</small><small>${l.next_due_date ? `Próxima: ${fmtDate(l.next_due_date)}` : 'Quitado'}</small></span></a></li>`;

function renderLoan(root, id) {
  let loan, items;
  const byId = (x) => items.find((i) => i.id === x);
  const draw = ([l, list]) => {
    loan = l; items = list;
    if (!l) return empty('contract', 'Financiamento não encontrado', 'Ele pode ter sido excluído.', html`<a class="btn" href="#/financiamentos">Ver todos</a>`);
    const t = today(), total = +l.installment_amount * l.total_installments, interest = total - l.financed_amount;
    const next = list.find((i) => i.status === 'pending');
    return html`<div class="page-tools"><a class="btn btn-small" href="#/financiamentos">${icon('left')}Todos</a><div class="actions"><button type="button" class="btn" data-action="edit">${icon('edit')}Editar</button>${next && html`<button type="button" class="btn btn-primary" data-action="pay" data-id="${next.id}">${icon('check')}Pagar parcela ${next.number}</button>`}</div></div>
      <section class="card"><h2>${l.name}</h2><div class="detail-top"><strong class="big">${money(l.remaining_total)}</strong><span>faltam ${l.remaining_count} de ${l.total_installments} parcelas</span></div>${meter(l.paid_count, l.total_installments, `${l.paid_count} de ${l.total_installments} parcelas pagas`, 2)}
        ${facts([['Tipo', LOAN_TYPES[l.type]], ['Instituição', l.institution], ['Valor financiado', money(l.financed_amount)], ['Valor da parcela', money(l.installment_amount)], ['Já pago', money(l.paid_total)], ['Próximo vencimento', fmtDate(l.next_due_date) || 'Quitado'], ['Juros', l.interest_rate != null && `${String(+l.interest_rate).replace('.', ',')}% ao mês`], ['Custo além do financiado', interest > 0 && money(interest)], ['Categoria', category(l.category_id)?.name], ['Observações', l.notes]])}</section>
      <section class="card"><h2>Parcelas</h2><ul class="rows installments">${list.map((i) => { const s = i.status === 'paid' ? 'paid' : i.due_date < t ? 'overdue' : 'pending'; return html`<li class="row"><span class="row-icon number">${i.number}</span><span class="row-main"><strong>${fmtDate(i.due_date)}</strong><small>${i.is_prior ? 'Paga antes de usar o aplicativo' : i.status === 'paid' ? `Paga em ${fmtDate(i.paid_date)}` : i.alerts_enabled ? 'Avisos ligados' : 'Avisos desligados'}</small></span>
        <span class="row-end"><b class="amount">${money(i.paid_amount ?? i.amount)}</b>${badge(s)}</span>
        <span class="row-buttons">${i.status === 'paid' ? html`<button type="button" class="icon-btn" data-action="undo" data-id="${i.id}" aria-label="Desfazer pagamento da parcela ${i.number}" title="Desfazer pagamento">${icon('undo')}</button>` : html`<button type="button" class="icon-btn" data-action="editInstallment" data-id="${i.id}" aria-label="Editar parcela ${i.number}" title="Editar">${icon('edit')}</button><button type="button" class="btn btn-small" data-action="pay" data-id="${i.id}">Pagar</button>`}</span></li>`; })}</ul></section>
      <div class="actions end"><button type="button" class="btn" data-action="archive">${icon('archive')}${l.is_archived ? 'Reativar' : 'Arquivar'}</button><button type="button" class="btn btn-danger-text" data-action="remove">${icon('trash')}Excluir financiamento</button></div>`;
  };
  bindActions(root, {
    edit: () => edit(loan), undo: ({ id: x }) => undo('loan', x),
    pay: ({ id: x }) => { const i = byId(x); return pay({ ref_type: 'loan', ref_id: x, kind: 'expense', title: `${loan.name} ${i.number}/${loan.total_installments}`, remaining: i.amount, paid_amount: 0, due_date: i.due_date }); },
    editInstallment: ({ id: x }) => { const i = byId(x); formModal({ title: `Parcela ${i.number}`, fields: [{ name: 'amount', label: 'Valor', type: 'money', required: true, half: true }, { name: 'due_date', label: 'Vencimento', type: 'date', required: true, half: true }, { name: 'alerts_enabled', label: 'Avisar antes do vencimento', type: 'checkbox' }], values: i,
      onSubmit: async (v) => { await rpc('update_loan_installment', { p_id: x, p_amount: v.amount, p_due_date: v.due_date }); if (v.alerts_enabled !== i.alerts_enabled) await rpc('set_alerts', { p_type: 'loan', p_id: x, p_enabled: v.alerts_enabled }); toast('Parcela atualizada.'); await changed(); } }); },
    archive: async () => { await rpc('set_loan_archived', { p_id: id, p_archived: !loan.is_archived }); toast(loan.is_archived ? 'Financiamento reativado.' : 'Financiamento arquivado.'); await changed(); },
    remove: async () => { if (!await confirmDialog({ title: 'Excluir financiamento?', text: `"${loan.name}" e todas as parcelas serão excluídos. Esta exclusão não pode ser desfeita.`, confirm: 'Excluir', danger: true })) return; await rpc('delete_loan', { p_id: id }); toast('Financiamento excluído.'); location.hash = '#/financiamentos'; },
  });
  load(root, () => Promise.all([run(sb.from('v_loans').select('*').eq('id', id).maybeSingle()), run(sb.from('loan_installments').select('*').eq('loan_id', id).order('number'))]), draw);
}

export function render(root, id) {
  if (id) return renderLoan(root, id);
  bindActions(root, { new: () => edit(null) });
  load(root, () => run(sb.from('v_loans').select('*').order('next_due_date')), (list) => {
    const active = list.filter((l) => !l.is_archived), archived = list.filter((l) => l.is_archived);
    return html`<div class="page-tools"><p class="hint">${active.length > 0 && html`Falta pagar <b>${money(sum(active, (l) => l.remaining_total))}</b> no total.`}</p><div class="actions"><button type="button" class="btn btn-primary" data-action="new">${icon('plus')}Novo financiamento</button></div></div>
      ${active.length ? html`<ul class="loans">${active.map(tile)}</ul>` : empty('contract', 'Nenhum financiamento ativo', 'Cadastre veículo, imóvel, empréstimo ou consórcio para acompanhar cada parcela.')}
      ${archived.length > 0 && html`<details class="archived"><summary>Arquivados (${archived.length})</summary><ul class="loans">${archived.map(tile)}</ul></details>`}`;
  });
}
