-- =====================================================================
-- 02 · NÚCLEO: funções auxiliares, triggers, cadastro e livro-razão
-- ---------------------------------------------------------------------
-- Funções com prefixo "_" são internas: o navegador não pode chamá-las.
-- Erros de regra de negócio usam RAISE com mensagem pronta para o usuário.
-- =====================================================================

create function public._require_user() returns uuid
language plpgsql stable set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then
    raise exception 'Sua sessão expirou. Entre novamente.' using errcode = '28000';
  end if;
  return auth.uid();
end $$;

-- "Hoje" no fuso do usuário, não no do servidor (UTC).
create function public._user_today(p_user uuid) returns date
language sql stable security definer set search_path = public, pg_temp as $$
  select (now() at time zone coalesce((select timezone from profiles where id = p_user), 'America/Sao_Paulo'))::date
$$;

-- Dia do mês com ajuste para meses curtos (31 -> 30, 28 ou 29).
create function public._day_in_month(p_month date, p_day integer) returns date
language sql immutable set search_path = public, pg_temp as $$
  select date_trunc('month', p_month)::date
       + least(p_day, extract(day from date_trunc('month', p_month) + interval '1 month - 1 day')::int) - 1
$$;

create function public._touch() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  new.updated_at := now();
  return new;
end $$;

create function public._validate_profile() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  -- Um fuso inválido quebraria o envio de lembretes: recusa já na gravação.
  if not exists (select 1 from pg_timezone_names where name = new.timezone) then
    raise exception 'Fuso horário inválido.';
  end if;
  return new;
end $$;
create trigger profiles_validar before insert or update of timezone on public.profiles
  for each row execute function public._validate_profile();

create function public._audit() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  v_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  v_ref jsonb := coalesce(v_new, v_old);
begin
  -- Mudança só de saldo já está no livro-razão: não polui o histórico.
  if tg_op = 'UPDATE' and v_old - '{updated_at,current_balance,occurrences_generated}'::text[]
                        = v_new - '{updated_at,current_balance,occurrences_generated}'::text[] then
    return null;
  end if;
  -- Na exclusão do próprio usuário (cascata) não há o que registrar.
  if exists (select 1 from auth.users where id = (v_ref ->> 'user_id')::uuid) then
    insert into audit_log (user_id, table_name, record_id, action, old_data, new_data)
    values ((v_ref ->> 'user_id')::uuid, tg_table_name, (v_ref ->> 'id')::uuid, tg_op, v_old, v_new);
  end if;
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['profiles','categories','accounts','recurring_transactions','transactions','cards',
                           'card_purchases','card_invoices','loans','loan_installments','transfers'] loop
    execute format('create trigger %I before update on public.%I for each row execute function public._touch()', t || '_touch', t);
  end loop;
  foreach t in array array['accounts','recurring_transactions','transactions','cards','card_purchases','loans','transfers'] loop
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public._audit()', t || '_audit', t);
  end loop;
  -- Parcelas são criadas em lote: registra só alterações.
  create trigger loan_installments_audit after update on public.loan_installments
    for each row execute function public._audit();
end $$;

-- ---------------------------------------------------------------------
-- Cadastro: cria perfil e categorias iniciais (editáveis pelo usuário)
-- ---------------------------------------------------------------------
create function public._handle_new_user() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into profiles (id, full_name)
  values (new.id, left(coalesce(new.raw_user_meta_data ->> 'full_name', ''), 120));

  insert into categories (user_id, kind, name, icon)
  select new.id, c.kind, c.name, c.icon
  from (values
    ('expense','Água','droplet'), ('expense','Energia','zap'), ('expense','Internet','wifi'),
    ('expense','Aluguel','home'), ('expense','Condomínio','building'), ('expense','Gás','flame'),
    ('expense','Telefone','phone'), ('expense','Escola','book'), ('expense','Assinaturas','repeat'),
    ('expense','Seguros','shield'), ('expense','Impostos','landmark'), ('expense','Alimentação','utensils'),
    ('expense','Transporte','car'), ('expense','Saúde','heart'), ('expense','Lazer','smile'),
    ('expense','Compras','bag'), ('expense','Financiamentos','contract'), ('expense','Outras despesas','tag'),
    ('income','Salário','wallet'), ('income','Trabalho extra','briefcase'),
    ('income','Rendimentos','trending-up'), ('income','Outras receitas','tag')
  ) as c (kind, name, icon);
  return new;
end $$;
create trigger ao_criar_usuario after insert on auth.users
  for each row execute function public._handle_new_user();

-- ---------------------------------------------------------------------
-- Saldos: só estas triggers escrevem em accounts.current_balance
-- ---------------------------------------------------------------------
create function public._account_initial_balance() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' then
    new.current_balance := new.initial_balance;
  elsif new.initial_balance <> old.initial_balance then
    new.current_balance := old.current_balance + (new.initial_balance - old.initial_balance);
  end if;
  return new;
end $$;
create trigger accounts_saldo_inicial before insert or update of initial_balance on public.accounts
  for each row execute function public._account_initial_balance();

create function public._ledger_apply() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_delta numeric(14,2) := 0;
begin
  if tg_op = 'INSERT' then
    if new.reversed_at is null then
      v_delta := case new.direction when 'in' then new.amount else -new.amount end;
    end if;
  else
    -- Lançamentos do livro-razão são imutáveis. Só o estorno é permitido, uma vez.
    if (new.account_id, new.direction, new.amount) is distinct from (old.account_id, old.direction, old.amount)
       or (old.reversed_at is not null and new.reversed_at is distinct from old.reversed_at) then
      raise exception 'O histórico de pagamentos não pode ser alterado.';
    end if;
    if old.reversed_at is null and new.reversed_at is not null then
      v_delta := case old.direction when 'in' then -old.amount else old.amount end;
    end if;
  end if;
  if v_delta <> 0 then
    update accounts set current_balance = current_balance + v_delta where id = new.account_id;
  end if;
  return null;
end $$;
create trigger payment_history_saldo after insert or update on public.payment_history
  for each row execute function public._ledger_apply();

-- Valida e trava a conta que será movimentada.
create function public._lock_account(p_user uuid, p_account uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_account is null then
    raise exception 'Escolha a conta usada no pagamento.';
  end if;
  perform 1 from accounts where id = p_account and user_id = p_user and not is_archived for update;
  if not found then
    raise exception 'Conta não encontrada ou arquivada.';
  end if;
end $$;

create function public._check_payment_date(p_user uuid, p_date date) returns date
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_date date := coalesce(p_date, _user_today(p_user));
begin
  if v_date > _user_today(p_user) then
    raise exception 'A data não pode estar no futuro.';
  end if;
  return v_date;
end $$;
