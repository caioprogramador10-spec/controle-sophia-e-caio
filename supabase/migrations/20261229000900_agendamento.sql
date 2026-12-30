-- =====================================================================
-- 09 · AGENDAMENTO (Supabase Cron)
-- ---------------------------------------------------------------------
-- Faz lembretes e recorrências rodarem com o aplicativo fechado.
-- Antes de funcionar, crie dois segredos no Vault (veja docs/INSTALACAO.md):
--   select vault.create_secret('https://SEU-PROJETO.supabase.co', 'project_url');
--   select vault.create_secret('SEU_CRON_SECRET', 'cron_secret');
-- Nenhuma chave fica escrita neste arquivo.
-- =====================================================================
create extension if not exists pg_cron;
create extension if not exists pg_net;

create function public._call_edge_function(p_name text) returns bigint
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_url text; v_secret text;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'project_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'cron_secret';
  if v_url is null or v_secret is null then
    raise exception 'Crie os segredos project_url e cron_secret no Vault.';
  end if;
  return net.http_post(
    url := rtrim(v_url, '/') || '/functions/v1/' || p_name,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000);
end $$;
revoke all on function public._call_edge_function(text) from public, anon, authenticated;

-- Lembretes a cada 15 minutos: respeita o horário escolhido por cada usuário.
select cron.schedule('enviar-lembretes', '*/15 * * * *', $$select public._call_edge_function('send-reminders')$$);
-- Recorrências uma vez por dia, às 03:10 de Brasília (06:10 UTC).
select cron.schedule('gerar-recorrencias', '10 6 * * *', $$select public._call_edge_function('generate-recurring')$$);
