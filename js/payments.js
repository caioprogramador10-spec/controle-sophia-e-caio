// Pagamento e recebimento: um só fluxo para lançamentos, faturas e parcelas.
import { sb, run, rpc } from './supabase.js';
import { html, money, fmtDate, today, newId, options, METHODS, dueText } from './utils.js';
import { icon, badge, formModal, toast, confirmDialog, openModal, bindActions } from './ui.js';
import { store, account, accountOptions, category, changed } from './store.js';

const TYPE_ICON = { invoice: 'card', loan: 'contract' };

/** c: linha de v_commitments. */
export async function pay(c) {
  const income = c.kind === 'income';
  if (!store.accounts.some((a) => !a.is_archived)) {
    toast('Cadastre primeiro uma conta ou carteira em "Contas e dinheiro".', 'error');
    location.hash = '#/saldos';
    return;
  }
  const t = c.ref_type === 'transaction' ? await run(sb.from('transactions').select('account_id,payment_method').eq('id', c.ref_id).single()) : {};
  const key = newId(); // identifica este formulário: reenviar não paga duas vezes
  const invoice = c.ref_type === 'invoice';
  const verb = income ? 'Receber' : 'Pagar';
  formModal({
    title: `${verb}: ${c.title}`, submit: income ? 'Confirmar recebimento' : 'Confirmar pagamento',
    intro: `${invoice && Number(c.paid_amount) > 0 ? `Já pago ${money(c.paid_amount)}. Falta` : income ? 'Valor previsto' : 'Valor'} ${money(c.remaining)}, vencimento em ${fmtDate(c.due_date)}.`,
    fields: [
      { name: 'amount', label: income ? 'Valor recebido' : 'Valor pago', type: 'money', required: true, half: true, help: invoice ? 'Pode ser parcial.' : 'Ajuste se houve juros ou desconto.' },
      { name: 'date', label: 'Data', type: 'date', required: true, max: today(), half: true },
      { name: 'account_id', label: income ? 'Entrou na conta' : 'Saiu da conta', type: 'select', required: true, options: accountOptions(null, 'Escolha…'),
        help: (v) => { const a = account(v.account_id); if (!a) return ''; const after = Number(a.current_balance) + (income ? 1 : -1) * (v.amount || 0); return `Saldo: ${money(a.current_balance)}. Depois: ${money(after)}${after < 0 ? ' (ficará negativo)' : ''}.`; } },
      { name: 'method', label: 'Forma de pagamento', type: 'select', options: options(METHODS, 'Não informar') },
    ],
    values: { amount: c.remaining, date: today(), account_id: t.account_id, method: t.payment_method },
    onSubmit: async (v) => {
      if (c.ref_type === 'transaction') await rpc('pay_transaction', { p_id: c.ref_id, p_account_id: v.account_id, p_date: v.date, p_amount: v.amount, p_method: v.method });
      else if (invoice) await rpc('pay_invoice', { p_key: key, p_invoice_id: c.ref_id, p_account_id: v.account_id, p_amount: v.amount, p_date: v.date, p_method: v.method });
      else await rpc('pay_loan_installment', { p_id: c.ref_id, p_account_id: v.account_id, p_date: v.date, p_amount: v.amount, p_method: v.method });
      toast(income ? 'Recebimento registrado.' : 'Pagamento registrado.');
      await changed();
    },
  });
}
export const payById = async (type, id) => pay(await run(sb.from('v_commitments').select('*').eq('ref_type', type).eq('ref_id', id).single()));

export async function undo(type, id, income = false) {
  if (!await confirmDialog({ title: income ? 'Desfazer recebimento?' : 'Desfazer pagamento?', text: 'O valor volta ao saldo da conta e o item fica pendente de novo.', confirm: 'Desfazer' })) return;
  await rpc({ transaction: 'unpay_transaction', loan: 'unpay_loan_installment', invoice: 'undo_invoice_payment' }[type], type === 'invoice' ? { p_payment_id: id } : { p_id: id });
  toast(income ? 'Recebimento desfeito.' : 'Pagamento desfeito.');
  await changed();
}

export const commitmentLink = (c) => (c.ref_type === 'invoice' ? `#/cartoes/${c.card_id}` : c.ref_type === 'loan' ? `#/financiamentos/${c.loan_id}` : `#/${c.kind === 'income' ? 'receitas' : 'contas'}?id=${c.ref_id}`);
export const commitmentBadge = (c) => (c.kind === 'income' ? (c.status === 'paid' ? badge('received') : badge(c.status, c.status === 'overdue' ? 'Não recebida' : 'Prevista')) : badge(c.status));

/** Linha de compromisso usada no painel e no calendário. */
export const commitmentRow = (c) => html`<li class="row">
  <span class="row-icon">${icon(TYPE_ICON[c.ref_type] || category(c.category_id)?.icon || (c.kind === 'income' ? 'income' : 'receipt'))}</span>
  <a class="row-main" href="${commitmentLink(c)}"><strong>${c.title}</strong><small>${fmtDate(c.due_date)}${c.status !== 'paid' && `, ${c.kind === 'expense' ? dueText(c.days_until) : c.days_until < 0 ? 'ainda não recebida' : 'a receber'}`}</small></a>
  <span class="row-end"><b class="amount ${c.kind === 'income' ? 'in' : ''}">${money(c.status === 'paid' ? c.amount : c.remaining)}</b>${commitmentBadge(c)}</span>
  ${c.status !== 'paid' && html`<button type="button" class="btn btn-small" data-action="pay" data-type="${c.ref_type}" data-id="${c.ref_id}">${c.kind === 'income' ? 'Receber' : 'Pagar'}</button>`}</li>`;
export const payAction = { pay: (d) => payById(d.type, d.id) };

export function showDay(date, items) {
  const d = openModal({ title: `Compromissos de ${fmtDate(date)}`, body: items.length ? html`<ul class="rows">${items.map(commitmentRow)}</ul>` : html`<p>Nada marcado para este dia.</p>` });
  bindActions(d, payAction);
}
