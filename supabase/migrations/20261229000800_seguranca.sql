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
