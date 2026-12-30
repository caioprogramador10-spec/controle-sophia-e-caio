// Cliente Supabase e tradução de erros. Todo acesso a dados passa por aqui.
import { CONFIG } from './config.js';

export const configured = Boolean(CONFIG.SUPABASE_URL && CONFIG.SUPABASE_KEY);
// "implicit": o link de recuperação funciona mesmo aberto em outro aparelho.
export const sb = configured
  ? window.supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'implicit' } })
  : null;

const AUTH_ERRORS = {
  invalid_credentials: 'E-mail ou senha incorretos.', email_not_confirmed: 'Confirme seu e-mail antes de entrar. Procure a mensagem na caixa de entrada ou no spam.',
  user_already_exists: 'Já existe uma conta com este e-mail.', email_exists: 'Já existe uma conta com este e-mail.',
  weak_password: 'Senha fraca. Use pelo menos 8 caracteres, misturando letras e números.', same_password: 'A nova senha precisa ser diferente da atual.',
  over_email_send_rate_limit: 'Muitos e-mails enviados. Aguarde alguns minutos.', over_request_rate_limit: 'Muitas tentativas. Aguarde alguns minutos.',
  signup_disabled: 'Novos cadastros estão desativados.', email_address_invalid: 'E-mail inválido.', session_not_found: 'Sua sessão expirou. Entre novamente.',
};
const DB_ERRORS = {
  23503: 'Este item está em uso em outros registros e não pode ser excluído. Arquive-o.', 23505: 'Já existe um registro igual a este.',
  23502: 'Preencha todos os campos obrigatórios.', 23514: 'Algum valor informado não é permitido. Confira os campos.',
  '22P02': 'Algum campo tem formato inválido.', '22003': 'O valor informado é grande demais.', 42501: 'Você não tem permissão para esta operação.',
  PGRST301: 'Sua sessão expirou. Entre novamente.', PGRST303: 'Sua sessão expirou. Entre novamente.',
};
export function errorMessage(e) {
  if (!navigator.onLine || /failed to fetch|networkerror|load failed/i.test(e?.message || '')) return 'Sem conexão com o servidor. Verifique a internet e tente de novo.';
  if (e?.code === 'P0001' || e?.code === '28000') return e.message; // mensagens escritas nas funções SQL
  return AUTH_ERRORS[e?.code] || DB_ERRORS[e?.code] || (e?.friendly ? e.message : 'Não foi possível concluir. Tente novamente.');
}
function fail(error) {
  console.error('[supabase]', error.code, error.message);
  throw Object.assign(new Error(errorMessage(error)), { friendly: true, code: error.code });
}
/** Aguarda uma consulta e devolve os dados, ou lança um erro com texto para o usuário. */
export async function run(query) {
  const { data, error } = await query;
  if (error) fail(error);
  return data;
}
export const rpc = (name, args) => run(sb.rpc(name, args));

/** Busca todas as páginas (o Supabase devolve no máximo 1000 linhas por vez). */
export async function runAll(build, size = 1000) {
  const all = [];
  for (let from = 0; ; from += size) {
    const rows = await run(build().range(from, from + size - 1));
    all.push(...rows);
    if (rows.length < size) return all;
  }
}
