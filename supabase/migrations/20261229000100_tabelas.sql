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
