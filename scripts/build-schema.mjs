// Junta as migrations em supabase/schema.sql, para colar de uma vez no SQL Editor.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
const dir = new URL('../supabase/migrations/', import.meta.url);
const parts = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort().map((f) => readFileSync(new URL(f, dir), 'utf8').trimEnd());
writeFileSync(new URL('../supabase/schema.sql', import.meta.url),
  `-- MEU CONTROLE FINANCEIRO · esquema completo\n-- Gerado por "npm run schema" a partir de supabase/migrations. Não edite aqui.\n-- Execute uma única vez, em um projeto Supabase novo.\n\nbegin;\n\n${parts.join('\n\n')}\n\ncommit;\n`);
console.log(`schema.sql gerado com ${parts.length} migrations.`);
