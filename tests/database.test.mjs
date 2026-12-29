import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID as uuid } from 'node:crypto';
import { createDb, as, newUser } from './db.mjs';

let db, ana, bia, A, B, today;
const day = (n) => { const d = new Date(today + 'T12:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const D = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : v);
const balance = async (u, id) => Number(await u.val('select current_balance from accounts where id=$1', [id]));
const account = (u, name, initial, type = 'bank') => u.val('insert into accounts (name,type,initial_balance) values ($1,$2,$3) returning id', [name, type, initial]);
const cat = (u, name) => u.val('select id from categories where name=$1', [name]);
const bill = async (u, data, pay = null, id = uuid()) => { await u.q('select save_transaction($1,$2,$3)', [id, { kind: 'expense', description: 'Conta', amount: 100, due_date: today, ...data }, pay]); return id; };

before(async () => {
  db = await createDb();
  ana = await newUser(db, 'ana@exemplo.test'); bia = await newUser(db, 'bia@exemplo.test');
  A = as(db, ana); B = as(db, bia);
  today = D(await db.query('select _user_today($1) d', [ana]).then((r) => r.rows[0].d));
});

test('cadastro cria perfil e categorias', async () => {
  assert.equal(await A.val('select full_name from profiles'), 'Teste');
  assert.equal(Number(await A.val('select count(*) from categories')), 22);
});

test('pagamento atualiza saldo uma única vez e estorno devolve', async () => {
  const acc = await account(A, 'Banco', 1000);
  const id = await bill(A, { amount: 150.55, account_id: acc });
  await A.q('select pay_transaction($1,$2)', [id, acc]);
  assert.equal(await balance(A, acc), 849.45);
  await assert.rejects(A.q('select pay_transaction($1,$2)', [id, acc]), /já foi paga/);
  assert.equal(await balance(A, acc), 849.45);
  await assert.rejects(bill(A, { amount: 200, account_id: acc }, null, id), /Desfaça o pagamento/);
  await A.q('select unpay_transaction($1)', [id]);
  assert.equal(await balance(A, acc), 1000);
  await A.q('select pay_transaction($1,$2,$3,$4)', [id, acc, day(-1), 160]); // com juros
  assert.equal(await balance(A, acc), 840);
  await A.q('select delete_transaction($1)', [id]);
  assert.equal(await balance(A, acc), 1000);
  assert.equal(Number(await A.val('select count(*) from payment_history where account_id=$1', [acc])), 2, 'histórico preservado');
});

test('pagamentos simultâneos: só um é aceito', async () => {
  const acc = await account(A, 'Corrida', 500);
  const id = await bill(A, { amount: 100 });
  const r = await Promise.allSettled([1, 2, 3].map(() => A.q('select pay_transaction($1,$2)', [id, acc])));
  assert.equal(r.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal(await balance(A, acc), 400);
});

test('reenvio do formulário não duplica; cancelar e reabrir', async () => {
  const acc = await account(A, 'Reenvio', 100);
  const id = uuid(), pay = { account_id: acc, date: today };
  await bill(A, { amount: 30 }, pay, id); 
  await assert.rejects(bill(A, { amount: 30 }, pay, id), /Desfaça/); // conta mudou de nula para a usada: recusado, sem duplicar
  await bill(A, { amount: 30, account_id: acc }, pay, id);
  assert.equal(await balance(A, acc), 70);
  const c = await bill(A, {});
  await A.q('select set_transaction_cancelled($1,true)', [c]);
  await assert.rejects(A.q('select pay_transaction($1,$2)', [c, acc]), /cancelado/);
  assert.equal(Number(await A.val('select count(*) from v_commitments where ref_id=$1', [c])), 0);
  await A.q('select set_transaction_cancelled($1,false)', [c]);
});

test('validações do banco', async () => {
  const acc = await account(A, 'Valida', 0);
  await assert.rejects(bill(A, { amount: -5 }));
  await assert.rejects(bill(A, { description: '   ' }));
  const id = await bill(A, {});
  await assert.rejects(A.q('select pay_transaction($1,$2,$3)', [id, acc, day(2)]), /futuro/);
  await assert.rejects(A.q(`update profiles set timezone='Lua/Base'`), /Fuso/);
});

test('isolamento entre usuários e escrita direta bloqueada', async () => {
  const acc = await account(A, 'Privada', 50), accB = await account(B, 'Da Bia', 10);
  const id = await bill(A, {});
  for (const t of ['accounts', 'transactions', 'v_commitments', 'v_entries', 'audit_log', 'categories', 'v_accounts'])
    assert.equal(Number(await B.val(`select count(*) from ${t} where user_id=$1`, [ana])), 0, t);
  assert.equal(Number(await B.val('select count(*) from profiles')), 1);
  await assert.rejects(B.q('select pay_transaction($1,$2)', [id, accB]), /não encontrado/);
  await assert.rejects(A.q('select pay_transaction($1,$2)', [id, accB]), /Conta não encontrada/);
  await assert.rejects(B.q('select delete_transaction($1)', [id]), /não encontrado/);
  await assert.rejects(bill(B, {}, null, id), /não encontrado/);
  await assert.rejects(bill(A, { account_id: accB }), /foreign key/);
  for (const sql of [`update accounts set current_balance=999999`, `update transactions set status='paid'`, `delete from payment_history`,
    `insert into payment_history (user_id,account_id,direction,amount,occurred_on,source,description) values ('${ana}','${acc}','in',1,now(),'transfer','x')`,
    `select enqueue_due_notifications()`, `select claim_notifications()`, `select _pay_transaction('${ana}','${id}','${acc}',null,null,null)`,
    `insert into accounts (user_id,name,type) values ('${bia}','x','cash')`, `insert into audit_log (user_id) values ('${ana}')`])
    await assert.rejects(A.q(sql), /permission denied/, sql);
  await B.q(`update accounts set name='invadida' where id=$1`, [acc]);
  assert.equal(await A.val('select name from accounts where id=$1', [acc]), 'Privada');
  const anon = as(db, null, 'anon');
  await assert.rejects(anon.q('select * from accounts'), /permission denied/);
  await assert.rejects(anon.q('select delete_transaction($1)', [id]), /permission denied/);
  const semRls = (await db.query(`select relname from pg_class where relnamespace='public'::regnamespace and relkind='r' and not relrowsecurity`)).rows;
  assert.deepEqual(semRls, []);
});

test('transferência: move saldo, não é receita nem despesa, não duplica', async () => {
  const a = await account(A, 'Origem', 500), b = await account(A, 'Destino', 0, 'cash'), id = uuid();
  const before = await A.one('select count(*) c, sum(amount) s from v_entries');
  await A.q('select create_transfer($1,$2,$3,$4)', [id, a, b, 200]);
  await A.q('select create_transfer($1,$2,$3,$4)', [id, a, b, 200]);
  assert.deepEqual([await balance(A, a), await balance(A, b)], [300, 200]);
  assert.deepEqual(await A.one('select count(*) c, sum(amount) s from v_entries'), before);
  await A.q('select cancel_transfer($1)', [id]);
  assert.deepEqual([await balance(A, a), await balance(A, b)], [500, 0]);
  await assert.rejects(A.q('select cancel_transfer($1)', [id]), /já desfeita/);
  await assert.rejects(A.q('select create_transfer($1,$2,$2,10)', [uuid(), a]), /diferentes/);
});

test('recorrência: fim de mês, limite, sem duplicar, pausa e exclusão', async () => {
  const dates = (await db.query(`select _occurrence_date('2027-01-31','monthly',i) d from generate_series(0,3) i`)).rows.map((r) => D(r.d));
  assert.deepEqual(dates, ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']);
  const id = uuid(), base = { kind: 'expense', description: 'Internet', amount: 99.9, frequency: 'weekly', start_date: today, max_occurrences: 5 };
  const count = () => A.val('select count(*)::int from transactions where recurring_id=$1', [id]);
  await A.q('select save_recurring($1,$2)', [id, base]);
  assert.equal(await count(), 5);
  await db.query('select generate_due_recurring()'); await db.query('select generate_due_recurring()');
  assert.equal(await count(), 5);
  // Excluir uma ocorrência não a traz de volta
  await A.q('select delete_transaction(id) from transactions where recurring_id=$1 and occurrence_date=$2', [id, day(7)]);
  await db.query('select generate_due_recurring()');
  assert.equal(await count(), 4);
  // Editar valor vale para os pendentes; pago fica como estava
  const acc = await account(A, 'Rec', 1000);
  await A.q('select pay_transaction(id,$2) from transactions where recurring_id=$1 and occurrence_date=$3', [id, acc, today]);
  await A.q('select save_recurring($1,$2)', [id, { ...base, amount: 120 }]);
  assert.deepEqual((await A.q('select distinct status, amount::float a from transactions where recurring_id=$1 order by 1', [id])), [{ status: 'paid', a: 99.9 }, { status: 'pending', a: 120 }]);
  // Mudar a frequência refaz só o futuro
  await A.q('select save_recurring($1,$2)', [id, { ...base, amount: 120, frequency: 'monthly', max_occurrences: null, end_date: day(400) }]);
  assert.ok(await count() >= 3 && await count() <= 4);
  await A.q('select set_recurring_active($1,false)', [id]); await A.q('select set_recurring_active($1,true)', [id]);
  await A.q('select delete_recurring($1,true)', [id]);
  assert.equal(await A.val(`select count(*)::int from transactions where description='Internet'`), 1, 'pago é preservado');
});

test('cartão: fatura correta, parcelas, limite, pagamento sem dupla contagem', async () => {
  const ref = async (d, c, v) => D((await db.query('select _invoice_reference($1::date,$2::smallint,$3::smallint) r', [d, c, v])).rows[0].r);
  assert.equal(await ref('2027-01-09', 10, 20), '2027-01-01');
  assert.equal(await ref('2027-01-10', 10, 20), '2027-02-01');
  assert.equal(await ref('2027-01-27', 28, 5), '2027-02-01');
  assert.equal(await ref('2027-12-28', 28, 5), '2028-02-01');
  assert.equal(await ref('2027-02-27', 31, 10), '2027-03-01');
  assert.equal(await ref('2027-02-28', 31, 10), '2027-04-01');

  const card = await A.val(`insert into cards (name,credit_limit,closing_day,due_day) values ('Visa',1000,10,20) returning id`);
  const acc = await account(A, 'Paga cartão', 1000), id = uuid();
  const purchase = { card_id: card, description: 'Notebook', purchase_date: today, total_amount: 100, installments: 3 };
  await A.q('select save_card_purchase($1,$2)', [id, purchase]); await A.q('select save_card_purchase($1,$2)', [id, purchase]);
  const inv = () => A.q('select id, reference_month, total_amount::float t, paid_amount::float p, status from v_card_invoices where card_id=$1 order by reference_month', [card]);
  const limit = async () => Number(await A.val('select available_limit from v_cards where id=$1', [card]));
  assert.deepEqual((await inv()).map((i) => i.t), [33.34, 33.33, 33.33]);
  assert.deepEqual((await inv()).map((i) => i.status), ['open', 'future', 'future']);
  assert.equal(await limit(), 900);

  const totals = () => A.one('select sum(amount)::float s from v_entries where card_id=$1', [card]);
  const first = (await inv())[0], key = uuid();
  const pay = (amount, k = uuid()) => A.q('select pay_invoice($1,$2,$3,$4)', [k, first.id, acc, amount]);
  await pay(20, key); await pay(20, key); // reenvio
  assert.equal(await balance(A, acc), 980);
  await assert.rejects(pay(50), /maior que o restante/);
  await pay(13.34);
  assert.equal((await inv())[0].status, 'paid');
  assert.equal(await balance(A, acc), 966.66); assert.equal(await limit(), 933.34);
  assert.equal((await totals()).s, 100, 'pagar a fatura não cria despesa');
  await assert.rejects(pay(1), /já está paga/);
  await assert.rejects(A.q('select delete_card_purchase($1)', [id]), /já foi paga/);
  await assert.rejects(A.q('select save_card_purchase($1,$2)', [id, { ...purchase, total_amount: 60 }]), /já foi paga/);
  await A.q('select save_card_purchase($1,$2)', [id, { ...purchase, description: 'Notebook novo' }]);
  for (const p of await A.q('select id from payment_history where invoice_id=$1 and reversed_at is null', [first.id])) await A.q('select undo_invoice_payment($1)', [p.id]);
  assert.equal(await balance(A, acc), 1000);
  await A.q('select delete_card_purchase($1)', [id]);
  assert.equal(await limit(), 1000); assert.equal((await inv()).length, 0);

  // Compra já em andamento: 4ª parcela em diante
  await A.q('select save_card_purchase($1,$2)', [uuid(), { ...purchase, total_amount: 1000, installments: 10, first_installment: 4 }]);
  assert.equal((await inv()).length, 7); assert.equal(await limit(), 300);
  await A.q('update cards set due_day=25 where id=$1', [card]);
  assert.equal(Number(await A.val('select count(distinct extract(day from due_date)) from card_invoices where card_id=$1', [card])), 1);
});

test('financiamento: parcelas, já pagas, pagamento e edição', async () => {
  const id = uuid(), acc = await account(A, 'Fin', 5000);
  const loan = { name: 'Carro', type: 'vehicle', financed_amount: 10000, installment_amount: 500, total_installments: 24, first_due_date: day(-60) };
  await A.q('select save_loan($1,$2,$3)', [id, loan, 2]);
  const v = () => A.one('select paid_count, remaining_count, remaining_total::float r from v_loans where id=$1', [id]);
  assert.deepEqual(await v(), { paid_count: 2, remaining_count: 22, r: 11000 });
  assert.equal(await balance(A, acc), 5000);
  const third = await A.val('select id from loan_installments where loan_id=$1 and number=3', [id]);
  await A.q('select pay_loan_installment($1,$2,$3,$4)', [third, acc, today, 480]);
  await assert.rejects(A.q('select pay_loan_installment($1,$2)', [third, acc]), /já foi paga/);
  assert.equal(await balance(A, acc), 4520);
  await A.q('select save_loan($1,$2)', [id, { ...loan, installment_amount: 550, total_installments: 12 }]);
  assert.deepEqual(await v(), { paid_count: 3, remaining_count: 9, r: 4950 });
  await assert.rejects(A.q('select save_loan($1,$2)', [id, { ...loan, total_installments: 2 }]), /parcelas pagas acima/);
  await assert.rejects(A.q('select delete_loan($1)', [id]), /pagamentos registrados/);
  await A.q('select unpay_loan_installment($1)', [third]);
  assert.equal(await balance(A, acc), 5000);
  await A.q('select delete_loan($1)', [id]);
});

test('painel e relatórios batem entre si', async () => {
  const s = await A.val('select dashboard_summary($1,$2)', [day(-400), day(400)]);
  const entries = Number(await A.val(`select sum(amount) from v_entries where kind='expense' and entry_date between $1 and $2`, [day(-400), day(400)]));
  assert.equal(s.expense, entries);
  assert.equal(Number(s.by_category.reduce((t, c) => t + c.total, 0).toFixed(2)), s.expense);
  const m = await A.q('select sum(expense)::float e from report_monthly($1,$2)', [day(-400), day(400)]);
  assert.equal(m[0].e, s.expense);
  const r = await A.val('select report_summary($1,$2)', [day(-400), day(400)]);
  const total = Number(await A.val('select sum(current_balance) from accounts'));
  assert.equal(Number(r.balance.at(-1).total), total);
  // Saldo gravado = inicial + livro-razão, em todas as contas
  assert.equal(Number(await A.val('select count(*) from v_accounts where current_balance <> initial_balance + total_in - total_out')), 0);
});

test('notificações: cada alerta uma vez, respeitando preferências', async () => {
  const user = await newUser(db, 'caio@exemplo.test'), U = as(db, user);
  await U.q(`update profiles set notify_time='00:00', notify_overdue_time='00:00'`);
  for (const n of [-2, 0, 1, 2, 3, 7, 8]) await bill(U, { due_date: day(n), description: `D${n}`, amount: 1234.5 });
  await bill(U, { due_date: today, description: 'silenciada', alerts_enabled: false });
  await bill(U, { due_date: today, kind: 'income', description: 'receita' });
  await db.query('select enqueue_due_notifications()'); await db.query('select enqueue_due_notifications()');
  const list = await U.q('select alert_type, title, body from notifications order by alert_type');
  assert.deepEqual(list.map((n) => n.alert_type), ['d0', 'd1', 'd3', 'd7', 'overdue']);
  assert.match(list[0].body, /^R\$ 1\.234,50, vencimento em \d\d\/\d\d\/\d{4}$/);
  // Paga antes do envio: sai da fila. Reserva não entrega a mesma duas vezes.
  const acc = await account(U, 'X', 0);
  await U.q(`select pay_transaction(id,$1) from transactions where description='D0'`, [acc]);
  const claim = async () => (await db.query('select claim_notifications(100,$1) c', [user])).rows[0].c;
  const first = await claim();
  assert.equal(first.length, 4); assert.equal((await claim()).length, 0);
  await db.query(`select complete_notifications($1,'retry','falha')`, [first.map((n) => n.id)]);
  assert.equal((await claim()).length, 4);
  await U.q('update profiles set notify_enabled=false');
  await U.q('update notifications set read_at=now()');
  await assert.rejects(U.q(`update notifications set push_status='pending'`), /permission denied/);
});

test('agendamento usa os segredos do Vault e excluir usuário limpa tudo', async () => {
  await assert.rejects(db.query(`select _call_edge_function('send-reminders')`), /Vault/);
  await db.exec(`insert into vault.decrypted_secrets values ('project_url','https://x.supabase.co/'),('cron_secret','abc')`);
  for (const j of (await db.query('select command from cron.job')).rows) await db.query(j.command);
  const calls = (await db.query('select url, headers from net.calls order by url')).rows;
  assert.deepEqual(calls.map((c) => c.url), ['https://x.supabase.co/functions/v1/generate-recurring', 'https://x.supabase.co/functions/v1/send-reminders']);
  assert.equal(calls[0].headers['x-cron-secret'], 'abc');
  await db.query('delete from auth.users where id=$1', [ana]);
  assert.equal(Number((await db.query('select count(*) from payment_history where user_id=$1', [ana])).rows[0].count), 0);
});
