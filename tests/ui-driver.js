// Auxiliar dos testes de interface: preenche e envia os formulários reais da tela.
window.ui = (() => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (fn, what, ms = 6000) => { const end = Date.now() + ms; for (;;) { const v = fn(); if (v) return v; if (Date.now() > end) throw new Error(`Tempo esgotado: ${what}. Avisos: ${toasts()}`); await wait(40); } };
  const toasts = () => [...document.querySelectorAll('.toast')].map((t) => t.textContent).join(' | ');
  const scope = () => [...document.querySelectorAll('dialog[open]')].at(-1) || document;
  const visible = (e) => e.offsetParent !== null || e.closest('dialog[open]');
  const click = async (text, root) => { const b = await until(() => [...(root || scope()).querySelectorAll('button, a, summary')].find((x) => visible(x) && !x.disabled && (x.textContent.trim() === text || x.getAttribute('aria-label') === text || x.textContent.trim().startsWith(text))), `botão "${text}"`); b.click(); await wait(60); return b; };
  const fill = async (values) => { const form = await until(() => scope().querySelector('form'), 'formulário'); for (const [k, v] of Object.entries(values)) { const el = form.elements[k]; if (!el) throw new Error(`campo ${k}`); if (el.type === 'checkbox') el.checked = v; else if (el.tagName === 'SELECT') { const o = [...el.options].find((x) => x.value === v || x.textContent === v); if (!o) throw new Error(`opção ${v} em ${k}`); el.value = o.value; } else el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); } return form; };
  const submit = async (values, ok) => { document.querySelectorAll('.toast').forEach((t) => t.remove()); const form = await fill(values); form.requestSubmit(); if (ok) await until(() => toasts().includes(ok), `aviso "${ok}"; erros: ${[...form.querySelectorAll('.field-error')].map((e) => e.textContent).filter(Boolean)}`); await wait(250); };
  const go = async (hash) => { location.hash = hash; await wait(50); await until(() => !document.querySelector('.loading') && document.querySelector('.page')?.children.length, hash); await wait(120); };
  const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const text = () => document.querySelector('#conteudo').innerText;
  return { wait, until, toasts, click, fill, submit, go, day, text };
})();
