// Calendário mensal de compromissos.
import { sb, run } from './supabase.js';
import { html, money, sum, today, addDays, addMonths, monthStart, monthEnd, monthYear, weekday, plural } from './utils.js';
import { icon, load, bindActions } from './ui.js';
import { payAction, showDay } from './payments.js';

let month = null;
// Situação manda na cor; o tipo aparece pelo ícone. Assim a cor nunca é o único sinal.
const kindOf = (c) => (c.kind === 'income' ? 'income' : c.status);
const typeIcon = (c) => (c.kind === 'income' ? 'income' : c.ref_type === 'invoice' ? 'card' : c.ref_type === 'loan' ? 'contract' : 'receipt');

export function render(root) {
  month ??= monthStart(today());
  let items = [];
  const show = () => load(root, async () => { items = await run(sb.from('v_commitments').select('*').gte('due_date', month).lte('due_date', monthEnd(month)).order('due_date').order('title')); }, () => {
    const t = today(), last = Number(monthEnd(month).slice(8));
    const cells = Array.from({ length: last }, (_, i) => {
      const date = addDays(month, i), list = items.filter((c) => c.due_date === date);
      return html`<button type="button" class="day ${date === t ? 'today' : ''} ${list.length ? '' : 'free'}" ${i === 0 ? `style=grid-column-start:${weekday(month) + 1}` : ''} data-action="day" data-date="${date}" aria-label="Dia ${i + 1}, ${plural(list.length, 'compromisso', 'compromissos')}">
        <b>${i + 1}</b>${list.slice(0, 3).map((c) => html`<span class="event event-${kindOf(c)}">${icon(typeIcon(c))}<span>${c.title}</span></span>`)}${list.length > 3 && html`<em>mais ${list.length - 3}</em>`}</button>`;
    });
    const out = items.filter((c) => c.kind === 'expense');
    return html`<section class="toolbar"><div class="page-tools"><div class="period"><button type="button" class="icon-btn" data-action="move" data-n="-1" aria-label="Mês anterior">${icon('left')}</button><strong>${monthYear(month)}</strong><button type="button" class="icon-btn" data-action="move" data-n="1" aria-label="Próximo mês">${icon('right')}</button><button type="button" class="btn btn-small" data-action="now">Hoje</button></div>
        <p class="hint">Falta pagar <b>${money(sum(out, (c) => c.remaining))}</b> neste mês.</p></div>
      <div class="legend status-legend"><span><i class="mark-pending"></i>A pagar</span><span><i class="mark-paid"></i>Paga</span><span><i class="mark-overdue"></i>Atrasada</span><span><i class="mark-income"></i>Receita</span><span>${icon('receipt')}Conta</span><span>${icon('card')}Fatura</span><span>${icon('contract')}Parcela</span></div></section>
      <div class="calendar card"><div class="weekdays" aria-hidden="true">${['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'].map((d) => html`<span>${d}</span>`)}</div><div class="days">${cells}</div></div>`;
  });
  bindActions(root, { ...payAction, day: ({ date }) => showDay(date, items.filter((c) => c.due_date === date)), move: ({ n }) => { month = addMonths(month, Number(n)); return show(); }, now: () => { month = monthStart(today()); return show(); } });
  show();
}
