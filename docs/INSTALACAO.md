# Colocar no ar

Você vai precisar de uma conta no Supabase, uma hospedagem com HTTPS (Netlify, Cloudflare Pages ou Vercel) e o Node instalado neste computador. Execute os comandos dentro da pasta do projeto.

## 1. Criar o banco

1. Em [supabase.com](https://supabase.com), crie um **projeto novo, só para este aplicativo**. Prefira a região São Paulo.
2. Abra **SQL Editor**, cole todo o conteúdo de `supabase/schema.sql` e execute **uma única vez**.

O script cria tabelas, funções, regras de segurança e agendamentos. Se algo falhar, nada é gravado.

> Quem usa a CLI do Supabase pode rodar `npx supabase db push` no lugar do passo 2. Escolha um dos dois caminhos, nunca ambos.

## 2. Gerar as chaves das notificações

```powershell
npm install
npm run vapid
```

O comando cria `supabase/functions/.env`. Abra o arquivo e troque o e-mail de `VAPID_SUBJECT` pelo seu. Esse arquivo é secreto: não publique nem envie a ninguém.

Trocar essas chaves depois obriga a ativar os avisos de novo em cada aparelho.

## 3. Preencher `js/config.js`

| Campo | Onde encontrar |
|---|---|
| `SUPABASE_URL` | Endereço do projeto, no formato `https://xxxx.supabase.co` |
| `SUPABASE_KEY` | Settings > API Keys, chave **publishable** (`sb_publishable_...`) |
| `VAPID_PUBLIC_KEY` | Mostrada pelo `npm run vapid` |

Nunca use aqui a chave **secret** ou **service_role**.

## 4. Publicar as Edge Functions

`SEU_PROJETO` é o trecho `xxxx` do endereço.

```powershell
npx supabase login
```

```powershell
npx supabase link --project-ref SEU_PROJETO
```

```powershell
npx supabase secrets set --env-file supabase/functions/.env
```

```powershell
npx supabase functions deploy
```

## 5. Ligar o agendador

No **SQL Editor**, troque os dois valores e execute. O segundo é o `CRON_SECRET` do arquivo `.env`.

```sql
select vault.create_secret('https://SEU_PROJETO.supabase.co', 'project_url');
select vault.create_secret('VALOR_DE_CRON_SECRET', 'cron_secret');
```

Para conferir na hora:

```sql
select public._call_edge_function('generate-recurring');
-- aguarde alguns segundos
select status_code, content from net._http_response order by created desc limit 1;
```

O resultado esperado é `200`. Se vier `401`, o `cron_secret` do Vault está diferente do `CRON_SECRET` publicado no passo 4.

## 6. Publicar o site

```powershell
npm run site
```

Envie **a pasta `dist`** para a hospedagem. Na Netlify, basta arrastá-la para a tela de deploys. No GitHub Pages, envie **o conteúdo** de `dist` (nunca o projeto inteiro, por causa do `.env`) para um repositório e ligue em Settings > Pages; em *Redirect URLs* use `https://USUARIO.github.io/REPOSITORIO/**`. O endereço precisa ser HTTPS, exigência dos navegadores para instalar o aplicativo e receber notificações.

## 7. Configurar a autenticação

No Supabase, em **Authentication**:

1. **URL Configuration:** coloque o endereço do site em *Site URL* e também em *Redirect URLs*. Sem isso, os links de confirmação e de recuperação de senha não voltam para o aplicativo.
2. **Providers > Email:** deixe a confirmação de e-mail ligada e defina senha mínima de 8 caracteres.
3. **SMTP:** o envio de e-mails padrão do Supabase é bem limitado. Para uso contínuo, configure um SMTP próprio.
4. Depois de criar as contas que vão usar o aplicativo, **desative novos cadastros**.

## 8. Instalar e ativar os avisos

| Aparelho | Como instalar |
|---|---|
| Android | Chrome > menu > Instalar aplicativo |
| iPhone e iPad (iOS 16.4 ou mais recente) | Safari > Compartilhar > Adicionar à Tela de Início |
| Windows | Chrome ou Edge > ícone de instalar na barra de endereço |
| Mac | Chrome > Instalar, ou Safari > Arquivo > Adicionar ao Dock |

Abra o aplicativo **pelo ícone instalado**, entre em **Notificações**, toque em **Ativar neste aparelho** e depois em **Enviar teste**. Repita em cada aparelho. No iPhone, os avisos só funcionam pelo ícone instalado.

## Conferência final

- [ ] Criar a conta, confirmar o e-mail e entrar
- [ ] Recuperar a senha pelo link do e-mail
- [ ] Cadastrar uma conta bancária e pagar uma conta: o saldo muda
- [ ] Receber a notificação de teste com o aplicativo fechado
- [ ] Cadastrar uma conta que vence amanhã e receber o aviso em até 15 minutos depois do horário escolhido
- [ ] Ativar os backups do banco (Supabase > Database > Backups), conforme o seu plano

## Se algo não funcionar

| Sintoma | Verifique |
|---|---|
| "Falta conectar o Supabase" | `js/config.js` vazio na versão publicada. Rode `npm run site` de novo |
| Aviso de teste não chega | Edge Functions > send-reminders > Logs; permissão do navegador; modo Não perturbe |
| Teste chega, lembretes não | Passo 5; em seguida `select * from cron.job_run_details order by start_time desc limit 5;` |
| Link do e-mail abre página errada | Passo 7, item 1 |

## Atualizar depois

- **Site:** `npm run site` e publique `dist` de novo. Os aparelhos pegam a versão nova ao abrir com internet.
- **Banco:** crie um novo arquivo em `supabase/migrations`. Não execute `schema.sql` outra vez.
