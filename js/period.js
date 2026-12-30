// Filtro de período compartilhado: mês, ano ou intervalo livre.
import { html, today, monthStart, monthEnd, addMonths, monthYear, fmtDate } from './utils.js';
import { icon } from './ui.js';

const state = { mode: 'month', from: null, to: null };
export function period() {
  if (!state.from) setMonth(today());
  return state;
}
export function setMonth(d) { Object.assign(state, { mode: 'month', from: monthStart(d), to: monthEnd(d) }); }
export function setYear(y) { Object.assign(state, { mode: 'year', from: `${y}-01-01`, to: `${y}-12-31` }); }
export const periodLabel = (p = period()) => (p.mode === 'month' ? monthYear(p.from) : p.mode === 'year' ? `Ano de ${p.from.slice(0, 4)}` : `${fmtDate(p.from)} a ${fmtDate(p.to)}`);
export const previousPeriod = (p = period()) => {
  if (p.mode === 'month') return { from: addMonths(p.from, -1), to: monthEnd(addMonths(p.from, -1)), label: monthYear(addMonths(p.from, -1)) };
  const back = (d) => `${Number(d.slice(0, 4)) - 1}${d.slice(4) === '-02-29' ? '-02-28' : d.slice(4)}`;
  return { from: back(p.from), to: back(p.to), label: p.mode === 'year' ? back(p.from).slice(0, 4) : 'mesmo período do ano anterior' };
};

export function periodBar() {
  const p = period();
  return html`<div class="period" role="group" aria-label="Período">
    ${p.mode === 'custom' ? html`
      <input type="date" data-period="from" value="${p.from}" aria-label="De" required><span>a</span>
      <input type="date" data-period="to" value="${p.to}" aria-label="Até" required>` : html`
      <button type="button" class="icon-btn" data-step="-1" aria-label="Período anterior">${icon('left')}</button>
      <strong>${periodLabel(p)}</strong>
      <button type="button" class="icon-btn" data-step="1" aria-label="Próximo período">${icon('right')}</button>`}
    <select data-period="mode" aria-label="Tipo de período">
      ${[['month', 'Mês'], ['year', 'Ano'], ['custom', 'Personalizado']].map(([v, l]) => html`<option value="${v}" ${p.mode === v ? 'selected' : ''}>${l}</option>`)}
    </select></div>`;
}
/** Liga os controles. onChange é chamado depois de o período mudar. */
export function bindPeriod(root, onChange) {
  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-step]');
    if (!b) return;
    const n = Number(b.dataset.step), p = period();
    if (p.mode === 'year') setYear(Number(p.from.slice(0, 4)) + n); else setMonth(addMonths(p.from, n));
    onChange();
  });
  root.addEventListener('change', (e) => {
    const kind = e.target.dataset?.period, p = period();
    if (!kind) return;
    if (kind === 'mode') {
      if (e.target.value === 'month') setMonth(p.from <= today() && today() <= p.to ? today() : p.from);
      else if (e.target.value === 'year') setYear(p.from.slice(0, 4));
      else p.mode = 'custom';
    } else {
      if (!e.target.value) return;
      p[kind] = e.target.value;
      if (p.from > p.to) p[kind === 'from' ? 'to' : 'from'] = e.target.value;
    }
    onChange();
  });
}
