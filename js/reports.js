// Relatórios do período, com exportação em CSV e PDF.
import { sb, run, runAll, rpc } from './supabase.js';
import { html, money, sum, today, fmtDate, monthShort, monthName, addMonths, monthStart, METHOD_NAMES, LOAN_TYPES, download, toCsv, fmtDateTime } from './utils.js';
import { icon, load, bindActions, toast, methodName } from './ui.js';
import { chart, hbars } from './charts.js';
import { period, periodBar, bindPeriod, periodLabel } from './period.js';
import { category, card } from './store.js';

async function fetchAll() {
  const p = { ...period() }, year = Number(p.to.slice(0, 4));
  // Um mês isolado não forma evolução: os gráficos mostram os 6 meses até ele.
  const from = p.mode === 'month' ? addMonths(p.from, -5) : p.from;
  const [monthly, now, trend, thisYear, lastYear, overdue, loans] = await Promise.all([
    rpc('report_monthly', { p_from: from, p_to: p.to }), rpc('report_summary', { p_from: p.from, p_to: p.to }), rpc('report_summary', { p_from: from, p_to: p.to }),
    rpc('report_monthly', { p_from: `${year}-01-01`, p_to: `${year}-12-31` }), rpc('report_monthly', { p_from: `${year - 1}-01-01`, p_to: `${year - 1}-12-31` }),
    run(sb.from('v_commitments').select('*').eq('status', 'overdue').eq('kind', 'expense').order('due_date').limit(1000)), run(sb.from('v_loans').select('*').eq('is_archived', false).order('name'))]);
  const inPeriod = monthly.filter((m) => m.month >= monthStart(p.from));
  return { p, year, monthly, inPeriod, now, balance: trend.balance, thisYear, lastYear, overdue, loans };
}
const none = (text) => html`<p class="hint">${text}</p>`;
const block = (title, body) => html`<section class="card"><h2>${title}</h2>${body}</section>`;

function draw(d) {
  const income = sum(d.inPeriod, (m) => m.income), expense = sum(d.inPeriod, (m) => m.expense);
  const methods = d.now.by_method.map((m) => ({ ...m, name: METHOD_NAMES[m.method] }));
  const y = (list) => [sum(list, (m) => m.income), sum(list, (m) => m.expense)];
  const [i1, e1] = y(d.thisYear), [i0, e0] = y(d.lastYear);
  return html`<section class="toolbar"><div class="page-tools">${periodBar()}<div class="actions"><button type="button" class="btn" data-action="csv">${icon('download')}CSV</button><button type="button" class="btn btn-primary" data-action="pdf">${icon('download')}PDF</button></div></div>
    <p class="hint">Valores pela data de vencimento, incluindo o que ainda não foi pago. Compras no cartão contam no mês da fatura.</p></section>
    <section class="tiles three"><div class="tile"><span class="tile-name">${icon('income')}Receitas</span><strong>${money(income)}</strong></div><div class="tile"><span class="tile-name">${icon('expense')}Despesas</span><strong>${money(expense)}</strong></div><div class="tile"><span class="tile-name">${icon('chart')}Resultado</span><strong class="${income - expense < 0 ? 'neg' : ''}">${money(income - expense)}</strong></div></section>
    <div class="cols">${block('Receitas e despesas por mês', html`<div data-chart="monthly"></div>`)}${block('Evolução do saldo', d.balance.length ? html`<div data-chart="balance"></div>` : none('O período ainda não começou.'))}</div>
    <div class="cols">${block('Despesas por categoria', d.now.by_category.length ? hbars(d.now.by_category, { max: 20 }) : none('Nenhuma despesa no período.'))}
      <div class="stack">${block('Gastos por forma de pagamento', methods.length ? hbars(methods, { max: 20 }) : none('Nenhuma despesa no período.'))}${block('Gastos por cartão', d.now.by_card.length ? hbars(d.now.by_card, { max: 20 }) : none('Nenhuma compra no cartão no período.'))}</div></div>
    ${block(`Despesas: ${d.year} comparado a ${d.year - 1}`, html`<div data-chart="years"></div><div class="table-wrap"><table><thead><tr><th></th><th class="num">${d.year - 1}</th><th class="num">${d.year}</th></tr></thead><tbody><tr><th scope="row">Receitas</th><td class="num">${money(i0)}</td><td class="num">${money(i1)}</td></tr><tr><th scope="row">Despesas</th><td class="num">${money(e0)}</td><td class="num">${money(e1)}</td></tr><tr><th scope="row">Resultado</th><td class="num">${money(i0 - e0)}</td><td class="num">${money(i1 - e1)}</td></tr></tbody></table></div>`)}
    <div class="cols">${block('Contas atrasadas', d.overdue.length ? html`<div class="table-wrap"><table><thead><tr><th>Conta</th><th>Vencimento</th><th class="num">Valor</th></tr></thead><tbody>${d.overdue.map((c) => html`<tr><td>${c.title}</td><td>${fmtDate(c.due_date)}</td><td class="num">${money(c.remaining)}</td></tr>`)}</tbody><tfoot><tr><th colspan="2">Total</th><td class="num">${money(sum(d.overdue, (c) => c.remaining))}</td></tr></tfoot></table></div>` : none('Nenhuma conta atrasada.'))}
      ${block('Financiamentos', d.loans.length ? html`<div class="table-wrap"><table><thead><tr><th>Contrato</th><th>Parcelas</th><th class="num">Pago</th><th class="num">Falta</th></tr></thead><tbody>${d.loans.map((l) => html`<tr><td>${l.name}<br><small>${LOAN_TYPES[l.type]}</small></td><td>${l.paid_count} de ${l.total_installments}</td><td class="num">${money(l.paid_total)}</td><td class="num">${money(l.remaining_total)}</td></tr>`)}</tbody></table></div>` : none('Nenhum financiamento ativo.'))}</div>`;
}

const script = (src) => new Promise((ok, no) => { if (document.querySelector(`script[src="${src}"]`)) return ok(); const s = Object.assign(document.createElement('script'), { src, onload: ok, onerror: () => { s.remove(); no(Object.assign(new Error('Não foi possível carregar o gerador de PDF.'), { friendly: true })); } }); document.head.append(s); });

async function pdf(d) {
  await script('js/vendor/jspdf.js'); await script('js/vendor/jspdf-autotable.js'); // só baixa quando usa
  const doc = new window.jspdf.jsPDF(), ink = [70, 66, 40], label = periodLabel(d.p);
  const income = sum(d.inPeriod, (m) => m.income), expense = sum(d.inPeriod, (m) => m.expense);
  const logo = await fetch('assets/icons/icon-192.png').then((r) => r.arrayBuffer()).catch(() => null);
  if (logo) doc.addImage(new Uint8Array(logo), 'PNG', 14, 10, 20, 20);
  doc.setFontSize(16).setTextColor(...ink).text('Controle Sophia e Caio', 38, 19);
  doc.setFontSize(10).setTextColor(90).text(`Relatório financeiro: ${label}`, 38, 25);
  let y = 38;
  const table = (title, head, body, right = [head.length - 1]) => {
    if (!body.length) return;
    if (y > 250) { doc.addPage(); y = 18; }
    doc.setFontSize(12).setTextColor(...ink).text(title, 14, y);
    doc.autoTable({ startY: y + 3, head: [head], body, theme: 'plain', styles: { fontSize: 9, cellPadding: 1.8, lineColor: [225, 217, 200], lineWidth: { bottom: 0.1 } }, headStyles: { textColor: ink, fontStyle: 'bold' }, didParseCell: (c) => { if (right.includes(c.column.index)) c.cell.styles.halign = 'right'; } });
    y = doc.lastAutoTable.finalY + 11;
  };
  table('Resumo', ['', 'Valor'], [['Receitas', money(income)], ['Despesas', money(expense)], ['Resultado', money(income - expense)]]);
  table('Receitas e despesas por mês', ['Mês', 'Receitas', 'Despesas', 'Resultado'], d.inPeriod.map((m) => [monthShort(m.month), money(m.income), money(m.expense), money(m.income - m.expense)]), [1, 2, 3]);
  table('Saldo no fim de cada mês', ['Mês', 'Saldo'], d.now.balance.map((b) => [monthShort(b.month), money(b.total)]));
  const share = (list, name) => list.map((c) => [name(c), String(c.count), money(c.total)]);
  table('Despesas por categoria', ['Categoria', 'Itens', 'Total'], share(d.now.by_category, (c) => c.name), [1, 2]);
  table('Gastos por forma de pagamento', ['Forma', 'Itens', 'Total'], share(d.now.by_method, (c) => METHOD_NAMES[c.method]), [1, 2]);
  table('Gastos por cartão', ['Cartão', 'Itens', 'Total'], share(d.now.by_card, (c) => c.name), [1, 2]);
  table('Contas atrasadas hoje', ['Conta', 'Vencimento', 'Valor'], d.overdue.map((c) => [c.title, fmtDate(c.due_date), money(c.remaining)]));
  table('Financiamentos', ['Contrato', 'Parcelas', 'Pago', 'Falta'], d.loans.map((l) => [l.name, `${l.paid_count} de ${l.total_installments}`, money(l.paid_total), money(l.remaining_total)]), [2, 3]);
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) { doc.setPage(i); doc.setFontSize(8).setTextColor(120).text(`Gerado em ${fmtDateTime(new Date())}`, 14, 290); doc.text(`Página ${i} de ${pages}`, 196, 290, { align: 'right' }); }
  download(`relatorio-${d.p.from}-a-${d.p.to}.pdf`, doc.output('blob'));
  toast('PDF gerado.');
}
async function csv(d) {
  const rows = await runAll(() => sb.from('v_entries').select('*').gte('entry_date', d.p.from).lte('entry_date', d.p.to).order('entry_date').order('ref_id').order('description'));
  if (!rows.length) return toast('Não há lançamentos no período.', 'error');
  download(`lancamentos-${d.p.from}-a-${d.p.to}.csv`, toCsv(['Data', 'Tipo', 'Descrição', 'Categoria', 'Forma', 'Cartão', 'Situação', 'Valor'],
    rows.map((r) => [fmtDate(r.entry_date), r.kind === 'income' ? 'Receita' : 'Despesa', r.description, category(r.category_id)?.name, methodName(r.payment_method), card(r.card_id)?.name, r.status === 'paid' ? (r.kind === 'income' ? 'Recebida' : 'Paga') : r.entry_date < today() ? 'Atrasada' : 'Pendente', +r.amount])), 'text/csv;charset=utf-8');
}

export function render(root) {
  let data;
  const show = async () => {
    data = await load(root, fetchAll, draw);
    const at = (name) => root.querySelector(`[data-chart=${name}]`);
    if (!data || !at('monthly')) return;
    chart(at('monthly'), { type: 'bars', label: 'Receitas e despesas por mês', labels: data.monthly.map((m) => monthShort(m.month)), series: [{ name: 'Receitas', slot: 3, values: data.monthly.map((m) => +m.income) }, { name: 'Despesas', slot: 2, values: data.monthly.map((m) => +m.expense) }] });
    if (at('balance')) chart(at('balance'), { type: 'line', label: 'Saldo no fim de cada mês', labels: data.balance.map((b) => monthShort(b.month)), series: [{ name: 'Saldo', slot: 1, values: data.balance.map((b) => +b.total) }] });
    chart(at('years'), { type: 'bars', label: `Despesas de ${data.year} e ${data.year - 1}`, labels: data.thisYear.map((m) => monthName(m.month).slice(0, 3)), series: [{ name: String(data.year - 1), slot: 1, values: data.lastYear.map((m) => +m.expense) }, { name: String(data.year), slot: 2, values: data.thisYear.map((m) => +m.expense) }] });
  };
  bindPeriod(root, show);
  bindActions(root, { csv: () => csv(data), pdf: () => pdf(data) });
  show();
}
