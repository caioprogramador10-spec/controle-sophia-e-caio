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
