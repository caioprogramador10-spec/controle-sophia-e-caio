// Perfil, aparência, categorias, segurança e instalação.
import { sb, run } from './supabase.js';
import { html, newId } from './utils.js';
import { icon, bindActions, formModal, confirmDialog, toast, fieldsHtml, wireForm, applyTheme } from './ui.js';
import { CATEGORY_ICONS } from './icons.js';
import { store, category, changed } from './store.js';
import { updatePassword, updateEmail, signOut, newPassword, samePassword } from './auth.js';
import { removeThisDevice } from './notifications.js';
import { canInstall, install, isIOS, isStandalone } from './pwa.js';

const ZONES = [['America/Sao_Paulo', 'Brasília'], ['America/Noronha', 'Fernando de Noronha'], ['America/Manaus', 'Manaus'], ['America/Cuiaba', 'Cuiabá'], ['America/Campo_Grande', 'Campo Grande'], ['America/Porto_Velho', 'Porto Velho'], ['America/Boa_Vista', 'Boa Vista'], ['America/Rio_Branco', 'Rio Branco'], ['Europe/Lisbon', 'Lisboa']];
const PROFILE = [
  { name: 'full_name', label: 'Nome', required: true, maxlength: 120, autocomplete: 'name' }, { name: 'phone', label: 'Telefone', type: 'tel', maxlength: 30, half: true, autocomplete: 'tel' },
  { name: 'timezone', label: 'Fuso horário', type: 'select', required: true, half: true, options: ZONES }, { name: 'theme', label: 'Tema', type: 'select', required: true, options: [['system', 'Igual ao do aparelho'], ['light', 'Claro'], ['dark', 'Escuro']] }];

const ICON_LABELS = { tag: 'Etiqueta', home: 'Casa', building: 'Prédio', droplet: 'Gota', zap: 'Raio', flame: 'Chama', wifi: 'Wi-Fi', phone: 'Celular', repeat: 'Repetição', book: 'Livro', shield: 'Escudo', landmark: 'Governo', utensils: 'Talheres', bag: 'Sacola', car: 'Carro', heart: 'Coração', smile: 'Sorriso', contract: 'Contrato', wallet: 'Carteira', briefcase: 'Maleta', 'trending-up': 'Gráfico', piggy: 'Cofrinho', cash: 'Dinheiro' };
function editCategory(c) {
  const id = c?.id || newId();
  formModal({
    title: c ? 'Editar categoria' : 'Nova categoria', values: { kind: 'expense', icon: 'tag', ...c },
    fields: [{ name: 'name', label: 'Nome', required: true, maxlength: 60 }, ...(c ? [] : [{ name: 'kind', label: 'Usada em', type: 'select', required: true, half: true, options: [['expense', 'Despesas'], ['income', 'Receitas']] }]), { name: 'icon', label: 'Ícone', type: 'select', required: true, half: true, options: CATEGORY_ICONS.map((i) => [i, ICON_LABELS[i]]) }],
    onSubmit: async (v) => { await run(c ? sb.from('categories').update(v).eq('id', id) : sb.from('categories').insert({ id, ...v })); toast('Categoria salva.'); await changed('categories'); },
  });
}
const categoryList = (kind) => html`<ul class="categories">${store.categories.filter((c) => c.kind === kind).map((c) => html`<li class="${c.is_archived ? 'muted' : ''}">${icon(c.icon)}<button type="button" class="link" data-action="editCategory" data-id="${c.id}">${c.name}</button><button type="button" class="icon-btn" data-action="archiveCategory" data-id="${c.id}" aria-label="${c.is_archived ? 'Reativar' : 'Arquivar'} ${c.name}" title="${c.is_archived ? 'Reativar' : 'Arquivar'}">${icon(c.is_archived ? 'undo' : 'archive')}</button><button type="button" class="icon-btn" data-action="removeCategory" data-id="${c.id}" aria-label="Excluir ${c.name}" title="Excluir">${icon('trash')}</button></li>`)}</ul>`;

const installHelp = () => (isStandalone() ? html`<p class="ok-line">${icon('check')}O aplicativo já está instalado neste aparelho.</p>`
  : canInstall() ? html`<p>Abra como um aplicativo, com ícone próprio.</p><button type="button" class="btn btn-primary" data-action="install">${icon('download')}Instalar</button>`
    : isIOS() ? html`<p>No Safari, toque em Compartilhar e escolha "Adicionar à Tela de Início".</p>` : html`<p>No menu do Chrome ou do Edge, escolha "Instalar aplicativo". No Safari do Mac, use Arquivo e "Adicionar ao Dock".</p>`);

export function render(root) {
  root.innerHTML = html`<div class="cols"><div class="stack">
      <section class="card"><h2>Seus dados</h2><p class="hint">${store.user.email}</p><form data-profile>${fieldsHtml(PROFILE, store.profile)}<div class="form-actions"><button type="submit" class="btn btn-primary">Salvar</button></div></form></section>
      <section class="card"><h2>Acesso</h2><div class="actions"><button type="button" class="btn" data-action="password">Alterar senha</button><button type="button" class="btn" data-action="email">Alterar e-mail</button><button type="button" class="btn btn-danger-text" data-action="logout">${icon('logout')}Sair</button></div></section>
      <section class="card"><h2>Instalar o aplicativo</h2><div data-install>${installHelp()}</div></section></div>
    <section class="card"><div class="card-head"><h2>Categorias</h2><button type="button" class="btn btn-small" data-action="newCategory">${icon('plus')}Nova</button></div><h3>Despesas</h3>${categoryList('expense')}<h3>Receitas</h3>${categoryList('income')}</section></div>`;
  wireForm(root.querySelector('[data-profile]'), PROFILE, { onSubmit: async (v) => { await run(sb.from('profiles').update(v).eq('id', store.user.id)); applyTheme(v.theme); toast('Dados salvos.'); await changed('profile'); } });
  addEventListener('app:installable', () => { const el = root.querySelector('[data-install]'); if (root.isConnected && el) el.innerHTML = installHelp(); });
  bindActions(root, {
    newCategory: () => editCategory(null), editCategory: ({ id }) => editCategory(category(id)), install: async () => { if (await install()) toast('Aplicativo instalado.'); },
    archiveCategory: async ({ id }) => { await run(sb.from('categories').update({ is_archived: !category(id).is_archived }).eq('id', id)); await changed('categories'); },
    removeCategory: async ({ id }) => { if (!await confirmDialog({ title: 'Excluir categoria?', text: `"${category(id).name}" será excluída. Se estiver em uso, arquive-a.`, confirm: 'Excluir', danger: true })) return; await run(sb.from('categories').delete().eq('id', id)); toast('Categoria excluída.'); await changed('categories'); },
    password: () => formModal({ title: 'Alterar senha', fields: newPassword, validate: samePassword, onSubmit: async (v) => { await updatePassword(v.password); toast('Senha alterada.'); } }),
    email: () => formModal({ title: 'Alterar e-mail', intro: 'Enviaremos um link de confirmação. A troca só vale depois de confirmada.', fields: [{ name: 'email', label: 'Novo e-mail', type: 'email', required: true }], onSubmit: async (v) => { await updateEmail(v.email); toast('Confirme a troca pelo link enviado por e-mail.'); } }),
    logout: async () => { if (await confirmDialog({ title: 'Sair da conta?', text: 'Este aparelho deixará de receber avisos até você entrar de novo.', confirm: 'Sair' })) { await removeThisDevice(); await signOut(); } },
  });
}
