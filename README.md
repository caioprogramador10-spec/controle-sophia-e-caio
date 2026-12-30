# Controle Sophia e Caio: Controle Financeiro

Aplicativo de controle financeiro pessoal em HTML, CSS e JavaScript puro, com Supabase (PostgreSQL, Auth, Edge Functions e Cron). Instala como aplicativo no celular e no computador e avisa antes de cada vencimento.

- **Colocar no ar:** [docs/INSTALACAO.md](docs/INSTALACAO.md)
- **Arquitetura, banco de dados e regras de cálculo:** [docs/ARQUITETURA.md](docs/ARQUITETURA.md)

## Experimentar sem criar nada

Com o Node instalado:

```powershell
npm install
npm run dev
```

Abra http://localhost:5173 e crie uma conta de teste. É um PostgreSQL de verdade rodando no seu computador, com as mesmas regras do projeto. Os dados ficam em `.dev-data` e servem só para teste. As notificações push não funcionam nesse modo.

## Comandos

| Comando | O que faz |
|---|---|
| `npm run dev` | Ambiente local de teste |
| `npm test` | Testes do banco, das Edge Functions e do envio de push |
| `npm run vapid` | Gera as chaves das notificações e o segredo do agendador |
| `npm run schema` | Refaz `supabase/schema.sql` a partir das migrations |
| `npm run site` | Cria `dist/`, a pasta que vai para a hospedagem |
| `npm run icons` | Refaz os ícones a partir da logo (Python com Pillow e numpy) |

## Pastas

```
index.html  manifest.json  service-worker.js
css/        aparência (style, components, dashboard, responsive)
js/         um arquivo por módulo; config.js guarda as chaves públicas
js/vendor/  supabase-js, jsPDF e jsPDF-AutoTable
assets/     logo, ícones e fontes
supabase/   schema.sql, migrations/ e functions/
tests/      testes e ambiente local
scripts/    geração de chaves, ícones, schema e pasta de publicação
```
