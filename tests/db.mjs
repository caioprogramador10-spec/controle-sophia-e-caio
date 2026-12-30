// Banco de teste: PostgreSQL real (PGlite) com o mínimo do ambiente Supabase
// (papéis, auth.uid(), vault, cron, net) e as migrations verdadeiras do projeto.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';

const STUBS = `
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth; create schema vault; create schema cron; create schema net;
  create table auth.users (id uuid primary key default gen_random_uuid(), email text unique, encrypted_password text,
    raw_user_meta_data jsonb default '{}', email_confirmed_at timestamptz default now(), created_at timestamptz default now());
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub', '')::uuid $$;
  create table vault.decrypted_secrets (name text, decrypted_secret text);
  create table cron.job (name text, schedule text, command text);
  create function cron.schedule(n text, s text, c text) returns bigint language sql as $$ insert into cron.job values (n, s, c); select 1::bigint $$;
  create table net.calls (url text, headers jsonb, body jsonb);
  create function net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds int) returns bigint language sql as
    $$ insert into net.calls values (url, headers, body); select 1::bigint $$;
  grant usage on schema auth, public to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
`;

export async function createDb(dataDir) {
  const db = new PGlite(dataDir);
  const { rows } = await db.query(`select 1 from pg_roles where rolname = 'authenticated'`);
  if (!rows.length) {
    await db.exec(STUBS);
    const schema = readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
    await db.exec(schema.replace(/create extension if not exists pg_(cron|net);/g, ''));
  }
  return db;
}

/** Executa como um usuário autenticado (RLS e permissões valendo). */
export function as(db, userId, role = 'authenticated') {
  const run = (sql, params = []) => db.transaction(async (tx) => {
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(userId ? { sub: userId, role } : { role })]);
    await tx.exec(`set local role ${role}`);
    return (await tx.query(sql, params)).rows;
  });
  return { q: run, one: async (sql, p) => (await run(sql, p))[0], val: async (sql, p) => Object.values((await run(sql, p))[0] ?? {})[0] };
}

export async function newUser(db, email) {
  return (await db.query(`insert into auth.users (email, raw_user_meta_data) values ($1, '{"full_name":"Teste"}') returning id`, [email])).rows[0].id;
}
