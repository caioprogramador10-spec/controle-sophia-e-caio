// CONFIGURAÇÃO DO APLICATIVO (passo a passo em docs/INSTALACAO.md)
// Estes valores são públicos por natureza: quem protege os dados é a RLS.
// NUNCA coloque aqui a chave "secret" ou "service_role", nem a chave VAPID privada.
export const CONFIG = {
  SUPABASE_URL: "https://liljkcyssfxotavrpqxo.supabase.co", // https://xxxx.supabase.co
  SUPABASE_KEY: "sb_publishable_2cHVve1BgR5qA2-0sIXs2w_B_Js-cZ4", // chave "publishable" (sb_publishable_...) ou "anon"
  VAPID_PUBLIC_KEY: "BAmaHUNAbQzmcf5aBEppkCZi7KImZG1ANpiH1OyN6e2hiMugPM4ZCWktPYVUn7kDy-42nXQF4B9gXTtxXOyTxj4", // gerada com: npm run vapid
};
