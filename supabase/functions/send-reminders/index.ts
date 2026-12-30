// Envia os avisos de vencimento por Web Push.
//  - Agendador (a cada 15 min, cabeçalho x-cron-secret): cria os alertas do dia e entrega a fila.
//  - Aplicativo (sessão do usuário, {"action":"test"}): envia uma notificação de teste a ele mesmo.
import { CORS, isCron, json, rpc, userFrom } from "../_shared/server.ts";
import { type Device, sendPush, type Vapid } from "../_shared/webpush.ts";

interface Alert { id: string; user_id: string; title: string; body: string; url: string; alert_type: string; devices: Device[] }
const GROUP_ABOVE = 3; // muitos avisos juntos viram um só, para não incomodar

async function deliver(vapid: Vapid, user: string | null) {
  const alerts = await rpc<Alert[]>("claim_notifications", { p_limit: 200, p_user: user });
  const byUser = Map.groupBy(alerts, (a) => a.user_id);
  const totals = { claimed: alerts.length, sent: 0, failed: 0, no_device: 0 };

  await Promise.all([...byUser.values()].map(async (list) => {
    const batches = list.length > GROUP_ABOVE
      ? [{ ids: list.map((a) => a.id), payload: { title: `${list.length} contas precisam da sua atenção`, body: list.slice(0, 4).map((a) => a.title).join("\n"), url: "#/notificacoes", tag: "resumo" } }]
      : list.map((a) => ({ ids: [a.id], payload: { title: a.title, body: a.body, url: a.url, tag: a.id } }));
    for (const { ids, payload } of batches) {
      const results = await Promise.all(list[0].devices.map(async (d) => ({ id: d.id, ...(await sendPush(d, payload, vapid)) })));
      const having = (r: string) => results.filter((x) => x.result === r).map((x) => x.id);
      const used = having("ok"), expired = having("expired");
      const status = used.length ? "sent" : results.length === expired.length ? "no_device" : having("retry").length ? "retry" : "failed";
      await rpc("complete_notifications", { p_ids: ids, p_status: status, p_error: results.find((r) => r.detail)?.detail ?? null, p_expired: expired, p_used: used });
      totals[status === "retry" ? "failed" : status] += ids.length;
    }
  }));
  return totals;
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (request.method !== "POST") return json({ error: "Método não permitido." }, 405);
  try {
    const cron = await isCron(request);
    const user = cron ? null : await userFrom(request);
    if (!cron && !user) return json({ error: "Acesso não autorizado." }, 401);

    const vapid = { publicKey: Deno.env.get("VAPID_PUBLIC_KEY") ?? "", privateKey: Deno.env.get("VAPID_PRIVATE_KEY") ?? "", subject: Deno.env.get("VAPID_SUBJECT") ?? "" };
    if (!vapid.publicKey || !vapid.privateKey || !vapid.subject) return json({ error: "Faltam os segredos VAPID no servidor." }, 500);

    if (user) {
      await rpc("create_test_notification", { p_user: user });
      const result = await deliver(vapid, user);
      return result.sent ? json(result) : json({ error: result.no_device ? "Nenhum aparelho ativado para receber avisos." : "O serviço de notificações recusou o envio." }, 409);
    }
    const created = await rpc<number>("enqueue_due_notifications");
    const result = await deliver(vapid, null);
    console.log("lembretes", JSON.stringify({ created, ...result }));
    return json({ created, ...result });
  } catch (error) {
    const e = error as Error & { code?: string };
    console.error("send-reminders:", e.message);
    return json({ error: e.code === "P0001" ? e.message : "Erro interno ao enviar os avisos." }, e.code === "P0001" ? 429 : 500);
  }
});
