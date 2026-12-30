// Gráficos em SVG, sem biblioteca. Todos têm legenda, dica ao passar/tocar e tabela.
import { html, escapeHtml, money, moneyShort } from './utils.js';

const observer = new ResizeObserver((entries) => entries.forEach(({ target }) => target._draw?.()));
let tip;
function showTip(x, y, title, rows) {
  tip ??= document.body.appendChild(Object.assign(document.createElement('div'), { className: 'chart-tip' }));
  tip.innerHTML = html`<strong>${title}</strong>${rows.map((r) => html`<span>${r.slot && html`<i style="background:var(--s${r.slot})"></i>`}${r.name}<b>${money(r.value)}</b></span>`)}`;
  tip.hidden = false;
  const w = tip.offsetWidth, h = tip.offsetHeight;
  tip.style.left = `${Math.max(8, Math.min(x + 14, innerWidth - w - 8))}px`;
  tip.style.top = `${y - h - 12 < 8 ? y + 18 : y - h - 12}px`;
}
const hideTip = () => { if (tip) tip.hidden = true; };
addEventListener('hashchange', hideTip); addEventListener('scroll', hideTip, true);

function ticks(min, max) {
  const span = max - min || 1, rough = span / 4, mag = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= rough);
  const out = [];
  for (let v = Math.floor(min / step) * step; v < max + step * 0.999; v += step) out.push(Math.round(v * 100) / 100);
  return out;
}
const legend = (series) => (series.length > 1 ? html`<div class="legend">${series.map((s) => html`<span><i style="background:var(--s${s.slot})"></i>${s.name}</span>`)}</div>` : '');
const table = (labels, series) => html`<details class="chart-table"><summary>Ver em tabela</summary><div class="table-wrap"><table><thead><tr><th>Período</th>${series.map((s) => html`<th class="num">${s.name}</th>`)}</tr></thead><tbody>${labels.map((l, i) => html`<tr><td>${l}</td>${series.map((s) => html`<td class="num">${s.values[i] == null ? '' : money(s.values[i])}</td>`)}</tr>`)}</tbody></table></div></details>`;

/** type: 'bars' (colunas agrupadas) ou 'line'. series: [{name, slot, values}] */
export function chart(el, { type, labels, series, label }) {
  el.innerHTML = html`${legend(series)}<div class="plot"></div>${table(labels, series)}`;
  const plot = el.querySelector('.plot'), H = 230, top = 12, bottom = 26;
  const all = series.flatMap((s) => s.values).filter((v) => v != null);
  const scale = ticks(Math.min(0, ...all), Math.max(0, ...all) || 100);
  const lo = scale[0], hi = scale.at(-1), y = (v) => top + (H - top - bottom) * (1 - (v - lo) / (hi - lo));
  plot._draw = () => {
    const W = plot.clientWidth;
    if (!W) return;
    const left = 46, band = (W - left - 6) / labels.length, x = (i) => left + band * (i + 0.5);
    let s = scale.map((t) => `<line class="${t === 0 ? 'axis' : 'grid'}" x1="${left}" x2="${W}" y1="${y(t)}" y2="${y(t)}"/><text x="${left - 8}" y="${y(t) + 4}" text-anchor="end">${moneyShort(t)}</text>`).join('');
    const every = Math.ceil(52 / band);
    s += labels.map((l, i) => (i % every ? '' : `<text x="${x(i)}" y="${H - 6}" text-anchor="middle">${escapeHtml(l)}</text>`)).join('');
    s += `<rect class="hover" y="${top}" height="${H - top - bottom}" width="${band}" visibility="hidden"/>`;
    if (type === 'bars') {
      const w = Math.min(24, (band * 0.7 - 2 * (series.length - 1)) / series.length), total = w * series.length + 2 * (series.length - 1);
      series.forEach((q, k) => q.values.forEach((v, i) => {
        if (!v) return;
        const h = Math.max(1, Math.abs(y(v) - y(0))), x0 = x(i) - total / 2 + k * (w + 2), r = Math.min(4, w / 2, h), y1 = y(v), y0 = y(0);
        s += v > 0 ? `<path fill="var(--s${q.slot})" d="M${x0} ${y0}V${y1 + r}q0-${r} ${r}-${r}h${w - 2 * r}q${r} 0 ${r} ${r}V${y0}z"/>`
          : `<path fill="var(--s${q.slot})" d="M${x0} ${y0}V${y1 - r}q0 ${r} ${r} ${r}h${w - 2 * r}q${r} 0 ${r}-${r}V${y0}z"/>`;
      }));
    } else {
      series.forEach((q) => {
        const pts = q.values.map((v, i) => (v == null ? null : [x(i), y(v)])).filter(Boolean);
        if (!pts.length) return;
        const d = pts.map((p) => p.join(' ')).join('L'), end = pts.at(-1);
        if (series.length === 1) s += `<path fill="var(--s${q.slot})" opacity=".1" d="M${pts[0][0]} ${y(0)}L${d}L${end[0]} ${y(0)}z"/>`;
        s += `<path fill="none" stroke="var(--s${q.slot})" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" d="M${d}"/><circle class="dot" cx="${end[0]}" cy="${end[1]}" r="5" fill="var(--s${q.slot})"/>`;
      });
    }
    plot.innerHTML = `<svg width="${W}" height="${H}" role="img" aria-label="${escapeHtml(label)}">${s}</svg>`;
    const hover = plot.querySelector('.hover');
    const move = (e) => {
      const i = Math.floor((e.clientX - plot.getBoundingClientRect().left - left) / band);
      if (i < 0 || i >= labels.length) { hover.setAttribute('visibility', 'hidden'); return hideTip(); }
      hover.setAttribute('x', left + band * i); hover.setAttribute('visibility', 'visible');
      showTip(e.clientX, e.clientY, labels[i], series.filter((q) => q.values[i] != null).map((q) => ({ name: q.name, value: q.values[i], slot: series.length > 1 ? q.slot : 0 })));
    };
    plot.onpointermove = move; plot.onpointerdown = move;
    plot.onpointerleave = () => { hover.setAttribute('visibility', 'hidden'); hideTip(); };
  };
  observer.observe(plot);
  plot._draw();
}

/** Barras horizontais em HTML: nome, valor e participação. Uma só cor (é magnitude). */
export function hbars(items, { max = 8 } = {}) {
  const total = items.reduce((t, i) => t + Number(i.total), 0) || 1;
  const list = items.length > max ? [...items.slice(0, max - 1), { name: `Outras (${items.length - max + 1})`, total: items.slice(max - 1).reduce((t, i) => t + Number(i.total), 0) }] : items;
  const top = Math.max(...list.map((i) => Number(i.total)), 1);
  return html`<ul class="hbars">${list.map((i) => html`<li><span class="hbar-name">${i.name}</span><span class="hbar-value">${money(i.total)} <small>${Math.round((i.total / total) * 100)}%</small></span><span class="hbar-track"><span style="width:${((i.total / top) * 100).toFixed(1)}%"></span></span></li>`)}</ul>`;
}
