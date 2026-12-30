// Faturas de um cartão: atual, próximas e anteriores, com compras e pagamentos.
import { sb, run, runAll, rpc } from './supabase.js';
import { html, money, fmtDate, monthYear, monthShort, plural } from './utils.js';
import { icon, load, empty, bindActions, badge, meter, facts, toast } from './ui.js';
import { category, changed } from './store.js';
import { pay, undo } from './payments.js';
import { movementRow } from './accounts.js';
import { editPurchase, removePurchase } from './cards.js';

const chosen = {}; // fatura escolhida por cartão, mantida ao recarregar

export function renderCard(root, c) {
  let data;
  const fetcher = async () => {
    const [invoices, purchases, items, payments] = await Promise.all([
      run(sb.from('v_card_invoices').select('*').eq('card_id', c.id).order('reference_month')),
      runAll(() => sb.from('card_purchases').select('*').eq('card_id', c.id).order('purchase_date', { ascending: false }).order('id')),
      runAll(() => sb.from('v_card_items').select('*').eq('card_id', c.id).order('id')),
      run(sb.from('payment_history').select('*').eq('source', 'invoice').is('reversed_at', null).order('occurred_on').limit(1000)),
    ]);
    return { invoices, purchases, items, payments };
  };
  const draw = (d) => {
    data = d;
    const fallback = d.invoices.find((i) => i.status === 'overdue') || d.invoices.find((i) => i.status === 'closed') || d.invoices.find((i) => i.status === 'open') || d.invoices.find((i) => i.status === 'future') || d.invoices.at(-1);
    const inv = d.invoices.find((i) => i.id === chosen[c.id]) || fallback;
    const open = d.invoices.find((i) => i.status === 'open');
    const later = d.invoices.filter((i) => i.status === 'future').reduce((t, i) => t + +i.remaining, 0);
    const lines = inv ? d.items.filter((i) => i.invoice_id === inv.id).map((i) => ({ ...i, p: d.purchases.find((p) => p.id === i.purchase_id) })).filter((i) => i.p).sort((a, b) => b.p.purchase_date.localeCompare(a.p.purchase_date)) : [];
    const paid = inv ? d.payments.filter((p) => p.invoice_id === inv.id) : [];
    return html`<div class="page-tools"><a class="btn btn-small" href="#/cartoes">${icon('left')}Todos os cartões</a><div class="actions"><button type="button" class="btn" data-action="edit">${icon('edit')}Editar cartão</button>${!c.is_archived && html`<button type="button" class="btn btn-primary" data-action="purchase">${icon('plus')}Nova compra</button>`}</div></div>
      <section class="card card-summary" style="--c:${c.color}"><div class="card-head"><h2>${c.name}</h2><p>${c.institution || ''}</p></div>
        ${facts([['Limite total', money(c.credit_limit)], ['Limite usado', money(c.used_limit)], ['Limite disponível', money(c.available_limit)], ['Fatura aberta', open ? money(open.remaining) : money(0)], ['Próximas faturas', money(later)], ['Fechamento e vencimento', `Dias ${c.closing_day} e ${c.due_day}`], ['Observações', c.notes]])}
        ${meter(c.used_limit, c.credit_limit, 'Limite usado')}</section>
      ${!inv ? empty('card', 'Nenhuma fatura ainda', 'Adicione a primeira compra e a fatura aparece aqui.', html`<button type="button" class="btn btn-primary" data-action="purchase">Nova compra</button>`) : html`
      <div class="toolbar"><div class="invoice-tabs" role="group" aria-label="Faturas">${d.invoices.map((i) => html`<button type="button" data-action="choose" data-id="${i.id}" aria-pressed="${i.id === inv.id}" class="inv-${i.status}"><span>${monthShort(i.reference_month)}</span><b>${money(i.total_amount)}</b><small>${{ paid: 'Paga', open: 'Aberta', closed: 'Fechada', overdue: 'Atrasada', future: 'Futura' }[i.status]}</small></button>`)}</div></div>
      <section class="card"><div class="card-head"><h2>Fatura de ${monthYear(inv.reference_month).toLowerCase()}</h2>${badge(inv.status)}</div>
        <div class="detail-top"><strong class="big">${money(inv.total_amount)}</strong>${+inv.paid_amount > 0 && +inv.remaining > 0 && html`<span>Pago ${money(inv.paid_amount)}, falta <b>${money(inv.remaining)}</b></span>`}</div>
        ${facts([['Fechamento', fmtDate(inv.closing_date)], ['Vencimento', fmtDate(inv.due_date)], ['Quitada em', fmtDate(inv.paid_date)], ['Avisos', inv.alerts_enabled ? 'Ligados' : 'Desligados']])}
        <div class="actions">${+inv.remaining > 0 && html`<button type="button" class="btn btn-primary" data-action="pay">${icon('check')}Pagar fatura</button>`}<button type="button" class="btn" data-action="alerts">${icon('bell')}${inv.alerts_enabled ? 'Desligar avisos' : 'Ligar avisos'}</button></div>
        <h3>${plural(lines.length, 'compra', 'compras')}</h3>
        <ul class="rows">${lines.map((i) => html`<li class="row"><span class="row-icon">${icon(category(i.p.category_id)?.icon || 'bag')}</span><button type="button" class="row-main" data-action="editPurchase" data-id="${i.p.id}"><strong>${i.p.description}</strong><small>${fmtDate(i.p.purchase_date)}${i.p.installments > 1 ? `, parcela ${i.installment_number} de ${i.p.installments}` : ', à vista'}${category(i.p.category_id) && `, ${category(i.p.category_id).name}`}</small></button>
          <span class="row-end"><b class="amount">${money(i.amount)}</b>${i.p.installments > 1 && html`<small>de ${money(i.p.total_amount)}</small>`}</span><button type="button" class="icon-btn" data-action="removePurchase" data-id="${i.p.id}" aria-label="Excluir ${i.p.description}" title="Excluir">${icon('trash')}</button></li>`)}</ul>
        ${paid.length > 0 && html`<h3>Pagamentos</h3><ul class="rows">${paid.map((m) => movementRow(m, true))}</ul>`}</section>`}
      <div class="actions end"><button type="button" class="btn" data-action="archive">${icon('archive')}${c.is_archived ? 'Reativar cartão' : 'Arquivar cartão'}</button>${!d.purchases.length && html`<button type="button" class="btn btn-danger-text" data-action="remove">${icon('trash')}Excluir cartão</button>`}</div>`;
  };
  const current = () => data.invoices.find((i) => i.id === chosen[c.id]) || data.invoices.find((i) => i.id === root.querySelector('.invoice-tabs [aria-pressed=true]').dataset.id);
  const purchase = (id) => data.purchases.find((p) => p.id === id);
  bindActions(root, {
    choose: ({ id }) => { chosen[c.id] = id; const x = root.querySelector('.invoice-tabs').scrollLeft; root.innerHTML = draw(data); root.querySelector('.invoice-tabs').scrollLeft = x; },
    pay: () => { const i = current(); return pay({ ref_type: 'invoice', ref_id: i.id, kind: 'expense', title: `Fatura ${c.name}`, remaining: i.remaining, paid_amount: i.paid_amount, due_date: i.due_date }); },
    alerts: async () => { const i = current(); await rpc('set_alerts', { p_type: 'invoice', p_id: i.id, p_enabled: !i.alerts_enabled }); toast(i.alerts_enabled ? 'Avisos desligados.' : 'Avisos ligados.'); await changed(); },
    editPurchase: ({ id }) => { const first = data.items.filter((i) => i.purchase_id === id).map((i) => data.invoices.find((v) => v.id === i.invoice_id).reference_month).sort()[0]; editPurchase(purchase(id), c.id, first); },
    removePurchase: ({ id }) => removePurchase(purchase(id)),
    undo: ({ id }) => undo('invoice', id),
  });
  load(root, fetcher, draw).then(() => root.querySelector('.invoice-tabs [aria-pressed=true]')?.scrollIntoView({ block: 'nearest', inline: 'center' }));
}
