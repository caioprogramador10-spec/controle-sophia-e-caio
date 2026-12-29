// Dados de apoio usados em várias telas (perfil, categorias, contas, cartões).
import { sb, run } from './supabase.js';
import { setTimezone } from './utils.js';

export const store = { user: null, profile: null, categories: [], accounts: [], cards: [] };

const LOADERS = {
  profile: () => run(sb.from('profiles').select('*').eq('id', store.user.id).single()),
  categories: () => run(sb.from('categories').select('*').order('name')),
  accounts: () => run(sb.from('v_accounts').select('*').order('created_at')),
  cards: () => run(sb.from('v_cards').select('*').order('created_at')),
};
export async function refresh(...names) {
  await Promise.all((names.length ? names : Object.keys(LOADERS)).map(async (n) => { store[n] = await LOADERS[n](); }));
  setTimezone(store.profile.timezone);
}
export function clearStore() { Object.assign(store, { user: null, profile: null, categories: [], accounts: [], cards: [] }); }

export const category = (id) => store.categories.find((c) => c.id === id);
export const account = (id) => store.accounts.find((a) => a.id === id);
export const card = (id) => store.cards.find((c) => c.id === id);
// Itens arquivados somem das escolhas, exceto o que já está selecionado.
const pick = (list, current) => list.filter((x) => !x.is_archived || x.id === current);
export const categoryOptions = (kind, current) => [['', 'Sem categoria'], ...pick(store.categories, current).filter((c) => c.kind === kind).map((c) => [c.id, c.name])];
export const accountOptions = (current, blank) => [...(blank ? [['', blank]] : []), ...pick(store.accounts, current).map((a) => [a.id, a.name])];
export const cardOptions = (current) => pick(store.cards, current).map((c) => [c.id, c.name]);

/** Chamar depois de gravar: atualiza os dados de apoio e redesenha a tela atual. */
export async function changed(...names) {
  await refresh(...(names.length ? names : ['accounts', 'cards']));
  dispatchEvent(new Event('app:changed'));
}
