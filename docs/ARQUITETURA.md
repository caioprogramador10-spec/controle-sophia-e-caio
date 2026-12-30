# Arquitetura

```
Navegador / PWA ── sessão do usuário ──> Supabase REST ──> PostgreSQL (RLS + funções)
      ^                                                          ^
      │ Web Push cifrado                                         │ service_role
      └── FCM / Apple / Mozilla / Windows <── Edge Functions ────┘
                                                   ^
                                      Supabase Cron (a cada 15 min e 1x por dia)
```

O navegador lê tabelas e views protegidas por RLS. Toda operação que envolve dinheiro passa por uma função SQL, que valida, trava os registros e grava tudo ou nada.

## Tabelas

| Tabela | Papel |
|---|---|
| `profiles` | Dados pessoais, tema, fuso e preferências de aviso |
| `categories` | Categorias de receita e despesa |
| `accounts` | Bancos, carteiras, Pix, poupança e dinheiro |
| `transactions` | Contas a pagar e receitas |
| `recurring_transactions` | Modelos de repetição |
| `cards`, `card_purchases`, `card_invoices`, `card_invoice_items` | Cartão, compra, fatura e parcela da compra em cada fatura |
| `loans`, `loan_installments` | Contrato e parcelas |
| `transfers` | Transferências entre contas |
| `payment_history` | **Livro-razão:** toda entrada e saída de dinheiro |
| `notifications`, `push_subscriptions` | Avisos gerados e aparelhos ativados |
| `audit_log` | Histórico de alterações |

As ligações entre tabelas usam chave composta `(id, user_id)`: o banco recusa um registro que aponte para dados de outra pessoa.

### Views

`v_commitments` tem um registro por compromisso (conta, fatura ou parcela) e alimenta painel, calendário e avisos. `v_entries` abre a fatura em compras e alimenta os relatórios. As duas somam o mesmo total, e isso é testado.

## Regras de cálculo

- **Saldo** = saldo inicial + livro-razão. O navegador não tem permissão para alterá-lo.
- **Pagamento em dobro** é impedido por índice único em `payment_history`, além da verificação na função.
- **Reenvio de formulário:** o identificador nasce no aparelho. Clique duplo ou queda de rede não cria outro registro.
- **Estornar** não apaga a linha do livro-razão: marca `reversed_at` e devolve o valor.
- **Cartão:** a despesa é a compra, no mês da fatura. Pagar a fatura só movimenta a conta.
- **Fatura:** compra no dia do fechamento, ou depois, entra na fatura seguinte. Alguns bancos agem diferente, por isso é possível escolher a primeira fatura na compra.
- **Limite disponível** = limite total menos tudo que falta pagar, inclusive parcelas futuras.
- **Centavos** da divisão ficam na primeira parcela.
- **Fatura com pagamento registrado** não aceita mudanças que deixem o total menor que o valor pago.
- **Transferência** gera duas linhas no livro-razão e nunca conta como receita ou despesa.
- **Mês de referência** de painel e relatórios é o do vencimento.
- **Atrasada** é calculada na consulta, no fuso do usuário.
- **Recorrência** conta sempre da data inicial (31/01, 28/02, 31/03) e fica 90 dias à frente. Uma ocorrência excluída não volta.

## Notificações

1. A cada 15 minutos o Cron chama `send-reminders`.
2. O banco cria os alertas do dia para quem já passou do horário escolhido. Um índice único garante um aviso de cada tipo por compromisso e por dia.
3. A função reserva a fila, cifra a mensagem para cada aparelho e envia. Falha temporária é repetida até 5 vezes, e aparelho inexistente é removido.
4. Mais de 3 avisos ao mesmo tempo viram um resumo.

O aplicativo não garante a exibição: o sistema do aparelho pode atrasar ou bloquear avisos (economia de bateria, Não perturbe).

## Segurança

- RLS em todas as tabelas e permissões por coluna. Um teste falha se surgir tabela sem RLS.
- `service_role` e chave VAPID privada só existem nas Edge Functions.
- O agendador se identifica com um segredo guardado no Vault, comparado em tempo constante.
- A função de push só envia para serviços de push conhecidos.
- Textos digitados são escapados na tela, e a página só carrega arquivos do próprio site.
- O CSV neutraliza textos que o Excel interpretaria como fórmula.
- Não há campo para senha bancária, número de cartão ou código de segurança.

## Limites atuais

- Registra pagamentos, mas não movimenta dinheiro de verdade nem lê extratos bancários.
- Cada login tem dados separados. Não há compartilhamento entre duas contas.
- Sem internet o aplicativo abre, mas não mostra nem grava dados.
- Uma recorrência gera conta a pagar ou receita, não compra no cartão.
- O Supabase Storage não é usado, porque nada no aplicativo exige envio de arquivos.
