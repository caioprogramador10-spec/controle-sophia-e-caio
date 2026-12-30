// Edge Functions reais rodando no Deno, contra o banco real e um serviço de push falso
// que decifra a mensagem como o navegador faria (biblioteca http_ece).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { createECDH, randomBytes, webcrypto, createPublicKey, verify } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import * as ece from 'http_ece';
import { startServer, SERVICE_KEY } from './local-server.mjs';
import { as, newUser } from './db.mjs';

const CRON = 'segredo-do-agendador-de-teste-123';
const root = fileURLToPath(new URL('..', import.meta.url));
const deno = createRequire(import.meta.url).resolve('deno/bin.cjs');
const children = [];
let app, push, user, U, vapid, received = [], answer = 201;
const ecdh = createECDH('prime256v1'); ecdh.generateKeys();
const authSecret = randomBytes(16);

async function runFunction(name, env) {
  const child = spawn(process.execPath, [deno, 'run', '--no-config', '--node-modules-dir=none', '--allow-net', '--allow-env', `supabase/functions/${name}/index.ts`], { cwd: root, env: { ...process.env, ...env, NO_COLOR: '1' } });
  children.push(child);
  return new Promise((ok, no) => {
    let log = '';
    const read = (d) => { log += d; const m = log.match(/http:\/\/[^\s/]+:(\d+)/); if (m) ok(`http://127.0.0.1:${m[1]}/`); };
    child.stdout.on('data', read); child.stderr.on('data', read);
    child.on('exit', () => no(new Error(log)));
  });
}
const call = (url, headers = {}, body = {}) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
let reminders, recurring;

before(async () => {
  const k = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
  vapid = { pub: Buffer.from(await webcrypto.subtle.exportKey('raw', k.publicKey)).toString('base64url'), priv: (await webcrypto.subtle.exportKey('jwk', k.privateKey)).d };
  app = await startServer({ port: 0 });
  push = createServer(async (req, res) => { const c = []; for await (const x of req) c.push(x); received.push({ path: req.url, headers: req.headers, body: Buffer.concat(c) }); res.writeHead(answer); res.end(); });
  await new Promise((ok) => push.listen(0, '127.0.0.1', ok));
  const origin = `http://127.0.0.1:${push.address().port}`;
  const env = { SUPABASE_URL: `http://127.0.0.1:${app.port}`, SUPABASE_SECRET_KEYS: JSON.stringify({ default: SERVICE_KEY }), SUPABASE_SERVICE_ROLE_KEY: '', CRON_SECRET: CRON, VAPID_PUBLIC_KEY: vapid.pub, VAPID_PRIVATE_KEY: vapid.priv, VAPID_SUBJECT: 'mailto:teste@exemplo.test', PUSH_TEST_ORIGIN: origin, DENO_SERVE_ADDRESS: 'tcp:127.0.0.1:0' };
  [reminders, recurring] = await Promise.all([runFunction('send-reminders', env), runFunction('generate-recurring', env)]);
  user = await newUser(app.db, 'push@exemplo.test'); U = as(app.db, user);
  await U.q(`update profiles set notify_time='00:00', notify_overdue_time='00:00'`);
  await U.q('select save_push_subscription($1,$2,$3,$4)', [`${origin}/aparelho`, ecdh.getPublicKey('base64url'), authSecret.toString('base64url'), 'Teste']);
}, { timeout: 120000 });
after(async () => { children.forEach((c) => c.kill()); push.close(); await app.close(); });

const open = (r) => JSON.parse(ece.decrypt(r.body, { version: 'aes128gcm', privateKey: ecdh, authSecret: authSecret.toString('base64url') }).toString());
const bill = (name, days) => app.db.query(`select set_config('request.jwt.claims',$1,false)`, [JSON.stringify({ sub: user })]).then(() => app.db.query(`select save_transaction(gen_random_uuid(), jsonb_build_object('kind','expense','description',$1::text,'amount',89.9,'due_date',_user_today($2)+$3::int))`, [name, user, days]));

test('sem segredo válido ninguém dispara as funções', async () => {
  for (const url of [reminders, recurring]) { assert.equal((await call(url)).status, 401); assert.equal((await call(url, { 'x-cron-secret': 'errado' })).status, 401); }
});

test('lembrete chega cifrado, assinado e uma única vez', async () => {
  await bill('Conta de luz', 1);
  const first = await (await call(reminders, { 'x-cron-secret': CRON })).json();
  assert.deepEqual([first.created, first.sent], [1, 1]);
  assert.equal(received.length, 1);
  const msg = open(received[0]);
  assert.equal(msg.title, 'Vence amanhã: Conta de luz'); assert.match(msg.body, /^R\$ 89,90, vencimento em/); assert.match(msg.url, /^#\/contas\?id=/);
  const [, jwt, k] = received[0].headers.authorization.match(/^vapid t=(.+), k=(.+)$/), [h, p, s] = jwt.split('.');
  const raw = Buffer.from(k, 'base64url');
  const key = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') } });
  assert.ok(verify('sha256', Buffer.from(`${h}.${p}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url')), 'assinatura VAPID válida');
  assert.equal(JSON.parse(Buffer.from(p, 'base64url')).aud, `http://127.0.0.1:${push.address().port}`);
  const again = await (await call(reminders, { 'x-cron-secret': CRON })).json();
  assert.deepEqual([again.created, again.sent, received.length], [0, 0, 1]);
});

test('falha temporária é reenviada; muitos avisos viram um resumo', async () => {
  received = []; answer = 503;
  await bill('Aluguel', 0);
  assert.equal((await (await call(reminders, { 'x-cron-secret': CRON })).json()).failed, 1);
  answer = 201;
  assert.equal((await (await call(reminders, { 'x-cron-secret': CRON })).json()).sent, 1);
  received = [];
  for (const n of ['A', 'B', 'C', 'D', 'E']) await bill(n, 3);
  await call(reminders, { 'x-cron-secret': CRON });
  assert.equal(received.length, 1); assert.equal(open(received[0]).title, '5 contas precisam da sua atenção');
});

test('teste pelo app e remoção de aparelho que não existe mais', async () => {
  const jwt = `Bearer x.${Buffer.from(JSON.stringify({ sub: user, role: 'authenticated' })).toString('base64url')}.y`;
  received = [];
  assert.equal((await call(reminders, { authorization: jwt }, { action: 'test' })).status, 200);
  assert.equal(open(received[0]).title, 'Notificações funcionando');
  answer = 410;
  const gone = await call(reminders, { authorization: jwt }, { action: 'test' });
  assert.equal(gone.status, 409); assert.match((await gone.json()).error, /Nenhum aparelho/);
  assert.equal(await U.val('select count(*)::int from push_subscriptions'), 0);
});

test('função de recorrência gera lançamentos sem duplicar', async () => {
  await app.db.query(`insert into recurring_transactions (user_id,kind,description,amount,frequency,start_date) values ($1,'expense','Netflix',55,'monthly',_user_today($1))`, [user]);
  const one = await (await call(recurring, { 'x-cron-secret': CRON })).json();
  assert.ok(one.created >= 3); assert.equal(one.failed, 0);
  assert.equal((await (await call(recurring, { 'x-cron-secret': CRON })).json()).created, 0);
});

test('chaves privadas não estão nos arquivos públicos', async () => {
  const { readFileSync, readdirSync } = await import('node:fs');
  for (const f of readdirSync(`${root}/js`).filter((x) => x.endsWith('.js'))) assert.doesNotMatch(readFileSync(`${root}/js/${f}`, 'utf8'), /sb_secret_\w|VAPID_PRIVATE_KEY\s*[:=]\s*['"]\w/, f);
});
