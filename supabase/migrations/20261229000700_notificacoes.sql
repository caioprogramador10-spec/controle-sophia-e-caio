-- =====================================================================
-- 07 · NOTIFICAÇÕES
-- ---------------------------------------------------------------------
-- 1) enqueue_due_notifications: cria os alertas do dia (índice único = sem repetição)
-- 2) claim_notifications: a Edge Function reserva a fila (skip locked)
-- 3) complete_notification: grava o resultado do envio
-- Um alerta interrompido no meio volta para a fila após 10 minutos (até 5 tentativas).
-- =====================================================================

create function public._brl(p numeric) returns text
language sql immutable set search_path = public, pg_temp as $$
  select 'R$ ' || translate(to_char(p, 'FM999,999,999,990.00'), '.,', ',.')
$$;

create function public.enqueue_due_notifications() returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_count integer;
begin
  insert into notifications (user_id, entity_type, entity_id, alert_type, alert_date, title, body, url)
  select c.user_id, c.ref_type, c.ref_id,
         case when c.days_until < 0 then 'overdue' else 'd' || c.days_until end,
         l.at::date,
         case when c.days_until < -1 then 'Atrasada há ' || -c.days_until || ' dias'
              when c.days_until = -1 then 'Venceu ontem'
              when c.days_until = 0 then 'Vence hoje'
              when c.days_until = 1 then 'Vence amanhã'
              else 'Vence em ' || c.days_until || ' dias' end || ': ' || c.title,
         _brl(c.remaining) || case when c.days_until < 0 then ', venceu em ' else ', vencimento em ' end || to_char(c.due_date, 'DD/MM/YYYY'),
         case c.ref_type when 'invoice' then '#/cartoes/' || c.card_id when 'loan' then '#/financiamentos/' || c.loan_id
              else '#/contas?id=' || c.ref_id end
    from v_commitments c
    join profiles p on p.id = c.user_id and p.notify_enabled
    cross join lateral (select now() at time zone p.timezone as at) l
   where c.kind = 'expense' and c.status <> 'paid' and c.alerts_enabled
     and ((c.days_until >= 0 and c.days_until = any (p.notify_days) and l.at::time >= p.notify_time)
       or (c.days_until < 0 and p.notify_overdue and l.at::time >= p.notify_overdue_time))
  on conflict do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end $$;

-- p_user nulo = fila inteira. Devolve cada alerta com os aparelhos do usuário.
create function public.claim_notifications(p_limit integer default 200, p_user uuid default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v jsonb;
begin
  -- Conta paga entre a criação e o envio: não incomoda mais.
  delete from notifications n
   where n.push_status = 'pending' and n.entity_type <> 'test'
     and not exists (select 1 from v_commitments c where c.ref_type = n.entity_type and c.ref_id = n.entity_id and c.status <> 'paid');

  with picked as (
    select id from notifications
     where (push_status = 'pending' or (push_status = 'sending' and claimed_at < now() - interval '10 minutes'))
       and attempts < 5 and created_at > now() - interval '2 days'
       and (p_user is null or user_id = p_user)
     order by created_at limit p_limit for update skip locked
  ), claimed as (
    update notifications n set push_status = 'sending', claimed_at = now(), attempts = attempts + 1
      from picked where n.id = picked.id returning n.*
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', c.id, 'user_id', c.user_id, 'title', c.title, 'body', c.body, 'url', c.url, 'alert_type', c.alert_type,
           'devices', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth)), '[]')
                         from push_subscriptions s where s.user_id = c.user_id)) order by c.created_at), '[]')
    into v from claimed c;
  return v;
end $$;

-- p_status: sent | no_device | failed | retry. p_expired: aparelhos que não existem mais.
create function public.complete_notifications(p_ids uuid[], p_status text, p_error text default null, p_expired uuid[] default '{}', p_used uuid[] default '{}')
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update notifications
     set push_status = case when p_status = 'retry' then case when attempts >= 5 then 'failed' else 'pending' end else p_status end,
         sent_at = case when p_status = 'sent' then now() end, last_error = left(p_error, 500), claimed_at = null
   where id = any (p_ids);
  delete from push_subscriptions where id = any (p_expired);
  update push_subscriptions set last_used_at = now() where id = any (p_used);
end $$;

-- Notificação de teste, pedida pelo próprio usuário nas configurações.
create function public.create_test_notification(p_user uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if (select count(*) from notifications where user_id = p_user and entity_type = 'test' and created_at > now() - interval '1 minute') >= 5 then
    raise exception 'Aguarde um minuto antes de enviar outro teste.';
  end if;
  insert into notifications (user_id, entity_type, entity_id, alert_type, alert_date, title, body)
  values (p_user, 'test', gen_random_uuid(), 'test', _user_today(p_user), 'Notificações funcionando', 'Você receberá os avisos de vencimento neste aparelho.');
end $$;

-- O mesmo navegador pode trocar de usuário: o aparelho passa para quem está logado.
create function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_device text default null)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_user uuid := _require_user();
begin
  insert into push_subscriptions (user_id, endpoint, p256dh, auth, device_name)
  values (v_user, p_endpoint, p_p256dh, p_auth, left(p_device, 120))
  on conflict (endpoint) do update set user_id = v_user, p256dh = excluded.p256dh, auth = excluded.auth, device_name = excluded.device_name;
end $$;
