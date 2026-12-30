// Painel: quanto tenho, o que falta pagar e o que vence em seguida.
import { sb, run, rpc } from './supabase.js';
import { html, money, sum, today, addDays, addMonths, monthEnd, monthStart, monthShort, monthYear, fmtDate, plural } from './utils.js';
import { icon, load, empty, bindActions, meter } from './ui.js';
import { chart, hbars } from './charts.js';
import { period, periodBar, bindPeriod, previousPeriod, setMonth } from './period.js';
import { commitmentRow, payAction, showDay } from './payments.js';
import { store } from './store.js';
import { movementRow } from './accounts.js';

async function fetchAll() {
  const p = period(), prev = previousPeriod(p), t = today();
  const endMonth = monthStart(p.to > t && p.mode !== 'month' ? t : p.to);
  const [now, before, items, next, months, moves] = await Promise.all([
    rpc('dashboard_summary', { p_from: p.from, p_to: p.to }),
    rpc('dashboard_summary', { p_from: prev.from, p_to: prev.to }),
    p.mode === 'month' ? run(sb.from('v_commitments').select('*').gte('due_date', p.from).lte('due_date', p.to).order('due_date')) : [],
    run(sb.from('v_commitments').select('*').neq('status', 'paid').lte('due_date', addDays(t, 30)).order('due_date').limit(200)),
    rpc('report_monthly', { p_from: addMonths(endMonth, -5), p_to: monthEnd(endMonth) }),
    run(sb.from('payment_history').select('*').is('reversed_at', null).order('occurred_on', { ascending: false }).order('created_at', { ascending: false }).limit(6)),
  ]);
  return { p, prev, now, before, items, next, months, moves };
}

/** Régua do mês: cada dia com os compromissos que vencem nele. */
function ruler(p, items) {
  const t = today(), last = Number(monthEnd(p.from).slice(8));
  const days = Array.from({ length: last }, (_, i) => {
    const date = addDays(p.from, i), list = items.filter((c) => c.due_date === date);
    const kinds = list.map((c) => (c.kind === 'income' ? 'income' : c.status));
    const label = `Dia ${i + 1}${date === t ? ', hoje' : ''}: ${list.length ? plural(list.length, 'compromisso', 'compromissos') : 'livre'}`;
    return html`<button type="button" class="tick ${date === t ? 'today' : ''} ${date < t ? 'past' : ''}" data-action="day" data-date="${date}" aria-label="${label}" title="${label}">
      <span class="marks">${kinds.slice(0, 4).map((k) => html`<i class="mark-${k}"></i>`)}${kinds.length > 4 && html`<em>+${kinds.length - 4}</em>`}</span><span class="stem"></span><b>${i + 1}</b></button>`;
  });
  return html`<section class="card ruler-card"><div class="card-head"><h2>O mês dia a dia</h2>
    <div class="legend status-legend"><span><i class="mark-paid"></i>Paga</span><span><i class="mark-pending"></i>A pagar</span><span><i class="mark-overdue"></i>Atrasada</span><span><i class="mark-income"></i>Receita</span></div></div>
    <div class="ruler" style="--days:${last}">${days}</div></section>`;
}

const tile = (name, value, note, iconName, href, tone = '') => html`<a class="tile ${tone}" href="${href}"><span class="tile-name">${icon(iconName)}${name}</span><strong>${money(value)}</strong><small>${note}</small></a>`;

function compareRow(name, now, before, upIsGood) {
  const diff = now - before, pct = before ? Math.round((diff / Math.abs(before)) * 100) : null;
  const tone = Math.abs(diff) < 0.005 ? '' : (diff > 0) === upIsGood ? 'good' : 'bad';
  return html`<tr><th scope="row">${name}</th><td class="num">${money(before)}</td><td class="num">${money(now)}</td><td class="num ${tone}">${diff > 0 ? '+' : ''}${money(diff)}${pct != null && html` <small>(${diff > 0 ? '+' : ''}${pct}%)</small>`}</td></tr>`;
}

function draw({ p, prev, now, before, items, next, moves }) {
  const available = Number(now.bank_balance) + Number(now.cash_balance);
  const bills = next.filter((c) => c.kind === 'expense');
  const invoices = next.filter((c) => c.ref_type === 'invoice'), loans = next.filter((c) => c.ref_type === 'loan');
  const owed = Number(now.pending_total) + sum(bills.filter((c) => c.status === 'overdue' && (c.due_date < p.from || c.due_date > p.to)), (c) => c.remaining);
  const q = `de=${p.from}&ate=${p.to}`;
  const first = !store.accounts.length;
  return html`
    <div class="page-tools">${periodBar()}</div>
    ${first && html`<section class="card welcome"><h2>Comece pelo dinheiro que você já tem</h2><p>Cadastre suas contas bancárias, carteiras e dinheiro em espécie com o saldo de hoje. Depois, lance as contas a pagar.</p>
      <div class="actions"><a class="btn btn-primary" href="#/saldos">Cadastrar uma conta</a><a class="btn" href="#/notificacoes">Ativar avisos de vencimento</a></div></section>`}
    <section class="balance noir">
      <div class="balance-main"><span>Total disponível</span><strong>${money(available)}</strong>
        <p>${owed > 0 ? html`Se você pagar tudo que falta, sobram <b class="${available - owed < 0 ? 'neg' : ''}">${money(available - owed)}</b>.` : 'Nada pendente neste período.'}</p></div>
      <dl><div><dt>${icon('bank')}Contas bancárias</dt><dd>${money(now.bank_balance)}</dd></div><div><dt>${icon('cash')}Dinheiro</dt><dd>${money(now.cash_balance)}</dd></div></dl>
    </section>
    ${p.mode === 'month' && ruler(p, items)}
    <section class="tiles" aria-label="Resumo do período">
      ${tile('Atrasadas', now.overdue_total, now.overdue_count ? plural(now.overdue_count, 'conta, de qualquer mês', 'contas, de qualquer mês') : 'Nenhuma conta atrasada', 'alert', '#/contas?situacao=overdue', now.overdue_count ? 'tile-alert' : '')}
      ${tile('A pagar', now.pending_total, plural(now.pending_count, 'pendente', 'pendentes'), 'clock', `#/contas?situacao=pending&${q}`)}
      ${tile('Já pago', now.paid_total, plural(now.paid_count, 'conta paga', 'contas pagas'), 'check', `#/contas?situacao=paid&${q}`)}
      ${tile('Receitas', now.income, `${money(now.income_received)} já recebidos`, 'income', `#/receitas?${q}`)}
      ${tile('Despesas', now.expense, `Resultado: ${money(now.income - now.expense)}`, 'expense', '#/relatorios')}
    </section>
    <div class="cols">
      <section class="card"><div class="card-head"><h2>Próximos vencimentos</h2><a href="#/calendario">Ver calendário</a></div>
        ${bills.length ? html`<ul class="rows">${bills.slice(0, 7).map(commitmentRow)}</ul>${bills.length > 7 && html`<p class="more">Mais ${bills.length - 7} nos próximos 30 dias.</p>`}` : empty('check', 'Tudo em dia', 'Nenhuma conta vence nos próximos 30 dias.')}</section>
      <div class="stack">
        <section class="card"><div class="card-head"><h2>Cartões</h2><a href="#/cartoes">Ver faturas</a></div>
          ${store.cards.filter((c) => !c.is_archived).length ? html`<ul class="mini">${store.cards.filter((c) => !c.is_archived).map((c) => { const inv = invoices.find((i) => i.card_id === c.id); return html`<li><a href="#/cartoes/${c.id}"><i class="swatch" style="background:${c.color}"></i><span><strong>${c.name}</strong><small>${inv ? `Fatura ${money(inv.remaining)}, vence ${fmtDate(inv.due_date)}` : 'Sem fatura nos próximos 30 dias'}</small></span><b>${money(c.available_limit)}<small>de limite livre</small></b></a>${meter(c.used_limit, c.credit_limit, `${money(c.used_limit)} usados de ${money(c.credit_limit)}`)}</li>`; })}</ul>` : html`<p class="hint">Nenhum cartão cadastrado.</p>`}</section>
        <section class="card"><div class="card-head"><h2>Parcelas de financiamentos</h2><a href="#/financiamentos">Ver todos</a></div>
          ${loans.length ? html`<ul class="rows">${loans.slice(0, 4).map(commitmentRow)}</ul>` : html`<p class="hint">Nenhuma parcela nos próximos 30 dias.</p>`}</section>
      </div>
    </div>
    <div class="cols">
      <section class="card"><h2>Receitas e despesas em 6 meses</h2><div data-chart></div></section>
      <section class="card"><h2>Despesas por categoria</h2>${now.by_category.length ? hbars(now.by_category) : html`<p class="hint">Nenhuma despesa neste período.</p>`}</section>
    </div>
    <div class="cols">
      <section class="card"><h2>Comparação com ${prev.label.toLowerCase()}</h2><div class="table-wrap"><table><thead><tr><th></th><th class="num">Antes</th><th class="num">Agora</th><th class="num">Diferença</th></tr></thead><tbody>
        ${compareRow('Receitas', +now.income, +before.income, true)}${compareRow('Despesas', +now.expense, +before.expense, false)}${compareRow('Resultado', now.income - now.expense, before.income - before.expense, true)}</tbody></table></div></section>
      <section class="card"><div class="card-head"><h2>Últimas movimentações</h2><a href="#/saldos">Ver extrato</a></div>${moves.length ? html`<ul class="rows">${moves.map((m) => movementRow(m))}</ul>` : html`<p class="hint">Os pagamentos e recebimentos aparecem aqui.</p>`}</section>
    </div>`;
}

export function render(root, param) {
  if (/^\d{4}-\d\d$/.test(param || '')) setMonth(`${param}-01`);
  let data;
  const show = async () => {
    data = await load(root, fetchAll, draw);
    const el = root.querySelector('[data-chart]');
    if (data && el) chart(el, { type: 'bars', label: `Receitas e despesas até ${monthYear(data.months.at(-1).month)}`, labels: data.months.map((m) => monthShort(m.month)),
      series: [{ name: 'Receitas', slot: 3, values: data.months.map((m) => +m.income) }, { name: 'Despesas', slot: 2, values: data.months.map((m) => +m.expense) }] });
  };
  bindPeriod(root, show);
  bindActions(root, { ...payAction, day: ({ date }) => showDay(date, data.items.filter((c) => c.due_date === date)) });
  show();
}
