// Dados de exemplo para conferir as telas no servidor local de testes. Nunca vai para a dist.
window.seed = async () => {
  const { sb, run, rpc } = await import('/js/supabase.js'), M = await import('/js/store.js');
  const id = () => crypto.randomUUID(), A = id(), B = id(), C = id(), D = id(), L = id(), cat = (n) => M.store.categories.find((c) => c.name === n)?.id || null;
  await run(sb.from('accounts').insert({ id: A, name: 'Conta corrente principal', type: 'bank', institution: 'Banco do Brasil', initial_balance: 14850.75, color: '#575a1f' }));
  await run(sb.from('accounts').insert({ id: B, name: 'Carteira', type: 'cash', initial_balance: 230, color: '#a9771c' }));
  await run(sb.from('cards').insert({ id: C, name: 'Visa principal', institution: 'Nubank', credit_limit: 12000, closing_day: 28, due_day: 7, color: '#5b4a8a' }));
  await run(sb.from('cards').insert({ id: D, name: 'Mastercard Black', institution: 'Itaú', credit_limit: 30000, closing_day: 20, due_day: 1, color: '#2a2616' }));
  const tx = (d, a, day, c, kind = 'expense', paid = false) => rpc('save_transaction', { p_id: id(), p_data: { kind, description: d, amount: a, due_date: ui.day(day), category_id: cat(c), payment_method: 'pix', account_id: paid ? A : null, notes: null, alerts_enabled: kind === 'expense' }, p_pay: paid ? { account_id: A, date: ui.day(Math.min(day, 0)), method: 'pix' } : null });
  await tx('Aluguel do apartamento da Rua das Laranjeiras', 12850.9, -3, 'Aluguel'); await tx('Conta de luz', 318.42, 0, 'Energia'); await tx('Internet', 129.9, 1, 'Internet');
  await tx('Condomínio', 980, 2, 'Condomínio', 'expense', true); await tx('Escola', 2450, -10, 'Escola', 'expense', true); await tx('Salário', 9800, -20, 'Salário', 'income', true); await tx('Freelance projeto', 3200, 1, 'Freelance', 'income');
  for (const m of [1, 2, 3, 4]) { await tx('Salário', 9800, -20 - 30 * m, 'Salário', 'income', true); await tx('Aluguel', 5200 + m * 640, -25 - 30 * m, 'Aluguel', 'expense', true); }
  await rpc('save_recurring', { p_id: id(), p_data: { kind: 'expense', description: 'Plano de saúde da família', amount: 1489.9, start_date: ui.day(1), frequency: 'monthly', category_id: null, payment_method: null, account_id: null, notes: null, alerts_enabled: true } });
  const buy = (card, d, v, day, n, c) => rpc('save_card_purchase', { p_id: id(), p_data: { card_id: card, description: d, total_amount: v, purchase_date: ui.day(day), installments: n, first_installment: 1, category_id: cat(c), notes: null }, p_first_reference: null });
  await buy(C, 'Geladeira duplex inox na loja do shopping', 5499.9, -5, 10, 'Compras'); await buy(C, 'Supermercado', 642.35, -2, 1, 'Alimentação'); await buy(D, 'Passagens aéreas', 7320, -8, 6, 'Lazer');
  await rpc('save_loan', { p_id: L, p_data: { name: 'Financiamento do carro da família', type: 'vehicle', institution: 'Banco Santander', financed_amount: 68000, installment_amount: 1890.45, total_installments: 48, first_due_date: ui.day(-150), interest_rate: 1.4, category_id: null, notes: null }, p_paid_count: 4 });
  await M.changed();
  window.__ids = { A, C, D, L };
  return __ids;
};
