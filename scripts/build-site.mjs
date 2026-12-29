// Copia para dist/ só o que deve ir para a internet. Uso: npm run site
// Testes, SQL e o arquivo .env com as chaves privadas ficam de fora.
import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url));
const config = readFileSync(`${root}js/config.js`, 'utf8');
if (/sb_secret_|service_role/.test(config.replace(/\/\/.*$/gm, ''))) { console.error('js/config.js contém uma chave secreta. Use a chave "publishable".'); process.exit(1); }
const missing = ['SUPABASE_URL', 'SUPABASE_KEY', 'VAPID_PUBLIC_KEY'].filter((k) => new RegExp(`${k}: (''|"")`).test(config));
rmSync(`${root}dist`, { recursive: true, force: true });
for (const item of ['index.html', 'manifest.json', 'service-worker.js', '_headers', 'css', 'js', 'assets']) cpSync(root + item, `${root}dist/${item}`, { recursive: true, filter: (f) => !f.endsWith('logo-original.png') });
writeFileSync(`${root}dist/.nojekyll`, ''); // GitHub Pages: publica os arquivos como estão
console.log(missing.length ? `Pasta dist/ criada, mas falta preencher em js/config.js: ${missing.join(', ')}.` : 'Pasta dist/ pronta para publicar.');
