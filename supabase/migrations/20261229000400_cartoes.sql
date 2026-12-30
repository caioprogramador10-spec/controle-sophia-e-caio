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
