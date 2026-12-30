// Formatação, datas, textos fixos e montagem segura de HTML.

// ---------- HTML seguro ----------
// html`...` escapa tudo que é interpolado. Só outro html`` ou raw() entra sem escape.
class Safe { constructor(s) { this.s = s; } toString() { return this.s; } }
export const escapeHtml = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const raw = (s) => new Safe(s);
const part = (v) => (v == null || v === false ? '' : Array.isArray(v) ? v.map(part).join('') : v instanceof Safe ? v.s : escapeHtml(v));
export const html = (strings, ...values) => new Safe(strings.reduce((out, s, i) => out + part(values[i - 1]) + s));

// ---------- Dinheiro ----------
const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const BRL_SHORT = new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 });
export const money = (n) => BRL.format(Number(n) || 0);
export const moneyShort = (n) => BRL_SHORT.format(Number(n) || 0);
export const decimal = (n) => (Number(n) || 0).toFixed(2).replace('.', ',');
export const parseMoney = (s) => {
  const digits = String(s).replace(/\D/g, '');
  return digits ? (String(s).trim().startsWith('-') ? -1 : 1) * Number(digits) / 100 : null;
};
export const sum = (list, fn) => Math.round(list.reduce((t, x) => t + Number(fn(x) || 0), 0) * 100) / 100;

// ---------- Datas: sempre texto AAAA-MM-DD, sem conversão de fuso ----------
let timezone = 'America/Sao_Paulo';
export const setTimezone = (tz) => { timezone = tz; };
export const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const utc = (iso) => new Date(`${iso}T12:00:00Z`);
const iso = (d) => d.toISOString().slice(0, 10);
export const addDays = (d, n) => { const x = utc(d); x.setUTCDate(x.getUTCDate() + n); return iso(x); };
export const addMonths = (d, n) => { const [y, m] = d.split('-').map(Number); return iso(new Date(Date.UTC(y, m - 1 + n, 1, 12))); }; // 1º dia do mês
export const monthStart = (d) => `${d.slice(0, 7)}-01`;
export const monthEnd = (d) => addDays(addMonths(d, 1), -1);
export const daysBetween = (a, b) => Math.round((utc(b) - utc(a)) / 864e5);
export const weekday = (d) => utc(d).getUTCDay();
export const fmtDate = (d) => (d ? d.slice(0, 10).split('-').reverse().join('/') : '');
export const fmtDateTime = (ts) => new Intl.DateTimeFormat('pt-BR', { timeZone: timezone, dateStyle: 'short', timeStyle: 'short' }).format(new Date(ts)).replace(/\/(\d\d),/, '/20$1,');
const cap = (s) => s[0].toUpperCase() + s.slice(1);
export const monthName = (d) => cap(new Intl.DateTimeFormat('pt-BR', { month: 'long', timeZone: 'UTC' }).format(utc(monthStart(d))));
export const monthYear = (d) => `${monthName(d)} de ${d.slice(0, 4)}`;
export const monthShort = (d) => `${monthName(d).slice(0, 3)}/${d.slice(2, 4)}`;
export const dueText = (days) => (days === 0 ? 'vence hoje' : days === 1 ? 'vence amanhã' : days > 1 ? `vence em ${days} dias` : days === -1 ? 'venceu ontem' : `atrasada há ${-days} dias`);

// ---------- Textos dos códigos gravados no banco ----------
export const METHODS = { pix: 'Pix', debit: 'Cartão de débito', cash: 'Dinheiro', boleto: 'Boleto', transfer: 'Transferência', auto_debit: 'Débito automático', other: 'Outra' };
export const METHOD_NAMES = { ...METHODS, credit_card: 'Cartão de crédito', none: 'Não informada' };
export const ACCOUNT_TYPES = { bank: 'Conta bancária', digital_wallet: 'Carteira digital', cash: 'Dinheiro em espécie', pix: 'Carteira Pix', savings: 'Poupança' };
export const ACCOUNT_ICONS = { bank: 'bank', digital_wallet: 'phone', cash: 'cash', pix: 'pix', savings: 'piggy' };
export const LOAN_TYPES = { vehicle: 'Financiamento de veículo', real_estate: 'Financiamento imobiliário', loan: 'Empréstimo', consortium: 'Consórcio', other: 'Outro parcelamento' };
export const FREQUENCIES = { daily: 'Diária', weekly: 'Semanal', biweekly: 'Quinzenal', monthly: 'Mensal', bimonthly: 'Bimestral', quarterly: 'Trimestral', semiannual: 'Semestral', annual: 'Anual' };
export const options = (map, blank) => [...(blank ? [['', blank]] : []), ...Object.entries(map)];

export const newId = () => crypto.randomUUID();
export const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
export const debounce = (fn, ms = 250) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

export function download(name, content, type) {
  const url = URL.createObjectURL(content instanceof Blob ? content : new Blob([content], { type }));
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
// CSV para o Excel brasileiro: ponto e vírgula, vírgula decimal e acentos corretos.
// Textos que começam com = + - @ ganham apóstrofo, para não virarem fórmula.
export function toCsv(header, rows) {
  const cell = (v) => {
    const s = typeof v === 'number' ? decimal(v) : String(v ?? '').replace(/^[=+\-@\t\r]/, "'$&");
    return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '\ufeff' + [header, ...rows].map((r) => r.map(cell).join(';')).join('\r\n');
}
