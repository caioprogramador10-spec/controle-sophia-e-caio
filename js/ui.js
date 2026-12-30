// Componentes de interface: avisos, janelas, formulários e ações.
import { html, raw, money, parseMoney, METHOD_NAMES } from './utils.js';
import { iconSvg } from './icons.js';

export const icon = (name) => raw(iconSvg(name));

// ---------- Avisos ----------
export function toast(message, type = 'ok') {
  const box = document.getElementById('toasts');
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.innerHTML = html`${icon(type === 'error' ? 'alert' : 'check')}<span>${message}</span>`;
  box.append(el);
  // Reabrir o popover o coloca acima de qualquer janela aberta.
  if (box.matches(':popover-open')) box.hidePopover();
  box.showPopover();
  setTimeout(() => { el.remove(); if (!box.children.length && box.matches(':popover-open')) box.hidePopover(); }, type === 'error' ? 7000 : 3500);
}

// ---------- Ações: um único ponto trata clique, espera e erro ----------
export async function guard(button, fn) {
  if (button?.disabled) return;
  if (button) { button.disabled = true; button.classList.add('busy'); }
  try { return await fn(); } catch (e) {
    if (!e.friendly) console.error(e);
    toast(e.friendly ? e.message : 'Algo deu errado. Tente novamente.', 'error');
  } finally { if (button) { button.disabled = false; button.classList.remove('busy'); } }
}
/** Liga elementos com data-action="nome" às funções de `handlers`. */
export function bindActions(root, handlers) {
  root.addEventListener('click', (e) => {
    const el = e.target.closest('[data-action]');
    if (!el || !root.contains(el) || !handlers[el.dataset.action]) return;
    e.preventDefault();
    guard(el.tagName === 'BUTTON' ? el : null, () => handlers[el.dataset.action](el.dataset, el));
  });
}

// ---------- Janelas ----------
export function openModal({ title, body, className = '', onClose }) {
  const dialog = document.createElement('dialog');
  dialog.className = `modal ${className}`;
  dialog.setAttribute('aria-label', title);
  dialog.innerHTML = html`<div class="modal-head"><h2>${title}</h2><button type="button" class="icon-btn" data-close aria-label="Fechar">${icon('x')}</button></div><div class="modal-body">${body}</div>`;
  dialog.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) dialog.close(); });
  dialog.addEventListener('close', () => { dialog.remove(); onClose?.(); });
  document.body.append(dialog);
  dialog.tabIndex = -1;
  dialog.showModal();
  dialog.focus(); // sem isto o iPhone abre a janela com o botão Fechar contornado
  return dialog;
}
export const closeAllModals = () => document.querySelectorAll('dialog[open]').forEach((d) => d.close());

export function confirmDialog({ title, text, confirm = 'Confirmar', danger = false }) {
  return new Promise((resolve) => {
    let answer = false;
    const d = openModal({ title, className: 'modal-small', onClose: () => resolve(answer),
      body: html`<p>${text}</p><div class="form-actions"><button type="button" class="btn" data-close>Voltar</button><button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-yes>${confirm}</button></div>` });
    d.querySelector('[data-yes]').addEventListener('click', () => { answer = true; d.close(); });
  });
}

// ---------- Formulários ----------
const optionTags = (list, value) => list.map(([v, l]) => html`<option value="${v}" ${String(v) === String(value ?? '') ? 'selected' : ''}>${l}</option>`);

function control(f, value, values) {
  const attrs = raw(`id="f-${f.name}" name="${f.name}" ${f.required ? 'required' : ''} ${f.disabled ? 'disabled' : ''} aria-describedby="e-${f.name}"`);
  switch (f.type) {
    case 'select': return html`<select ${attrs}>${optionTags(typeof f.options === 'function' ? f.options(values) : f.options, value)}</select>`;
    case 'textarea': return html`<textarea ${attrs} rows="3" maxlength="${f.maxlength || 1000}">${value ?? ''}</textarea>`;
    case 'money': return html`<div class="money-input"><span>R$</span><input ${attrs} type="text" inputmode="${f.negative ? 'text' : 'numeric'}" data-money ${f.negative ? 'data-negative' : ''} autocomplete="off" placeholder="0,00" value="${value == null ? '' : formatTyped(value)}"></div>`;
    default: return html`<input ${attrs} type="${f.type || 'text'}" ${f.type === 'number' && raw(`inputmode="${f.step === 'any' ? 'decimal' : 'numeric'}"`)} value="${value ?? ''}" ${raw(['min', 'max', 'step', 'maxlength', 'minlength', 'placeholder', 'autocomplete'].filter((k) => f[k] != null).map((k) => `${k}="${String(f[k]).replace(/"/g, '&quot;')}"`).join(' '))}>`;
  }
}
const formatTyped = (n) => money(n).replace(/[^\d.,-]/g, '');

export function fieldsHtml(fields, values = {}) {
  return html`<div class="fields">${fields.map((f) => (f.type === 'checkbox'
    ? html`<label class="check ${f.half ? 'half' : ''}" data-field="${f.name}"><input type="checkbox" name="${f.name}" ${values[f.name] ? 'checked' : ''} ${f.disabled ? 'disabled' : ''}><span>${f.label}${f.help && html`<small>${f.help}</small>`}</span></label>`
    : html`<div class="field ${f.half ? 'half' : ''}" data-field="${f.name}"><label for="f-${f.name}">${f.label}${!f.required && f.type !== 'select' && html` <em>opcional</em>`}</label>
        ${control(f, values[f.name], values)}<small class="field-error" id="e-${f.name}"></small>${f.help && html`<small data-help>${typeof f.help === 'function' ? '' : f.help}</small>`}</div>`))}</div>`;
}
export function readForm(form, fields) {
  const out = {};
  for (const f of fields) {
    const el = form.elements[f.name];
    if (!el) continue;
    if (el.closest('[hidden]')) out[f.name] = null;
    else if (f.type === 'checkbox') out[f.name] = el.checked;
    else if (f.type === 'money') out[f.name] = parseMoney(el.value);
    else if (f.type === 'number') out[f.name] = el.value === '' ? null : Number(el.value);
    else out[f.name] = el.value.trim() === '' ? null : f.type === 'password' ? el.value : el.value.trim();
  }
  return out;
}
/** Prepara máscara, campos dependentes, validação e envio de um formulário. */
export function wireForm(form, fields, { onSubmit, validate }) {
  form.noValidate = true;
  const sync = () => {
    const v = readForm(form, fields);
    for (const f of fields) {
      const wrap = form.querySelector(`[data-field="${f.name}"]`);
      if (f.show) wrap.hidden = !f.show(v);
      if (typeof f.options === 'function') {
        const el = form.elements[f.name], keep = el.value;
        el.innerHTML = html`${optionTags(f.options(v), keep)}`;
      }
      if (typeof f.help === 'function') wrap.querySelector('[data-help]').textContent = f.help(v) || '';
    }
  };
  const showError = (name, message) => {
    const el = form.elements[name];
    el?.setAttribute('aria-invalid', message ? 'true' : 'false');
    const box = form.querySelector(`#e-${name}`);
    if (box) box.textContent = message || '';
  };
  form.addEventListener('input', (e) => {
    const el = e.target;
    if (el.dataset.money !== undefined) {
      const minus = el.dataset.negative !== undefined && el.value.includes('-');
      const digits = el.value.replace(/\D/g, '').slice(0, 13);
      el.value = (minus ? '-' : '') + (digits ? formatTyped(Number(digits) / 100) : '');
    }
    if (el.name) showError(el.name, '');
    sync();
  });
  sync();
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const values = readForm(form, fields);
    const errors = {};
    for (const f of fields) {
      const el = form.elements[f.name];
      if (!el || el.disabled || el.closest('[hidden]') || f.type === 'checkbox') continue;
      const v = values[f.name];
      if (f.required && v == null) errors[f.name] = f.type === 'select' ? 'Escolha uma opção.' : 'Preencha este campo.';
      else if (f.type === 'money' && v != null && v <= 0 && !f.negative && !f.zero) errors[f.name] = 'Informe um valor maior que zero.';
      else if (el.validity.rangeUnderflow || el.validity.rangeOverflow) errors[f.name] = f.type === 'date' ? 'Data fora do permitido.' : `Informe um número entre ${f.min ?? 0} e ${f.max ?? '∞'}.`;
      else if (el.validity.stepMismatch) errors[f.name] = 'Informe um número inteiro.';
      else if (el.validity.badInput) errors[f.name] = 'Valor inválido.';
      else if (el.validity.typeMismatch) errors[f.name] = 'E-mail inválido.';
      else if (el.validity.tooShort) errors[f.name] = `Use pelo menos ${f.minlength} caracteres.`;
    }
    Object.assign(errors, validate?.(values));
    fields.forEach((f) => showError(f.name, errors[f.name]));
    const first = fields.find((f) => errors[f.name]);
    if (first) return form.elements[first.name].focus();
    guard(form.querySelector('[type="submit"]'), () => onSubmit(values));
  });
}
export function formModal({ title, fields, values = {}, submit = 'Salvar', intro, validate, onSubmit }) {
  const d = openModal({ title, body: html`${intro && html`<p class="intro">${intro}</p>`}<form>${fieldsHtml(fields, values)}<div class="form-actions"><button type="button" class="btn" data-close>Voltar</button><button type="submit" class="btn btn-primary">${submit}</button></div></form>` });
  wireForm(d.querySelector('form'), fields, { validate, onSubmit: async (v) => { await onSubmit(v); d.close(); } });
  const first = d.querySelector('form').elements[0];
  if (first && matchMedia('(pointer: fine)').matches) first.focus();
  return d;
}

// ---------- Pedaços de página ----------
const STATUS = { paid: ['check', 'Paga'], received: ['check', 'Recebida'], pending: ['clock', 'Pendente'], overdue: ['alert', 'Atrasada'], cancelled: ['ban', 'Cancelada'], open: ['clock', 'Aberta'], closed: ['receipt', 'Fechada'], future: ['calendar', 'Futura'] };
export const badge = (status, label) => html`<span class="badge badge-${status}">${icon(STATUS[status][0])}${label || STATUS[status][1]}</span>`;
export const empty = (iconName, title, text, action) => html`<div class="empty">${icon(iconName)}<h3>${title}</h3><p>${text}</p>${action}</div>`;
export const loading = () => html`<div class="loading" role="status"><span></span>Carregando…</div>`;
export const meter = (value, max, label, warn = 0.8) => { const p = max > 0 ? Math.min(value / max, 1) : 0; return html`<div class="meter ${p >= 1 ? 'full' : p >= warn ? 'high' : ''}" role="img" aria-label="${label}"><span style="width:${(p * 100).toFixed(1)}%"></span></div>`; };
export const facts = (pairs) => html`<dl class="facts">${pairs.filter(([, v]) => v != null && v !== '' && v !== false).map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>`;
export const methodName = (m) => METHOD_NAMES[m || 'none'];

/** Mostra "Carregando", busca e desenha. Ignora respostas de telas que já saíram. */
export async function load(root, fetcher, draw) {
  if (!root.innerHTML) root.innerHTML = loading();
  try {
    const data = await fetcher();
    if (root.isConnected) root.innerHTML = draw(data);
    return data;
  } catch (e) {
    if (!e.friendly) console.error(e);
    if (root.isConnected) {
      root.innerHTML = empty('alert', 'Não foi possível carregar', e.friendly ? e.message : 'Ocorreu um erro inesperado.', html`<button type="button" class="btn" data-retry>Tentar de novo</button>`);
      root.querySelector('[data-retry]').addEventListener('click', () => { root.innerHTML = ''; load(root, fetcher, draw); });
    }
  }
}

export function applyTheme(theme) {
  try { localStorage.setItem('tema', theme); } catch { /* sem armazenamento local */ }
  const dark = theme === 'dark' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}

