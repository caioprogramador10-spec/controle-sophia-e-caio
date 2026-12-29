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
