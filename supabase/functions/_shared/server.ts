// Acesso ao banco como service_role (só existe no servidor) e autenticação das chamadas.
const env = (name: string) => Deno.env.get(name) ?? "";
export const SUPABASE_URL = env("SUPABASE_URL");

// Projetos novos usam SUPABASE_SECRET_KEYS (JSON); os antigos, SUPABASE_SERVICE_ROLE_KEY.
function serverKey(): string {
  try { const key = JSON.parse(env("SUPABASE_SECRET_KEYS") || "{}").default; if (key) return key; } catch { /* usa a chave antiga */ }
  return env("SUPABASE_SERVICE_ROLE_KEY");
}
export async function rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const key = serverKey();
  const headers: Record<string, string> = { apikey: key, "Content-Type": "application/json" };
  if (!key.startsWith("sb_")) headers.Authorization = `Bearer ${key}`; // só a chave antiga é um JWT
  const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, { method: "POST", headers, body: JSON.stringify(args) });
  const text = await response.text();
  if (!response.ok) {
    let info: { message?: string; code?: string } = {};
    try { info = JSON.parse(text); } catch { /* resposta sem JSON */ }
    throw Object.assign(new Error(info.message ?? `HTTP ${response.status}`), { code: info.code });
  }
  return (text ? JSON.parse(text) : null) as T;
}

/** Chamada do agendador: compara o segredo em tempo constante. */
export async function isCron(request: Request): Promise<boolean> {
  const expected = env("CRON_SECRET"), received = request.headers.get("x-cron-secret") ?? "";
  if (expected.length < 20 || !received) return false;
  const hash = async (s: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  const [a, b] = await Promise.all([hash(expected), hash(received)]);
  return a.reduce((diff, v, i) => diff | (v ^ b[i]), 0) === 0;
}
/** Chamada do aplicativo: valida a sessão com o Supabase Auth e devolve o id do usuário. */
export async function userFrom(request: Request): Promise<string | null> {
  const authorization = request.headers.get("Authorization");
  if (!authorization) return null;
  const response = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { Authorization: authorization, apikey: request.headers.get("apikey") ?? serverKey() } });
  return response.ok ? (await response.json()).id ?? null : null;
}

export const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
export const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
