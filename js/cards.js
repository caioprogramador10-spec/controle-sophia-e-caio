// Cartões de crédito e compras (à vista, parceladas e já em andamento).
import { sb, run, rpc } from './supabase.js';
import { html, money, today, newId, monthYear, addMonths } from './utils.js';
import { icon, empty, bindActions, formModal, confirmDialog, toast, meter } from './ui.js';
import { store, card, cardOptions, categoryOptions, changed } from './store.js';
import { renderCard } from './invoices.js';

export function editCard(c) {
  const id = c?.id || newId();
  formModal({
    title: c ? 'Editar cartão' : 'Novo cartão',
    fields: [
      { name: 'name', label: 'Nome', required: true, maxlength: 80, placeholder: 'Ex.: Visa principal', help: 'Não informe número, validade nem código de segurança.' },
      { name: 'institution', label: 'Instituição financeira', maxlength: 80, half: true }, { name: 'credit_limit', label: 'Limite total', type: 'money', required: true, half: true },
      { name: 'closing_day', label: 'Dia de fechamento', type: 'number', min: 1, max: 31, step: 1, required: true, half: true }, { name: 'due_day', label: 'Dia de vencimento', type: 'number', min: 1, max: 31, step: 1, required: true, half: true },
      { name: 'color', label: 'Cor', type: 'color', required: true }, { name: 'notes', label: 'Observações', type: 'textarea' }],
    values: { color: '#5b4a8a', ...c },
    validate: (v) => (v.closing_day === v.due_day ? { due_day: 'Precisa ser diferente do fechamento.' } : {}),
    onSubmit: async (v) => { await run(c ? sb.from('cards').update(v).eq('id', id) : sb.from('cards').insert({ id, ...v })); toast('Cartão salvo.'); await changed(); },
  });
}

export function editPurchase(p, cardId, currentReference) {
  if (!store.cards.some((c) => !c.is_archived)) { toast('Cadastre um cartão primeiro.', 'error'); location.hash = '#/cartoes'; return; }
  const id = p?.id || newId(), base = `${today().slice(0, 7)}-01`;
  const months = Array.from({ length: 15 }, (_, i) => addMonths(base, i - 2));
  if (currentReference && !months.includes(currentReference)) months.unshift(currentReference);
  formModal({
    title: p ? 'Editar compra' : 'Nova compra no cartão',
    fields: [
      { name: 'card_id', label: 'Cartão', type: 'select', required: true, options: cardOptions(p?.card_id), disabled: Boolean(p) },
      { name: 'description', label: 'Descrição', required: true, maxlength: 140 },
      { name: 'total_amount', label: 'Valor total da compra', type: 'money', required: true, half: true }, { name: 'purchase_date', label: 'Data da compra', type: 'date', required: true, half: true },
      { name: 'installments', label: 'Parcelas', type: 'number', min: 1, max: 120, step: 1, required: true, half: true, help: (v) => (v.installments > 1 && v.total_amount ? `${v.installments}x de ${money(v.total_amount / v.installments)}` : 'À vista') },
      { name: 'first_installment', label: 'Começar da parcela', type: 'number', min: 1, max: 120, step: 1, required: true, half: true, show: (v) => v.installments > 1, help: (v) => (v.first_installment > 1 ? `As ${v.first_installment - 1} primeiras já foram pagas e ficam de fora.` : 'Mude se a compra já estava em andamento.') },
      { name: 'reference', label: 'Primeira fatura', type: 'select', half: true, options: [['', 'Automática, pela data da compra'], ...months.map((m) => [m, `Vence em ${monthYear(m).toLowerCase()}`])] },
      { name: 'category_id', label: 'Categoria', type: 'select', half: true, options: categoryOptions('expense', p?.category_id) },
      { name: 'notes', label: 'Observações', type: 'textarea' }],
    values: { card_id: cardId, purchase_date: today(), installments: 1, first_installment: 1, reference: currentReference, ...p },
    validate: (v) => (v.first_installment > v.installments ? { first_installment: 'Não pode passar do total de parcelas.' } : {}),
    onSubmit: async ({ reference, ...v }) => { await rpc('save_card_purchase', { p_id: id, p_data: { ...v, card_id: p?.card_id || v.card_id, first_installment: v.first_installment ?? 1 }, p_first_reference: reference }); toast('Compra salva.'); await changed(); },
  });
}
export async function removePurchase(p) {
  if (!await confirmDialog({ title: 'Excluir compra?', text: p.installments > 1 ? `Todas as parcelas de "${p.description}" sairão das faturas.` : `"${p.description}" sairá da fatura.`, confirm: 'Excluir', danger: true })) return;
  await rpc('delete_card_purchase', { p_id: p.id }); toast('Compra excluída.'); await changed();
}

const face = (c) => html`<a class="credit-card" href="#/cartoes/${c.id}" style="--c:${c.color}"><span><strong>${c.name}</strong><small>${c.institution || ''}</small></span>
  <span class="cc-limit"><small>Limite disponível</small><b>${money(c.available_limit)}</b></span>${meter(c.used_limit, c.credit_limit, `${money(c.used_limit)} usados de ${money(c.credit_limit)}`)}<span class="cc-foot"><small>Usado ${money(c.used_limit)} de ${money(c.credit_limit)}</small><small>Fecha dia ${c.closing_day}, vence dia ${c.due_day}</small></span></a>`;

export function render(root, id) {
  bindActions(root, {
    new: () => editCard(null), purchase: () => editPurchase(null, id), edit: () => editCard(card(id)),
    archive: async () => { const c = card(id); await run(sb.from('cards').update({ is_archived: !c.is_archived }).eq('id', id)); toast(c.is_archived ? 'Cartão reativado.' : 'Cartão arquivado. As faturas foram mantidas.'); await changed(); },
    remove: async () => { if (!await confirmDialog({ title: 'Excluir cartão?', text: 'Só é possível excluir um cartão sem compras. Se houver, arquive-o.', confirm: 'Excluir', danger: true })) return; await run(sb.from('cards').delete().eq('id', id)); toast('Cartão excluído.'); location.hash = '#/cartoes'; await changed(); },
  });
  if (id && card(id)) return renderCard(root, card(id));
  const active = store.cards.filter((c) => !c.is_archived), archived = store.cards.filter((c) => c.is_archived);
  root.innerHTML = html`<div class="page-tools"><p class="hint">O pagamento da fatura não conta como nova despesa: quem conta são as compras.</p><div class="actions">${active.length > 0 && html`<button type="button" class="btn" data-action="purchase">${icon('plus')}Compra</button>`}<button type="button" class="btn btn-primary" data-action="new">${icon('plus')}Novo cartão</button></div></div>
    ${active.length ? html`<div class="credit-cards">${active.map(face)}</div>` : empty('card', 'Nenhum cartão cadastrado', 'Cadastre o cartão com limite, fechamento e vencimento. As faturas são montadas a partir das compras.', html`<button type="button" class="btn btn-primary" data-action="new">Novo cartão</button>`)}
    ${archived.length > 0 && html`<details class="archived"><summary>Arquivados (${archived.length})</summary><div class="credit-cards">${archived.map(face)}</div></details>`}`;
}
