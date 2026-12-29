// Ambiente local completo para testes: "npm run dev" e abra http://localhost:5173
// PostgreSQL real (PGlite) com as migrations do projeto, imitando as partes do Supabase
// que o app usa (Auth e REST). Não é para produção: senhas ficam em texto simples.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createDb } from './db.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2' };
const ident = (s) => { if (!/^[a-z_][a-z0-9_]*$/.test(s)) throw Object.assign(new Error('identificador inválido'), { status: 400 }); return `"${s}"`; };
export const SERVICE_KEY = 'service-key-de-teste';

export async function startServer({ port = 5173, dataDir, vapidPublicKey = '', functionsUrl } = {}) {
  const db = await createDb(dataDir);
  const sessions = new Map(); // refresh token -> id do usuário
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const token = (id) => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: id, role: 'authenticated', aud: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 })}.teste`;
  const userJson = (u) => ({ id: u.id, email: u.email, aud: 'authenticated', role: 'authenticated', user_metadata: u.raw_user_meta_data, app_metadata: {}, created_at: u.created_at });
  const session = (u) => { const r = randomUUID(); sessions.set(r, u.id); return { access_token: token(u.id), token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: r, user: userJson(u) }; };
  const claims = (req) => {
    try { const c = JSON.parse(Buffer.from(req.headers.authorization.split('.')[1], 'base64url')); if (c.sub) return c; } catch { /* sem sessão */ }
    return { role: req.headers.apikey === SERVICE_KEY ? 'service_role' : 'anon' };
  };

  async function authApi(path, req, body) {
    const find = async (sql, p) => (await db.query(`select * from auth.users where ${sql}`, p)).rows[0];
    const error = (status, code, msg) => ({ status, body: { code: status, error_code: code, msg } });
    if (path === 'signup') {
      if (await find('email=$1', [body.email])) return error(422, 'user_already_exists', 'existe');
      const u = (await db.query('insert into auth.users (email, encrypted_password, raw_user_meta_data) values ($1,$2,$3) returning *', [body.email, body.password, body.data ?? {}])).rows[0];
      return { body: session(u) };
    }
    if (path.startsWith('token')) {
      const grant = new URL(req.url, 'http://x').searchParams.get('grant_type');
      const u = grant === 'password' ? await find('email=$1 and encrypted_password=$2', [body.email, body.password]) : await find('id=$1', [sessions.get(body.refresh_token) ?? randomUUID()]);
      return u ? { body: session(u) } : error(400, 'invalid_credentials', 'inválido');
    }
    if (path === 'user') {
      const id = claims(req).sub, u = id && await find('id=$1', [id]);
      if (!u) return error(401, 'session_not_found', 'sem sessão');
      if (req.method === 'PUT' && body.password) await db.query('update auth.users set encrypted_password=$2 where id=$1', [id, body.password]);
      return { body: userJson(u) };
    }
    return { status: path.startsWith('logout') ? 204 : 200, body: {} }; // logout, recover, resend
  }

  // Subconjunto do PostgREST usado pelo app.
  const RESERVED = ['select', 'order', 'limit', 'offset', 'columns'];
  function where(params, values) {
    const push = (v) => `$${values.push(v)}`;
    const cond = [];
    for (const [col, raw] of params) {
      if (RESERVED.includes(col)) continue;
      let [, not, op, v] = raw.match(/^(not\.)?([a-z]+)\.(.*)$/s);
      const c = ident(col), sqlOp = { eq: '=', neq: '<>', lt: '<', lte: '<=', gt: '>', gte: '>=' }[op];
      const s = op === 'is' ? `${c} is ${{ null: 'null', true: 'true', false: 'false' }[v]}` : op === 'in' ? `${c}::text = any(${push(v.slice(1, -1).split(',').map((x) => x.replace(/^"|"$/g, '')))}::text[])` : `${c} ${sqlOp} ${push(v)}`;
      cond.push(not ? `not (${s})` : s);
    }
    return cond.length ? ` where ${cond.join(' and ')}` : '';
  }
  async function restApi(path, req, body) {
    const url = new URL(req.url, 'http://x'), who = claims(req), values = [];
    const one = req.headers.accept?.includes('vnd.pgrst.object');
    return db.transaction(async (tx) => {
      await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(who)]);
      await tx.exec(`set local role ${who.role}`);
      if (path.startsWith('rpc/')) {
        const name = path.slice(4), keys = Object.keys(body ?? {});
        const setof = (await tx.query('select proretset from pg_proc where proname=$1', [name])).rows[0]?.proretset;
        const call = `public.${ident(name)}(${keys.map((k, i) => `${ident(k)} => $${i + 1}`).join(', ')})`;
        const r = await tx.query(setof ? `select coalesce(json_agg(t), '[]') as r from ${call} t` : `select to_json(${call}) as r`, keys.map((k) => (body[k] !== null && typeof body[k] === 'object' && !Array.isArray(body[k]) ? JSON.stringify(body[k]) : body[k])));
        return { body: r.rows[0].r };
      }
      const table = `public.${ident(path)}`;
      if (req.method === 'GET') {
        const cols = (url.searchParams.get('select') || '*').split(',').map((c) => (c === '*' ? '*' : ident(c))).join(',');
        let sql = `select ${cols} from ${table}${where(url.searchParams, values)}`;
        const order = url.searchParams.get('order');
        if (order) sql += ` order by ${order.split(',').map((o) => { const [c, d] = o.split('.'); return `${ident(c)} ${d === 'desc' ? 'desc' : 'asc'}`; }).join(',')}`;
        sql += ` limit ${Math.min(Number(url.searchParams.get('limit')) || 1000, 1000)} offset ${Number(url.searchParams.get('offset')) || 0}`;
        const rows = (await tx.query(`select coalesce(json_agg(t), '[]') as r from (${sql}) t`, values)).rows[0].r;
        if (one && rows.length !== 1) return { status: 406, body: { code: 'PGRST116', message: 'esperava uma linha', details: `The result contains ${rows.length} rows` } };
        return { body: one ? rows[0] : rows };
      }
      const ph = (v) => `$${values.push(v)}`;
      if (req.method === 'POST') { const k = Object.keys(body); await tx.query(`insert into ${table} (${k.map(ident)}) values (${k.map((x) => ph(body[x]))})`, values); return { status: 201 }; }
      if (req.method === 'PATCH') { const set = Object.keys(body).map((k) => `${ident(k)} = ${ph(body[k])}`); await tx.query(`update ${table} set ${set}${where(url.searchParams, values)}`, values); return { status: 204 }; }
      if (req.method === 'DELETE') { await tx.query(`delete from ${table}${where(url.searchParams, values)}`, values); return { status: 204 }; }
      return { status: 405 };
    });
  }

  const server = createServer(async (req, res) => {
    const reply = (status, body, type = 'application/json') => { res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-cache' }); res.end(body); };
    try {
      const path = new URL(req.url, 'http://x').pathname;
      const chunks = []; for await (const c of req) chunks.push(c);
      const text = Buffer.concat(chunks).toString();
      const api = path.match(/^\/(auth|rest|functions)\/v1\/(.+)$/);
      if (api) {
        if (api[1] === 'functions') {
          if (!functionsUrl) return reply(503, '{"error":"As Edge Functions não rodam neste ambiente local."}');
          const r = await fetch(functionsUrl, { method: req.method, headers: { authorization: req.headers.authorization ?? '', apikey: req.headers.apikey ?? '', 'content-type': 'application/json' }, body: text });
          return reply(r.status, await r.text());
        }
        const r = await (api[1] === 'auth' ? authApi : restApi)(api[2], req, text ? JSON.parse(text) : null);
        return r.body === undefined || r.status === 204 ? (res.writeHead(r.status), res.end()) : reply(r.status ?? 200, JSON.stringify(r.body));
      }
      if (path === '/js/config.js') return reply(200, `export const CONFIG = { SUPABASE_URL: location.origin, SUPABASE_KEY: 'chave-publica-de-teste', VAPID_PUBLIC_KEY: '${vapidPublicKey}' };`, MIME['.js']);
      const file = normalize(join(ROOT, path === '/' ? 'index.html' : decodeURIComponent(path)));
      if (!file.startsWith(ROOT.endsWith(sep) ? ROOT : ROOT + sep) || !MIME[extname(file)]) return reply(404, '{}');
      reply(200, await readFile(file), MIME[extname(file)]);
    } catch (e) {
      if (e.code === 'ENOENT') return reply(404, '{}');
      reply(e.status ?? (e.code === '42501' ? 403 : 400), JSON.stringify({ code: e.code, message: e.message, details: e.detail ?? null, hint: null }));
    }
  });
  await new Promise((ok) => server.listen(port, ok));
  return { db, server, port: server.address().port, close: async () => { server.closeAllConnections(); server.close(); await db.close(); } };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await startServer({ port: Number(process.env.PORT) || 5173, dataDir: process.argv.includes('--limpo') ? undefined : fileURLToPath(new URL('../.dev-data', import.meta.url)) });
  console.log('Ambiente de testes em http://localhost:5173 (dados em .dev-data)');
}
