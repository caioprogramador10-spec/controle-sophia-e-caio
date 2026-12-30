-- =====================================================================
-- 03 · LANÇAMENTOS, RECORRÊNCIAS E TRANSFERÊNCIAS
-- ---------------------------------------------------------------------
-- O id é gerado no aparelho ao abrir o formulário. Clique duplo ou reenvio
-- por falha de rede atualiza o mesmo registro em vez de criar outro.
-- =====================================================================

create function public._pay_transaction(p_user uuid, p_id uuid, p_account uuid, p_date date, p_amount numeric, p_method text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v transactions; v_date date; v_amount numeric(14,2);
begin
  select * into v from transactions where id = p_id and user_id = p_user for update;
  if not found then raise exception 'Lançamento não encontrado.'; end if;
  if v.status = 'paid' then
    raise exception '%', case v.kind when 'income' then 'Esta receita já foi recebida.' else 'Esta conta já foi paga.' end;
  end if;
  if v.status = 'cancelled' then raise exception 'Este lançamento está cancelado. Reabra antes de pagar.'; end if;

  v_date   := _check_payment_date(p_user, p_date);
  v_amount := coalesce(p_amount, v.amount);
  if v_amount <= 0 then raise exception 'O valor pago precisa ser maior que zero.'; end if;
  perform _lock_account(p_user, p_account);

  update transactions
     set status = 'paid', paid_date = v_date, paid_amount = v_amount, account_id = p_account,
         payment_method = coalesce(p_method, payment_method)
   where id = p_id;
  insert into payment_history (user_id, account_id, direction, amount, occurred_on, source, description, payment_method, transaction_id)
  values (p_user, p_account, case v.kind when 'income' then 'in' else 'out' end, v_amount, v_date,
          'transaction', v.description, coalesce(p_method, v.payment_method), p_id);
end $$;

-- Cria ou edita. p_pay (opcional) registra o pagamento na mesma transação.
create function public.save_transaction(p_id uuid, p_data jsonb, p_pay jsonb default null)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_user uuid := _require_user();
  v_old transactions;
  v_in  transactions := jsonb_populate_record(null::transactions, p_data);
begin
  if v_in.category_id is not null and not exists
     (select 1 from categories where id = v_in.category_id and user_id = v_user and kind = v_in.kind) then
    raise exception 'Escolha uma categoria válida.';
  end if;

  select * into v_old from transactions where id = p_id for update;
  if not found then
    insert into transactions (id, user_id, kind, description, category_id, account_id, amount, due_date, payment_method, notes, alerts_enabled)
    values (p_id, v_user, v_in.kind, btrim(v_in.description), v_in.category_id, v_in.account_id, v_in.amount, v_in.due_date,
            v_in.payment_method, nullif(btrim(v_in.notes), ''), coalesce(v_in.alerts_enabled, true));
  else
    if v_old.user_id <> v_user then raise exception 'Lançamento não encontrado.'; end if;
    if v_old.kind <> v_in.kind then raise exception 'O tipo do lançamento não pode ser alterado.'; end if;
    if v_old.status = 'paid' and (v_in.amount <> v_old.amount or v_in.account_id is distinct from v_old.account_id) then
      raise exception 'Desfaça o pagamento antes de alterar o valor ou a conta.';
    end if;
    update transactions
       set description = btrim(v_in.description), category_id = v_in.category_id, account_id = v_in.account_id,
           amount = v_in.amount, due_date = v_in.due_date, payment_method = v_in.payment_method,
           notes = nullif(btrim(v_in.notes), ''), alerts_enabled = coalesce(v_in.alerts_enabled, alerts_enabled)
     where id = p_id;
  end if;

  if p_pay is not null and coalesce(v_old.status, 'pending') <> 'paid' then
    perform _pay_transaction(v_user, p_id, (p_pay ->> 'account_id')::uuid, (p_pay ->> 'date')::date,
                             (p_pay ->> 'amount')::numeric, p_pay ->> 'method');
  end if;
  return p_id;
end $$;

create function public.pay_transaction(p_id uuid, p_account_id uuid, p_date date default null, p_amount numeric default null, p_method text default null)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform _pay_transaction(_require_user(), p_id, p_account_id, p_date, p_amount, p_method);
end $$;

create function public.unpay_transaction(p_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_user uuid := _require_user(); v transactions;
begin
  select * into v from transactions where id = p_id and user_id = v_user for update;
  if not found then raise exception 'Lançamento não encontrado.'; end if;
  if v.status <> 'paid' then raise exception 'Este lançamento não está pago.'; end if;
  update payment_history set reversed_at = now() where transaction_id = p_id and reversed_at is null;
  update transactions set status = 'pending', paid_date = null, paid_amount = null where id = p_id;
end $$;

create function public.set_transaction_cancelled(p_id uuid, p_cancelled boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_user uuid := _require_user(); v transactions;
begin
  select * into v from transactions where id = p_id and user_id = v_user for update;
  if not found then raise exception 'Lançamento não encontrado.'; end if;
  if v.status = 'paid' then raise exception 'Desfaça o pagamento antes de cancelar.'; end if;
  update transactions set status = case when p_cancelled then 'cancelled' else 'pending' end where id = p_id;
end $$;

-- Excluir um lançamento pago devolve o valor ao saldo.
create function public.delete_transaction(p_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_user uuid := _require_user();
begin
  perform 1 from transactions where id = p_id and user_id = v_user for update;
  if not found then raise exception 'Lançamento não encontrado.'; end if;
  update payment_history set reversed_at = now() where transaction_id = p_id and reversed_at is null;
  delete from transactions where id = p_id;
end $$;

-- ---------------------------------------------------------------------
-- Recorrências
-- ---------------------------------------------------------------------
-- Calculada sempre a partir da data inicial: 31/01 -> 28/02 -> 31/03 (sem "escorregar").
create function public._occurrence_date(p_start date, p_frequency text, p_index integer) returns date
language sql immutable set search_path = public, pg_temp as $$
  select (p_start + p_index * case p_frequency
    when 'daily' then interval '1 day'        when 'weekly' then interval '7 days'
    when 'biweekly' then interval '14 days'   when 'monthly' then interval '1 month'
    when 'bimonthly' then interval '2 months' when 'quarterly' then interval '3 months'
    when 'semiannual' then interval '6 months' when 'annual' then interval '1 year' end)::date
$$;

-- Gera as ocorrências até p_until. Pode rodar quantas vezes for: não duplica.
create function public._generate_occurrences(p_recurring uuid, p_until date) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare r recurring_transactions; v_date date; v_index integer; v_count integer := 0;
begin
  select * into r from recurring_transactions where id = p_recurring and is_active for update;
  if not found then return 0; end if;
  v_index := r.occurrences_generated;
  loop
    exit when r.max_occurrences is not null and v_index >= r.max_occurrences;
    v_date := _occurrence_date(r.start_date, r.frequency, v_index);
    exit when v_date > p_until or v_date > r.end_date;
    insert into transactions (user_id, kind, description, category_id, account_id, amount, due_date, payment_method, notes,
                              alerts_enabled, recurring_id, occurrence_date)
    values (r.user_id, r.kind, r.description, r.category_id, r.account_id, r.amount, v_date, r.payment_method, r.notes,
            r.alerts_enabled, r.id, v_date)
    on conflict (recurring_id, occurrence_date) where recurring_id is not null do nothing;
    if found then v_count := v_count + 1; end if;
    v_index := v_index + 1;
  end loop;
  update recurring_transactions set occurrences_generated = v_index where id = r.id and occurrences_generated <> v_index;
  return v_count;
end $$;

-- Chamada pela Edge Function generate-recurring. Mantém 90 dias à frente.
create function public.generate_due_recurring(p_days integer default 90)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare r record; v_created integer := 0; v_failed integer := 0;
begin
  for r in select id, user_id from recurring_transactions where is_active loop
    begin
      v_created := v_created + _generate_occurrences(r.id, _user_today(r.user_id) + p_days);
    exception when others then -- uma recorrência com problema não impede as demais
      v_failed := v_failed + 1;
      raise warning 'Recorrência % falhou: %', r.id, sqlerrm;
    end;
  end loop;
  return jsonb_build_object('created', v_created, 'failed', v_failed);
end $$;

-- Primeira ocorrência de hoje em diante (usada ao editar ou retomar).
create function public._first_index_from(p_start date, p_frequency text, p_from date) returns integer
language plpgsql immutable set search_path = public, pg_temp as $$
declare i integer := 0;
begin
  while _occurrence_date(p_start, p_frequency, i) < p_from loop i := i + 1; end loop;
  return i;
end $$;

create function public.save_recurring(p_id uuid, p_data jsonb)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_user  uuid := _require_user();
  v_today date := _user_today(v_user);
  v_old   recurring_transactions;
  v_in    recurring_transactions := jsonb_populate_record(null::recurring_transactions, p_data);
begin
  if v_in.category_id is not null and not exists
     (select 1 from categories where id = v_in.category_id and user_id = v_user and kind = v_in.kind) then
    raise exception 'Escolha uma categoria válida.';
  end if;
  if v_in.start_date < v_today - interval '5 years' then
    raise exception 'A data inicial é antiga demais (máximo de 5 anos atrás).';
  end if;

  select * into v_old from recurring_transactions where id = p_id for update;
  if not found then
    insert into recurring_transactions (id, user_id, kind, description, category_id, account_id, amount, payment_method, notes,
                                        frequency, start_date, end_date, max_occurrences, alerts_enabled)
    values (p_id, v_user, v_in.kind, btrim(v_in.description), v_in.category_id, v_in.account_id, v_in.amount, v_in.payment_method,
            nullif(btrim(v_in.notes), ''), v_in.frequency, v_in.start_date, v_in.end_date, v_in.max_occurrences,
            coalesce(v_in.alerts_enabled, true));
  else
    if v_old.user_id <> v_user then raise exception 'Recorrência não encontrada.'; end if;
    update recurring_transactions
       set description = btrim(v_in.description), category_id = v_in.category_id, account_id = v_in.account_id, amount = v_in.amount,
           payment_method = v_in.payment_method, notes = nullif(btrim(v_in.notes), ''), frequency = v_in.frequency,
           start_date = v_in.start_date, end_date = v_in.end_date, max_occurrences = v_in.max_occurrences,
           alerts_enabled = coalesce(v_in.alerts_enabled, alerts_enabled)
     where id = p_id;

    if (v_old.frequency, v_old.start_date, v_old.end_date, v_old.max_occurrences)
       is distinct from (v_in.frequency, v_in.start_date, v_in.end_date, v_in.max_occurrences) then
      -- Calendário mudou: refaz só o que ainda não foi pago, de hoje em diante.
      delete from transactions where recurring_id = p_id and status = 'pending' and due_date >= v_today;
      update recurring_transactions set occurrences_generated = _first_index_from(v_in.start_date, v_in.frequency, v_today) where id = p_id;
    else
      update transactions
         set description = btrim(v_in.description), category_id = v_in.category_id, account_id = v_in.account_id, amount = v_in.amount,
             payment_method = v_in.payment_method, notes = nullif(btrim(v_in.notes), ''),
             alerts_enabled = coalesce(v_in.alerts_enabled, alerts_enabled)
       where recurring_id = p_id and status = 'pending' and due_date >= v_today;
    end if;
  end if;
  perform _generate_occurrences(p_id, v_today + 90);
  return p_id;
end $$;

create function public.set_recurring_active(p_id uuid, p_active boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_user uuid := _require_user(); v_today date := _user_today(v_user); r recurring_transactions;
begin
  select * into r from recurring_transactions where id = p_id and user_id = v_user for update;
  if not found then raise exception 'Recorrência não encontrada.'; end if;
  if r.is_active = p_active then return; end if;
  update recurring_transactions
     set is_active = p_active,
         -- Ao retomar, não cria o que venceu durante a pausa.
         occurrences_generated = case when p_active
           then greatest(occurrences_generated, _first_index_from(start_date, frequency, v_today))
           else occurrences_generated end
   where id = p_id;
  if p_active then perform _generate_occurrences(p_id, v_today + 90); end if;
end $$;

create function public.delete_recurring(p_id uuid, p_delete_pending boolean default true)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_user uuid := _require_user();
begin
  perform 1 from recurring_transactions where id = p_id and user_id = v_user for update;
  if not found then raise exception 'Recorrência não encontrada.'; end if;
  if p_delete_pending then
    delete from transactions where recurring_id = p_id and status = 'pending' and due_date >= _user_today(v_user);
  end if;
  delete from recurring_transactions where id = p_id;
end $$;

-- ---------------------------------------------------------------------
-- Transferências: duas pernas no livro-razão, nunca receita ou despesa
-- ---------------------------------------------------------------------
create function public.create_transfer(p_id uuid, p_from uuid, p_to uuid, p_amount numeric, p_date date default null, p_description text default null)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_user uuid := _require_user(); v_date date := _check_payment_date(v_user, p_date);
begin
  if p_from = p_to then raise exception 'Escolha contas diferentes para origem e destino.'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Informe um valor maior que zero.'; end if;
  -- Sempre trava na mesma ordem, para duas transferências cruzadas não se bloquearem.
  perform _lock_account(v_user, least(p_from, p_to));
  perform _lock_account(v_user, greatest(p_from, p_to));

  insert into transfers (id, user_id, from_account_id, to_account_id, amount, transfer_date, description)
  values (p_id, v_user, p_from, p_to, p_amount, v_date, nullif(btrim(p_description), ''))
  on conflict (id) do nothing;
  if not found then return p_id; end if; -- reenvio do mesmo formulário

  insert into payment_history (user_id, account_id, direction, amount, occurred_on, source, description, payment_method, transfer_id)
  select v_user, x.account_id, x.direction, p_amount, v_date, 'transfer',
         coalesce(nullif(btrim(p_description), ''), 'Transferência ' || x.prep || ' ' || a.name), 'transfer', p_id
  from (values (p_from, 'out', p_to, 'para'), (p_to, 'in', p_from, 'de')) as x (account_id, direction, other_id, prep)
  join accounts a on a.id = x.other_id;
  return p_id;
end $$;

create function public.cancel_transfer(p_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_user uuid := _require_user();
begin
  update transfers set cancelled_at = now() where id = p_id and user_id = v_user and cancelled_at is null;
  if not found then raise exception 'Transferência não encontrada ou já desfeita.'; end if;
  update payment_history set reversed_at = now() where transfer_id = p_id and reversed_at is null;
end $$;
