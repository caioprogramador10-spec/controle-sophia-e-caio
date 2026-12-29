// Cria os próximos lançamentos das recorrências. Chamada uma vez por dia pelo agendador.
// A regra e a proteção contra duplicidade ficam no banco (generate_due_recurring).
import { isCron, json, rpc } from "../_shared/server.ts";

Deno.serve(async (request) => {
  if (request.method !== "POST") return json({ error: "Método não permitido." }, 405);
  if (!await isCron(request)) return json({ error: "Acesso não autorizado." }, 401);
  try {
    const result = await rpc<{ created: number; failed: number }>("generate_due_recurring");
    console.log("recorrencias", JSON.stringify(result));
    return json(result, result.failed ? 500 : 200);
  } catch (error) {
    console.error("generate-recurring:", (error as Error).message);
    return json({ error: "Erro interno ao gerar as recorrências." }, 500);
  }
});
