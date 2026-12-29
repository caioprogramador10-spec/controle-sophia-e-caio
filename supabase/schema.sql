-- MEU CONTROLE FINANCEIRO · esquema completo
-- Gerado por "npm run schema" a partir de supabase/migrations. Não edite aqui.
-- Execute uma única vez, em um projeto Supabase novo.

begin;

-- =====================================================================
-- 01 · TABELAS, CHAVES, RESTRIÇÕES E ÍNDICES
-- ---------------------------------------------------------------------
-- Convenções:
--  * Toda tabela privada tem user_id. As chaves estrangeiras entre tabelas
--    do usuário são compostas (id, user_id): o próprio banco impede que um
--    registro aponte para dados de outra pessoa.
--  * Valores em numeric(14,2). Nunca ponto flutuante para dinheiro.
--  * "Atrasada" não é gravado: é calculado (pendente + vencimento < hoje),
--    portanto nunca fica desatualizado.
-- =====================================================================

create table public.profiles (
  id                  uuid primary key references auth.users (id) on delete cascade,
  full_name           text not null default '' check (char_length(full_name) <= 120),
  phone               text check (char_length(phone) <= 30),
  theme               text not null default 'system' check (theme in ('light', 'dark', 'system')),
  timezone            text not null default 'America/Sao_Paulo',
  notify_enabled      boolean not null default true,
  notify_days         smallint[] not null default '{7,3,1,0}' check (notify_days <@ array[7,3,1,0]::smallint[]),
  notify_overdue      boolean not null default true,
  notify_time         time not null default '09:00',
  notify_overdue_time time not null default '09:00',
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create table public.categories (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name        text not null check (char_length(btrim(name)) between 1 and 60),
  kind        text not null check (kind in ('income', 'expense')),
  icon        text not null default 'tag' check (icon ~ '^[a-z-]{1,30}$'),
  is_archived boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (id, user_id)
);
create unique index categories_nome_unico on public.categories (user_id, kind, lower(btrim(name)));

create table public.accounts (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name             text not null check (char_length(btrim(name)) between 1 and 80),
  institution      text check (char_length(institution) <= 80),
  type             text not null check (type in ('bank', 'digital_wallet', 'cash', 'pix', 'savings')),
  initial_balance  numeric(14,2) not null default 0,
  current_balance  numeric(14,2) not null default 0, -- mantido só por triggers
  color            text not null default '#0b6e75' check (color ~ '^#[0-9a-fA-F]{6}$'),
  include_in_total boolean not null default true,
  is_archived      boolean not null default false,
  notes            text check (char_length(notes) <= 1000),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (id, user_id)
);
create index accounts_usuario on public.accounts (user_id) where not is_archived;

-- Modelos de contas recorrentes. Cada ocorrência vira uma linha em transactions.
create table public.recurring_transactions (
  id                    uuid primary key default gen_random_uuid(),
  user_id               uuid not null references auth.users (id) on delete cascade,
  kind                  text not null check (kind in ('income', 'expense')),
  description           text not null check (char_length(btrim(description)) between 1 and 140),
  category_id           uuid,
  account_id            uuid,
  amount                numeric(14,2) not null check (amount > 0),
  payment_method        text check (payment_method in ('pix','debit','cash','boleto','transfer','auto_debit','other')),
  notes                 text check (char_length(notes) <= 1000),
  frequency             text not null check (frequency in ('daily','weekly','biweekly','monthly','bimonthly','quarterly','semiannual','annual')),
  start_date            date not null,
  end_date              date,
  max_occurrences       integer check (max_occurrences between 1 and 1000),
  occurrences_generated integer not null default 0, -- índice da próxima ocorrência
  alerts_enabled        boolean not null default true,
  is_active             boolean not null default true,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  unique (id, user_id),
  check (end_date is null or end_date >= start_date),
  foreign key (category_id, user_id) references public.categories (id, user_id),
  foreign key (account_id, user_id)  references public.accounts (id, user_id)
);
create index recurring_ativas on public.recurring_transactions (user_id) where is_active;

-- Contas a pagar e receitas.
create table public.transactions (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users (id) on delete cascade,
  kind            text not null check (kind in ('income', 'expense')),
  description     text not null check (char_length(btrim(description)) between 1 and 140),
  category_id     uuid,
  account_id      uuid, -- conta prevista ou usada no pagamento
  amount          numeric(14,2) not null check (amount > 0),
  due_date        date not null,
  status          text not null default 'pending' check (status in ('pending', 'paid', 'cancelled')),
  paid_date       date,
  paid_amount     numeric(14,2) check (paid_amount > 0), -- pode incluir juros ou desconto
  payment_method  text check (payment_method in ('pix','debit','cash','boleto','transfer','auto_debit','other')),
  notes           text check (char_length(notes) <= 1000),
  alerts_enabled  boolean not null default true,
  recurring_id    uuid,
  occurrence_date date,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (id, user_id),
  check ((status = 'paid') = (paid_date is not null)),
  check ((status = 'paid') = (paid_amount is not null)),
  foreign key (category_id, user_id)  references public.categories (id, user_id),
  foreign key (account_id, user_id)   references public.accounts (id, user_id),
  foreign key (recurring_id, user_id) references public.recurring_transactions (id, user_id) on delete set null (recurring_id)
);
-- Garante que a mesma ocorrência recorrente nunca seja gerada duas vezes.
create unique index transactions_ocorrencia_unica on public.transactions (recurring_id, occurrence_date) where recurring_id is not null;
create index transactions_vencimento on public.transactions (user_id, kind, due_date);
create index transactions_pendentes  on public.transactions (due_date) where status = 'pending';

create table public.cards (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name         text not null check (char_length(btrim(name)) between 1 and 80),
  institution  text check (char_length(institution) <= 80),
  credit_limit numeric(14,2) not null check (credit_limit >= 0),
  closing_day  smallint not null check (closing_day between 1 and 31),
  due_day      smallint not null check (due_day between 1 and 31),
  color        text not null default '#3d4f9f' check (color ~ '^#[0-9a-fA-F]{6}$'),
  notes        text check (char_length(notes) <= 1000),
  is_archived  boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (id, user_id),
  check (closing_day <> due_day)
);
create index cards_usuario on public.cards (user_id);

create table public.card_purchases (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null references auth.users (id) on delete cascade,
  card_id           uuid not null,
  category_id       uuid,
  description       text not null check (char_length(btrim(description)) between 1 and 140),
  purchase_date     date not null,
  total_amount      numeric(14,2) not null check (total_amount > 0),
  installments      smallint not null default 1 check (installments between 1 and 120),
  first_installment smallint not null default 1, -- > 1 quando a compra já estava em andamento
  notes             text check (char_length(notes) <= 1000),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (id, user_id),
  check (first_installment between 1 and installments),
  check (total_amount * 100 >= installments),
  foreign key (card_id, user_id)     references public.cards (id, user_id),
  foreign key (category_id, user_id) references public.categories (id, user_id)
);
create index card_purchases_cartao on public.card_purchases (card_id, purchase_date desc);
create index card_purchases_usuario on public.card_purchases (user_id);

create table public.card_invoices (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users (id) on delete cascade,
  card_id         uuid not null,
  reference_month date not null check (extract(day from reference_month) = 1), -- mês do vencimento
  closing_date    date not null,
  due_date        date not null,
  total_amount    numeric(14,2) not null default 0 check (total_amount >= 0),
  paid_amount     numeric(14,2) not null default 0 check (paid_amount >= 0),
  paid_date       date, -- preenchido quando quitada
  alerts_enabled  boolean not null default true,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (id, user_id),
  unique (card_id, reference_month),
  constraint fatura_pago_ate_total check (paid_amount <= total_amount),
  foreign key (card_id, user_id) references public.cards (id, user_id)
);
create index card_invoices_vencimento on public.card_invoices (user_id, due_date);

create table public.card_invoice_items (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references auth.users (id) on delete cascade,
  invoice_id         uuid not null,
  purchase_id        uuid not null,
  installment_number smallint not null check (installment_number >= 1),
  amount             numeric(14,2) not null check (amount > 0),
  created_at         timestamptz not null default now(),
  unique (purchase_id, installment_number), -- parcela nunca entra em duas faturas
  foreign key (invoice_id, user_id)  references public.card_invoices (id, user_id),
  foreign key (purchase_id, user_id) references public.card_purchases (id, user_id) on delete cascade
);
create index card_invoice_items_fatura  on public.card_invoice_items (invoice_id);
create index card_invoice_items_usuario on public.card_invoice_items (user_id);

create table public.loans (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references auth.users (id) on delete cascade,
  name               text not null check (char_length(btrim(name)) between 1 and 80),
  type               text not null check (type in ('vehicle', 'real_estate', 'loan', 'consortium', 'other')),
  institution        text check (char_length(institution) <= 80),
  category_id        uuid,
  financed_amount    numeric(14,2) not null check (financed_amount > 0),
  installment_amount numeric(14,2) not null check (installment_amount > 0),
  total_installments smallint not null check (total_installments between 1 and 600),
  first_due_date     date not null,
  interest_rate      numeric(8,4) check (interest_rate >= 0), -- % ao mês
  notes              text check (char_length(notes) <= 1000),
  is_archived        boolean not null default false,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (id, user_id),
  foreign key (category_id, user_id) references public.categories (id, user_id)
);
create index loans_usuario on public.loans (user_id);

create table public.loan_installments (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references auth.users (id) on delete cascade,
  loan_id        uuid not null,
  number         smallint not null check (number >= 1),
  amount         numeric(14,2) not null check (amount > 0),
  due_date       date not null,
  status         text not null default 'pending' check (status in ('pending', 'paid')),
  paid_date      date,
  paid_amount    numeric(14,2) check (paid_amount > 0),
  is_prior       boolean not null default false, -- paga antes de o contrato entrar no app: não mexe em saldo
  alerts_enabled boolean not null default true,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (id, user_id),
  unique (loan_id, number),
  check ((status = 'paid') = (paid_date is not null)),
  foreign key (loan_id, user_id) references public.loans (id, user_id) on delete cascade
);
create index loan_installments_vencimento on public.loan_installments (user_id, due_date);

create table public.transfers (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users (id) on delete cascade,
  from_account_id uuid not null,
  to_account_id   uuid not null,
  amount          numeric(14,2) not null check (amount > 0),
  transfer_date   date not null,
  description     text check (char_length(description) <= 140),
  cancelled_at    timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (id, user_id),
  check (from_account_id <> to_account_id),
  foreign key (from_account_id, user_id) references public.accounts (id, user_id),
  foreign key (to_account_id, user_id)   references public.accounts (id, user_id)
);
create index transfers_usuario on public.transfers (user_id, transfer_date desc);

-- LIVRO-RAZÃO: a única origem de movimentação de saldo. Estornar não apaga a
-- linha, apenas preenche reversed_at.
create table public.payment_history (
  id                  uuid primary key default gen_random_uuid(),
  user_id             uuid not null references auth.users (id) on delete cascade,
  account_id          uuid not null,
  direction           text not null check (direction in ('in', 'out')),
  amount              numeric(14,2) not null check (amount > 0),
  occurred_on         date not null,
  source              text not null check (source in ('transaction', 'invoice', 'loan', 'transfer')),
  description         text not null,
  payment_method      text,
  transaction_id      uuid,
  invoice_id          uuid,
  loan_installment_id uuid,
  transfer_id         uuid,
  idempotency_key     uuid,
  reversed_at         timestamptz,
  created_at          timestamptz not null default now(),
  foreign key (account_id, user_id)          references public.accounts (id, user_id),
  foreign key (transaction_id, user_id)      references public.transactions (id, user_id) on delete set null (transaction_id),
  foreign key (invoice_id, user_id)          references public.card_invoices (id, user_id) on delete set null (invoice_id),
  foreign key (loan_installment_id, user_id) references public.loan_installments (id, user_id) on delete set null (loan_installment_id),
  foreign key (transfer_id, user_id)         references public.transfers (id, user_id)
);
-- Trava definitiva contra pagamento em duplicidade.
create unique index pagamento_unico_lancamento    on public.payment_history (transaction_id) where reversed_at is null;
create unique index pagamento_unico_parcela       on public.payment_history (loan_installment_id) where reversed_at is null;
create unique index pagamento_unico_transferencia on public.payment_history (transfer_id, direction) where reversed_at is null;
create unique index pagamento_idempotente         on public.payment_history (user_id, idempotency_key) where idempotency_key is not null;
create index payment_history_extrato on public.payment_history (account_id, occurred_on desc) where reversed_at is null;
create index payment_history_usuario on public.payment_history (user_id, occurred_on desc);
create index payment_history_fatura  on public.payment_history (invoice_id);

create table public.notifications (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade,
  entity_type  text not null check (entity_type in ('transaction', 'invoice', 'loan', 'test')),
  entity_id    uuid not null,
  alert_type   text not null check (alert_type in ('d7', 'd3', 'd1', 'd0', 'overdue', 'test')),
  alert_date   date not null,
  title        text not null,
  body         text not null,
  url          text not null default '#/notificacoes',
  push_status  text not null default 'pending' check (push_status in ('pending', 'sending', 'sent', 'failed', 'no_device')),
  attempts     smallint not null default 0,
  last_error   text,
  claimed_at   timestamptz,
  sent_at      timestamptz,
  read_at      timestamptz,
  created_at   timestamptz not null default now(),
  -- Um alerta de cada tipo, por compromisso e por dia. Nunca duplica.
  unique (user_id, entity_type, entity_id, alert_type, alert_date)
);
create index notifications_usuario on public.notifications (user_id, created_at desc);
create index notifications_fila    on public.notifications (created_at) where push_status in ('pending', 'sending');

create table public.push_subscriptions (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade,
  endpoint     text not null unique check (endpoint ~ '^https?://' and char_length(endpoint) <= 2000),
  p256dh       text not null check (char_length(p256dh) between 80 and 100),
  auth         text not null check (char_length(auth) between 16 and 32),
  device_name  text check (char_length(device_name) <= 120),
  last_used_at timestamptz,
  created_at   timestamptz not null default now()
);
create index push_subscriptions_usuario on public.push_subscriptions (user_id);

-- Registro de operações importantes (histórico de alterações).
create table public.audit_log (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references auth.users (id) on delete cascade,
  table_name text not null,
  record_id  uuid not null,
  action     text not null check (action in ('INSERT', 'UPDATE', 'DELETE')),
  old_data   jsonb,
  new_data   jsonb,
  created_at timestamptz not null default now()
);
create index audit_log_registro on public.audit_log (user_id, record_id, created_at desc);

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

-- =====================================================================
-- 04 · CARTÕES, COMPRAS E FATURAS
-- ---------------------------------------------------------------------
-- Regra contábil: a COMPRA é a despesa (na fatura em que vence). O PAGAMENTO
-- da fatura só tira dinheiro da conta. Assim nada é contado duas vezes.
-- Compra feita no dia do fechamento, ou depois, entra na fatura seguinte.
-- =====================================================================

-- Mês de vencimento da fatura que recebe uma compra feita em p_date.
create function public._invoice_reference(p_date date, p_closing smallint, p_due smallint) returns date
language sql immutable set search_path = public, pg_temp as $$
  select (date_trunc('month', p_date)
          + case when p_date >= _day_in_month(p_date, p_closing) then interval '1 month' else interval '0' end
          + case when p_due > p_closing then interval '0' else interval '1 month' end)::date
$$;

create function public._invoice_closing(p_reference date, p_closing smallint, p_due smallint) returns date
language sql immutable set search_path = public, pg_temp as $$
  select _day_in_month((p_reference - case when p_due > p_closing then interval '0' else interval '1 month' end)::date, p_closing)
$$;

create function public._get_or_create_invoice(p_card cards, p_reference date) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid;
begin
  insert into card_invoices (user_id, card_id, reference_month, closing_date, due_date)
  values (p_card.user_id, p_card.id, p_reference,
          _invoice_closing(p_reference, p_card.closing_day, p_card.due_day), _day_in_month(p_reference, p_card.due_day))
  on conflict (card_id, reference_month) do nothing returning id into v_id;
  if v_id is null then
    select id into v_id from card_invoices where card_id = p_card.id and reference_month = p_reference;
  end if;
  return v_id;
end $$;

-- Recalcula o total pelos itens. Faturas vazias e sem pagamento somem.
create function public._recalc_invoices(p_ids uuid[]) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update card_invoices i
     set total_amount = s.total,
         paid_date = case when i.paid_amount > 0 and i.paid_amount >= s.total
                          then coalesce(i.paid_date, (select max(occurred_on) from payment_history where invoice_id = i.id and reversed_at is null)) end
    from (select f.id, coalesce(sum(it.amount), 0) as total
            from card_invoices f left join card_invoice_items it on it.invoice_id = f.id
           where f.id = any (p_ids) group by f.id) s
   where i.id = s.id;
  delete from card_invoices i
   where i.id = any (p_ids) and i.total_amount = 0
     and not exists (select 1 from payment_history where invoice_id = i.id and reversed_at is null);
exception when check_violation then
  raise exception 'Uma das faturas desta compra já foi paga. Desfaça o pagamento da fatura antes de alterar a compra.';
end $$;

-- Distribui as parcelas nas faturas. Os centavos que sobram ficam na 1ª parcela.
create function public._distribute_purchase(p_purchase uuid, p_first_reference date) returns uuid[]
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  p card_purchases; c cards; v_ref date; v_base numeric(14,2); v_first numeric(14,2);
  v_ids uuid[] := '{}'; v_invoice uuid; i integer;
begin
  select * into p from card_purchases where id = p_purchase;
  select * into c from cards where id = p.card_id;
  v_ref   := coalesce(date_trunc('month', p_first_reference)::date, _invoice_reference(p.purchase_date, c.closing_day, c.due_day));
  v_base  := trunc(p.total_amount / p.installments, 2);
  v_first := p.total_amount - v_base * (p.installments - 1);
  for i in p.first_installment .. p.installments loop
    v_invoice := _get_or_create_invoice(c, (v_ref + (i - p.first_installment) * interval '1 month')::date);
    insert into card_invoice_items (user_id, invoice_id, purchase_id, installment_number, amount)
    values (p.user_id, v_invoice, p.id, i, case when i = 1 then v_first else v_base end);
    v_ids := v_ids || v_invoice;
  end loop;
  return v_ids;
end $$;

-- p_first_reference: mês da primeira fatura. Nulo = calculado pela data da compra.
create function public.save_card_purchase(p_id uuid, p_data jsonb, p_first_reference date default null)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_user uuid := _require_user();
  v_old card_purchases; v_ids uuid[] := '{}'; v_old_ref date;
  v_in card_purchases := jsonb_populate_record(null::card_purchases, p_data);
begin
  v_in.installments := coalesce(v_in.installments, 1);
  v_in.first_installment := coalesce(v_in.first_installment, 1);
  if v_in.first_installment not between 1 and v_in.installments then
    raise exception 'A parcela inicial precisa estar entre 1 e o total de parcelas.';
  end if;
  if v_in.total_amount * 100 < v_in.installments then
    raise exception 'O valor é pequeno demais para essa quantidade de parcelas.';
  end if;
  if v_in.category_id is not null and not exists
     (select 1 from categories where id = v_in.category_id and user_id = v_user and kind = 'expense') then
    raise exception 'Escolha uma categoria válida.';
  end if;
  -- A trava no cartão serializa as alterações das faturas dele.
  perform 1 from cards where id = v_in.card_id and user_id = v_user and not is_archived for update;
  if not found then raise exception 'Cartão não encontrado ou arquivado.'; end if;

  select * into v_old from card_purchases where id = p_id for update;
  if not found then
    insert into card_purchases (id, user_id, card_id, category_id, description, purchase_date, total_amount, installments, first_installment, notes)
    values (p_id, v_user, v_in.card_id, v_in.category_id, btrim(v_in.description), v_in.purchase_date, v_in.total_amount,
            v_in.installments, v_in.first_installment, nullif(btrim(v_in.notes), ''));
    perform _recalc_invoices(_distribute_purchase(p_id, p_first_reference));
    return p_id;
  end if;

  if v_old.user_id <> v_user then raise exception 'Compra não encontrada.'; end if;
  if v_old.card_id <> v_in.card_id then raise exception 'Para trocar de cartão, exclua a compra e lance no cartão correto.'; end if;

  select min(i.reference_month) into v_old_ref
    from card_invoice_items it join card_invoices i on i.id = it.invoice_id where it.purchase_id = p_id;

  update card_purchases
     set category_id = v_in.category_id, description = btrim(v_in.description), purchase_date = v_in.purchase_date,
         total_amount = v_in.total_amount, installments = v_in.installments, first_installment = v_in.first_installment,
         notes = nullif(btrim(v_in.notes), '')
   where id = p_id;

  if (v_old.purchase_date, v_old.total_amount, v_old.installments, v_old.first_installment)
     is distinct from (v_in.purchase_date, v_in.total_amount, v_in.installments, v_in.first_installment)
     or (p_first_reference is not null and date_trunc('month', p_first_reference)::date <> v_old_ref) then
    select coalesce(array_agg(invoice_id), '{}') into v_ids from card_invoice_items where purchase_id = p_id;
    delete from card_invoice_items where purchase_id = p_id;
    v_ids := v_ids || _distribute_purchase(p_id, p_first_reference);
    perform _recalc_invoices(v_ids);
  end if;
  return p_id;
end $$;

create function public.delete_card_purchase(p_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_user uuid := _require_user(); v_card uuid; v_ids uuid[];
begin
  select card_id into v_card from card_purchases where id = p_id and user_id = v_user;
  if not found then raise exception 'Compra não encontrada.'; end if;
  perform 1 from cards where id = v_card for update;
  select coalesce(array_agg(invoice_id), '{}') into v_ids from card_invoice_items where purchase_id = p_id;
  delete from card_purchases where id = p_id;
  perform _recalc_invoices(v_ids);
end $$;

-- Aceita pagamento parcial. p_key identifica o envio: repetir não paga de novo.
create function public.pay_invoice(p_key uuid, p_invoice_id uuid, p_account_id uuid, p_amount numeric, p_date date default null, p_method text default null)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_user uuid := _require_user(); v card_invoices; v_card text; v_date date := _check_payment_date(v_user, p_date);
begin
  if p_key is null then raise exception 'Pagamento sem identificação. Abra o formulário novamente.'; end if;
  select * into v from card_invoices where id = p_invoice_id and user_id = v_user for update;
  if not found then raise exception 'Fatura não encontrada.'; end if;
  if exists (select 1 from payment_history where user_id = v_user and idempotency_key = p_key) then return; end if;
  if v.paid_amount >= v.total_amount then raise exception 'Esta fatura já está paga.'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Informe um valor maior que zero.'; end if;
  if p_amount > v.total_amount - v.paid_amount then
    raise exception 'O valor é maior que o restante da fatura. Se houve juros, lance-os como compra no cartão.';
  end if;
  perform _lock_account(v_user, p_account_id);

  select name into v_card from cards where id = v.card_id;
  update card_invoices
     set paid_amount = paid_amount + p_amount,
         paid_date = case when paid_amount + p_amount = total_amount then v_date end
   where id = v.id;
  insert into payment_history (user_id, account_id, direction, amount, occurred_on, source, description, payment_method, invoice_id, idempotency_key)
  values (v_user, p_account_id, 'out', p_amount, v_date, 'invoice', 'Fatura ' || v_card || ' ' || to_char(v.reference_month, 'MM/YYYY'), p_method, v.id, p_key);
end $$;

create function public.undo_invoice_payment(p_payment_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_user uuid := _require_user(); v payment_history;
begin
  select * into v from payment_history
   where id = p_payment_id and user_id = v_user and source = 'invoice' and reversed_at is null for update;
  if not found then raise exception 'Pagamento não encontrado ou já desfeito.'; end if;
  update payment_history set reversed_at = now() where id = v.id;
  update card_invoices set paid_amount = paid_amount - v.amount, paid_date = null where id = v.invoice_id;
end $$;

-- Mudança do dia de fechamento/vencimento vale para faturas ainda abertas.
create function public._card_days_changed() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update card_invoices
     set closing_date = _invoice_closing(reference_month, new.closing_day, new.due_day),
         due_date = _day_in_month(reference_month, new.due_day)
   where card_id = new.id and closing_date >= _user_today(new.user_id) and paid_date is null;
  return null;
end $$;
create trigger cards_dias after update of closing_day, due_day on public.cards
  for each row when (old.closing_day <> new.closing_day or old.due_day <> new.due_day)
  execute function public._card_days_changed();

-- =====================================================================
-- 05 · FINANCIAMENTOS, EMPRÉSTIMOS E CONSÓRCIOS
-- =====================================================================

-- p_paid_count: parcelas quitadas antes de cadastrar o contrato. Ficam marcadas
-- como pagas, sem mexer em saldo nem entrar nas despesas. Só vale na criação.
create function public.save_loan(p_id uuid, p_data jsonb, p_paid_count integer default 0)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_user uuid := _require_user(); v_old loans; v_new boolean;
  v_in loans := jsonb_populate_record(null::loans, p_data);
begin
  if v_in.category_id is not null and not exists
     (select 1 from categories where id = v_in.category_id and user_id = v_user and kind = 'expense') then
    raise exception 'Escolha uma categoria válida.';
  end if;
  select * into v_old from loans where id = p_id for update;
  v_new := not found;
  if v_new then
    if coalesce(p_paid_count, 0) not between 0 and v_in.total_installments then
      raise exception 'As parcelas já pagas não podem passar do total de parcelas.';
    end if;
    insert into loans (id, user_id, name, type, institution, category_id, financed_amount, installment_amount, total_installments, first_due_date, interest_rate, notes)
    values (p_id, v_user, btrim(v_in.name), v_in.type, nullif(btrim(v_in.institution), ''), v_in.category_id, v_in.financed_amount,
            v_in.installment_amount, v_in.total_installments, v_in.first_due_date, v_in.interest_rate, nullif(btrim(v_in.notes), ''));
  else
    if v_old.user_id <> v_user then raise exception 'Financiamento não encontrado.'; end if;
    if exists (select 1 from loan_installments where loan_id = p_id and number > v_in.total_installments and status = 'paid') then
      raise exception 'Há parcelas pagas acima desse total. Aumente a quantidade de parcelas.';
    end if;
    update loans
       set name = btrim(v_in.name), type = v_in.type, institution = nullif(btrim(v_in.institution), ''), category_id = v_in.category_id,
           financed_amount = v_in.financed_amount, installment_amount = v_in.installment_amount, total_installments = v_in.total_installments,
           first_due_date = v_in.first_due_date, interest_rate = v_in.interest_rate, notes = nullif(btrim(v_in.notes), '')
     where id = p_id;
    delete from loan_installments where loan_id = p_id and number > v_in.total_installments;
    if v_old.installment_amount <> v_in.installment_amount then
      update loan_installments set amount = v_in.installment_amount where loan_id = p_id and status = 'pending';
    end if;
    if v_old.first_due_date <> v_in.first_due_date then
      update loan_installments set due_date = (v_in.first_due_date + (number - 1) * interval '1 month')::date
       where loan_id = p_id and status = 'pending';
    end if;
  end if;

  insert into loan_installments (user_id, loan_id, number, amount, due_date, status, paid_date, paid_amount, is_prior)
  select v_user, p_id, n, v_in.installment_amount, d.due,
         case when d.prior then 'paid' else 'pending' end, case when d.prior then d.due end,
         case when d.prior then v_in.installment_amount end, d.prior
  from generate_series(1, v_in.total_installments) n
  cross join lateral (select (v_in.first_due_date + (n - 1) * interval '1 month')::date as due,
                             v_new and n <= coalesce(p_paid_count, 0) as prior) d
  on conflict (loan_id, number) do nothing;
  return p_id;
end $$;

create function public.update_loan_installment(p_id uuid, p_amount numeric, p_due_date date)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_user uuid := _require_user();
begin
  if p_amount is null or p_amount <= 0 or p_due_date is null then raise exception 'Informe valor e vencimento da parcela.'; end if;
  update loan_installments set amount = p_amount, due_date = p_due_date where id = p_id and user_id = v_user and status = 'pending';
  if not found then raise exception 'Parcela não encontrada ou já paga.'; end if;
end $$;

create function public.pay_loan_installment(p_id uuid, p_account_id uuid, p_date date default null, p_amount numeric default null, p_method text default null)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_user uuid := _require_user(); v loan_installments; l loans; v_date date := _check_payment_date(v_user, p_date); v_amount numeric(14,2);
begin
  select * into v from loan_installments where id = p_id and user_id = v_user for update;
  if not found then raise exception 'Parcela não encontrada.'; end if;
  if v.status = 'paid' then raise exception 'Esta parcela já foi paga.'; end if;
  v_amount := coalesce(p_amount, v.amount);
  if v_amount <= 0 then raise exception 'O valor pago precisa ser maior que zero.'; end if;
  perform _lock_account(v_user, p_account_id);
  select * into l from loans where id = v.loan_id;
  update loan_installments set status = 'paid', paid_date = v_date, paid_amount = v_amount where id = p_id;
  insert into payment_history (user_id, account_id, direction, amount, occurred_on, source, description, payment_method, loan_installment_id)
  values (v_user, p_account_id, 'out', v_amount, v_date, 'loan', l.name || ' ' || v.number || '/' || l.total_installments, p_method, p_id);
end $$;

create function public.unpay_loan_installment(p_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_user uuid := _require_user();
begin
  perform 1 from loan_installments where id = p_id and user_id = v_user and status = 'paid' for update;
  if not found then raise exception 'Esta parcela não está paga.'; end if;
  update payment_history set reversed_at = now() where loan_installment_id = p_id and reversed_at is null;
  update loan_installments set status = 'pending', paid_date = null, paid_amount = null, is_prior = false where id = p_id;
end $$;

create function public.set_loan_archived(p_id uuid, p_archived boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_archived and exists (select 1 from loan_installments where loan_id = p_id and user_id = _require_user() and status = 'pending') then
    raise exception 'Ainda há parcelas pendentes. Quite todas antes de arquivar.';
  end if;
  update loans set is_archived = p_archived where id = p_id and user_id = _require_user();
  if not found then raise exception 'Financiamento não encontrado.'; end if;
end $$;

create function public.delete_loan(p_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_user uuid := _require_user();
begin
  perform 1 from loans where id = p_id and user_id = v_user for update;
  if not found then raise exception 'Financiamento não encontrado.'; end if;
  if exists (select 1 from loan_installments i join payment_history h on h.loan_installment_id = i.id and h.reversed_at is null where i.loan_id = p_id) then
    raise exception 'Este financiamento tem pagamentos registrados. Desfaça os pagamentos antes de excluir.';
  end if;
  delete from loans where id = p_id;
end $$;

-- Liga ou desliga os alertas de um compromisso específico.
create function public.set_alerts(p_type text, p_id uuid, p_enabled boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_user uuid := _require_user();
begin
  case p_type
    when 'transaction' then update transactions      set alerts_enabled = p_enabled where id = p_id and user_id = v_user;
    when 'invoice'     then update card_invoices     set alerts_enabled = p_enabled where id = p_id and user_id = v_user;
    when 'loan'        then update loan_installments set alerts_enabled = p_enabled where id = p_id and user_id = v_user;
    else raise exception 'Tipo de compromisso inválido.';
  end case;
end $$;

-- =====================================================================
-- 06 · VIEWS E RELATÓRIOS
-- ---------------------------------------------------------------------
-- security_invoker = true: as views respeitam a RLS de quem consulta.
-- =====================================================================

-- Um registro por compromisso (lançamento, fatura ou parcela).
-- Alimenta painel, calendário e lembretes.
create view public.v_commitments with (security_invoker = true) as
with base as (
  select 'transaction'::text as ref_type, t.id as ref_id, t.user_id, t.kind, t.description as title, t.category_id,
         null::uuid as card_id, null::uuid as loan_id, t.due_date,
         coalesce(t.paid_amount, t.amount) as amount, coalesce(t.paid_amount, 0) as paid_amount,
         t.paid_date, t.status, t.alerts_enabled
    from public.transactions t where t.status <> 'cancelled'
  union all
  select 'invoice', i.id, i.user_id, 'expense', 'Fatura ' || c.name, null, i.card_id, null, i.due_date,
         i.total_amount, i.paid_amount, i.paid_date,
         case when i.paid_amount >= i.total_amount then 'paid' else 'pending' end, i.alerts_enabled
    from public.card_invoices i join public.cards c on c.id = i.card_id where i.total_amount > 0
  union all
  select 'loan', p.id, p.user_id, 'expense', l.name || ' ' || p.number || '/' || l.total_installments, l.category_id, null, p.loan_id, p.due_date,
         coalesce(p.paid_amount, p.amount), coalesce(p.paid_amount, 0), p.paid_date, p.status, p.alerts_enabled
    from public.loan_installments p join public.loans l on l.id = p.loan_id where not p.is_prior
)
select b.ref_type, b.ref_id, b.user_id, b.kind, b.title, b.category_id, b.card_id, b.loan_id, b.due_date, b.amount, b.paid_amount,
       b.amount - b.paid_amount as remaining, b.paid_date, b.alerts_enabled,
       b.due_date - d.today as days_until,
       case when b.status = 'paid' then 'paid' when b.due_date < d.today then 'overdue' else 'pending' end as status
  from base b
  join public.profiles pr on pr.id = b.user_id
  cross join lateral (select (now() at time zone pr.timezone)::date as today) d;

-- Um registro por receita ou despesa, com categoria. A fatura aparece aberta em
-- compras; o pagamento dela não aparece. Soma igual à de v_commitments.
create view public.v_entries with (security_invoker = true) as
select t.user_id, t.kind, 'transaction'::text as source, t.id as ref_id, t.description, t.category_id, t.due_date as entry_date,
       coalesce(t.paid_amount, t.amount) as amount, t.payment_method, null::uuid as card_id, t.status
  from public.transactions t where t.status <> 'cancelled'
union all
select it.user_id, 'expense', 'card', p.id,
       p.description || case when p.installments > 1 then ' ' || it.installment_number || '/' || p.installments else '' end,
       p.category_id, i.due_date, it.amount, 'credit_card', i.card_id,
       case when i.paid_amount >= i.total_amount then 'paid' else 'pending' end
  from public.card_invoice_items it
  join public.card_purchases p on p.id = it.purchase_id
  join public.card_invoices i on i.id = it.invoice_id
union all
select n.user_id, 'expense', 'loan', n.id, l.name || ' ' || n.number || '/' || l.total_installments, l.category_id, n.due_date,
       coalesce(n.paid_amount, n.amount), h.payment_method, null, n.status
  from public.loan_installments n
  join public.loans l on l.id = n.loan_id
  left join public.payment_history h on h.loan_installment_id = n.id and h.reversed_at is null
 where not n.is_prior;

-- Limite: toda parcela futura já ocupa limite; pagar a fatura libera.
create view public.v_cards with (security_invoker = true) as
select c.*, coalesce(i.used, 0) as used_limit, c.credit_limit - coalesce(i.used, 0) as available_limit
  from public.cards c
  left join lateral (select sum(total_amount - paid_amount) as used from public.card_invoices where card_id = c.id) i on true;

create view public.v_card_invoices with (security_invoker = true) as
select i.*, c.name as card_name, c.color as card_color, i.total_amount - i.paid_amount as remaining,
       case when i.total_amount > 0 and i.paid_amount >= i.total_amount then 'paid'
            when i.due_date < d.today then 'overdue'
            when i.closing_date <= d.today then 'closed'
            when i.reference_month > public._invoice_reference(d.today, c.closing_day, c.due_day) then 'future'
            else 'open' end as status
  from public.card_invoices i
  join public.cards c on c.id = i.card_id
  join public.profiles pr on pr.id = i.user_id
  cross join lateral (select (now() at time zone pr.timezone)::date as today) d;

create view public.v_card_items with (security_invoker = true) as
select it.*, i.card_id, i.reference_month from public.card_invoice_items it join public.card_invoices i on i.id = it.invoice_id;

create view public.v_loans with (security_invoker = true) as
select l.*, s.paid_count, l.total_installments - s.paid_count as remaining_count, s.paid_total, s.remaining_total, s.next_due_date
  from public.loans l
  cross join lateral (
    select count(*) filter (where status = 'paid')::int as paid_count,
           coalesce(sum(paid_amount) filter (where status = 'paid'), 0) as paid_total,
           coalesce(sum(amount) filter (where status = 'pending'), 0) as remaining_total,
           min(due_date) filter (where status = 'pending') as next_due_date
      from public.loan_installments where loan_id = l.id) s;

create view public.v_accounts with (security_invoker = true) as
select a.*, coalesce(h.total_in, 0) as total_in, coalesce(h.total_out, 0) as total_out
  from public.accounts a
  left join lateral (select sum(amount) filter (where direction = 'in') as total_in, sum(amount) filter (where direction = 'out') as total_out
                       from public.payment_history where account_id = a.id and reversed_at is null) h on true;

-- Receitas e despesas mês a mês (meses sem movimento aparecem zerados).
create function public.report_monthly(p_from date, p_to date)
returns table (month date, income numeric, expense numeric)
language sql stable set search_path = public, pg_temp as $$
  select m::date, coalesce(sum(e.amount) filter (where e.kind = 'income'), 0), coalesce(sum(e.amount) filter (where e.kind = 'expense'), 0)
    from generate_series(date_trunc('month', p_from), date_trunc('month', p_to), interval '1 month') m
    left join v_entries e on e.entry_date >= m::date and e.entry_date < (m + interval '1 month')::date
                         and e.entry_date between p_from and p_to
   group by m order by m
$$;

-- Tudo que o painel precisa em uma única ida ao servidor.
create function public.dashboard_summary(p_from date, p_to date)
returns jsonb language sql stable set search_path = public, pg_temp as $$
  with period as materialized (select * from v_commitments where due_date between p_from and p_to),
       late as materialized (select * from v_commitments where status = 'overdue' and kind = 'expense')
  select jsonb_build_object(
    'bank_balance', (select coalesce(sum(current_balance), 0) from accounts where not is_archived and include_in_total and type <> 'cash'),
    'cash_balance', (select coalesce(sum(current_balance), 0) from accounts where not is_archived and include_in_total and type = 'cash'),
    'income',        (select coalesce(sum(amount), 0) from period where kind = 'income'),
    'income_received', (select coalesce(sum(amount), 0) from period where kind = 'income' and status = 'paid'),
    'expense',       (select coalesce(sum(amount), 0) from period where kind = 'expense'),
    'pending_total', (select coalesce(sum(remaining), 0) from period where kind = 'expense' and status <> 'paid'),
    'pending_count', (select count(*) from period where kind = 'expense' and status <> 'paid'),
    'paid_total',    (select coalesce(sum(paid_amount), 0) from period where kind = 'expense'),
    'paid_count',    (select count(*) from period where kind = 'expense' and status = 'paid'),
    'overdue_total', (select coalesce(sum(remaining), 0) from late),
    'overdue_count', (select count(*) from late),
    'by_category', (select coalesce(jsonb_agg(x order by x.total desc), '[]') from (
        select e.category_id, coalesce(c.name, 'Sem categoria') as name, sum(e.amount) as total
          from v_entries e left join categories c on c.id = e.category_id
         where e.kind = 'expense' and e.entry_date between p_from and p_to group by 1, 2) x))
$$;

create function public.report_summary(p_from date, p_to date)
returns jsonb language sql stable set search_path = public, pg_temp as $$
  with e as materialized (select * from v_entries where entry_date between p_from and p_to)
  select jsonb_build_object(
    'by_category', (select coalesce(jsonb_agg(x order by x.total desc), '[]') from (
        select coalesce(c.name, 'Sem categoria') as name, sum(e.amount) as total, count(*) as count
          from e left join categories c on c.id = e.category_id where e.kind = 'expense' group by 1) x),
    'by_method', (select coalesce(jsonb_agg(x order by x.total desc), '[]') from (
        select coalesce(payment_method, 'none') as method, sum(amount) as total, count(*) as count
          from e where kind = 'expense' group by 1) x),
    'by_card', (select coalesce(jsonb_agg(x order by x.total desc), '[]') from (
        select c.name, sum(e.amount) as total, count(*) as count
          from e join cards c on c.id = e.card_id group by c.id, c.name) x),
    -- Saldo no fim de cada mês, pelo livro-razão. Meses futuros ficam de fora.
    'balance', (select coalesce(jsonb_agg(x order by x.month), '[]') from (
        select m::date as month,
               (select coalesce(sum(initial_balance), 0) from accounts where include_in_total)
             + (select coalesce(sum(case h.direction when 'in' then h.amount else -h.amount end), 0)
                  from payment_history h join accounts a on a.id = h.account_id and a.include_in_total
                 where h.reversed_at is null and h.occurred_on < (m + interval '1 month')::date) as total
          from generate_series(date_trunc('month', p_from), least(date_trunc('month', p_to), date_trunc('month', now())), interval '1 month') m) x))
$$;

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

-- =====================================================================
-- 08 · SEGURANÇA: RLS E PERMISSÕES
-- ---------------------------------------------------------------------
-- Duas camadas independentes:
--  1) RLS: cada pessoa só enxerga as próprias linhas.
--  2) GRANT: mesmo nas próprias linhas, saldos, pagamentos, faturas e
--     situação só mudam pelas funções transacionais.
-- Este projeto Supabase deve ser exclusivo do aplicativo.
-- =====================================================================

do $$
declare t text;
begin
  foreach t in array array['categories','accounts','recurring_transactions','transactions','cards','card_purchases','card_invoices',
                           'card_invoice_items','loans','loan_installments','transfers','payment_history','notifications',
                           'push_subscriptions','audit_log'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy "le os proprios" on public.%I for select to authenticated using (user_id = (select auth.uid()))', t);
  end loop;
end $$;

alter table public.profiles enable row level security;
create policy "le o proprio perfil"     on public.profiles for select to authenticated using (id = (select auth.uid()));
create policy "altera o proprio perfil" on public.profiles for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));

do $$
declare t text;
begin
  foreach t in array array['categories','accounts','cards'] loop -- cadastros simples: gravação direta
    execute format('create policy "cria os proprios" on public.%I for insert to authenticated with check (user_id = (select auth.uid()))', t);
    execute format('create policy "altera os proprios" on public.%I for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t);
    execute format('create policy "exclui os proprios" on public.%I for delete to authenticated using (user_id = (select auth.uid()))', t);
  end loop;
end $$;
create policy "marca como lida"    on public.notifications      for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "remove o aparelho"  on public.push_subscriptions for delete to authenticated using (user_id = (select auth.uid()));

-- Permissões: começa do zero e libera só o necessário.
revoke all on all tables in schema public from public, anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;

grant select on all tables in schema public to authenticated;
grant select on all tables in schema public to service_role;

grant update (full_name, phone, theme, timezone, notify_enabled, notify_days, notify_overdue, notify_time, notify_overdue_time) on public.profiles to authenticated;
grant insert (id, name, kind, icon), update (name, icon, is_archived), delete on public.categories to authenticated;
grant insert (id, name, institution, type, initial_balance, color, include_in_total, notes),
      update (name, institution, type, initial_balance, color, include_in_total, is_archived, notes), delete on public.accounts to authenticated;
grant insert (id, name, institution, credit_limit, closing_day, due_day, color, notes),
      update (name, institution, credit_limit, closing_day, due_day, color, is_archived, notes), delete on public.cards to authenticated;
grant update (read_at) on public.notifications to authenticated;
grant delete on public.push_subscriptions to authenticated;

grant execute on function
  public.save_transaction(uuid, jsonb, jsonb), public.pay_transaction(uuid, uuid, date, numeric, text), public.unpay_transaction(uuid),
  public.set_transaction_cancelled(uuid, boolean), public.delete_transaction(uuid),
  public.save_recurring(uuid, jsonb), public.set_recurring_active(uuid, boolean), public.delete_recurring(uuid, boolean),
  public.create_transfer(uuid, uuid, uuid, numeric, date, text), public.cancel_transfer(uuid),
  public.save_card_purchase(uuid, jsonb, date), public.delete_card_purchase(uuid),
  public.pay_invoice(uuid, uuid, uuid, numeric, date, text), public.undo_invoice_payment(uuid),
  public.save_loan(uuid, jsonb, integer), public.update_loan_installment(uuid, numeric, date),
  public.pay_loan_installment(uuid, uuid, date, numeric, text), public.unpay_loan_installment(uuid),
  public.set_loan_archived(uuid, boolean), public.delete_loan(uuid), public.set_alerts(text, uuid, boolean),
  public.report_monthly(date, date), public.dashboard_summary(date, date), public.report_summary(date, date),
  public.save_push_subscription(text, text, text, text),
  -- cálculos de data usados por v_card_invoices
  public._invoice_reference(date, smallint, smallint), public._day_in_month(date, integer)
to authenticated;

-- Exclusivas das Edge Functions (service_role).
grant execute on function
  public.generate_due_recurring(integer), public.enqueue_due_notifications(), public.claim_notifications(integer, uuid),
  public.complete_notifications(uuid[], text, text, uuid[], uuid[]), public.create_test_notification(uuid)
to service_role;

-- Objetos criados no futuro também nascem fechados.
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;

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

commit;
