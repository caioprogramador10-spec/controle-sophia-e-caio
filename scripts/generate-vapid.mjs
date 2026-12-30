// Gera as chaves das notificações e o segredo do agendador. Uso: npm run vapid
// Guarda tudo em supabase/functions/.env (fora do Git). Não sobrescreve um arquivo existente.
import { webcrypto as c, randomBytes } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
const file = new URL('../supabase/functions/.env', import.meta.url);
if (existsSync(file)) {
  console.error('Já existe supabase/functions/.env. Trocar as chaves invalida os aparelhos já ativados. Apague o arquivo se quiser mesmo gerar outras.');
  process.exit(1);
}
const { privateKey, publicKey } = await c.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
const pub = Buffer.from(await c.subtle.exportKey('raw', publicKey)).toString('base64url');
const { d } = await c.subtle.exportKey('jwk', privateKey);
writeFileSync(file, `VAPID_PUBLIC_KEY=${pub}\nVAPID_PRIVATE_KEY=${d}\nVAPID_SUBJECT=mailto:troque-pelo-seu-email@exemplo.com\nCRON_SECRET=${randomBytes(32).toString('hex')}\n`);
console.log(`Chaves salvas em supabase/functions/.env.\n\n1. Copie para js/config.js, em VAPID_PUBLIC_KEY:\n   ${pub}\n2. Troque o e-mail de VAPID_SUBJECT no arquivo .env.\n3. Nunca publique o arquivo .env.`);
