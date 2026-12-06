# Publicar os planos e melhorar a contratação

## O bloqueio encontrado

O retorno real mostrou `plans: []`, `settings.enabled: false` e dados comerciais ainda vazios. A tela anterior escondia toda a seleção de plano nessa situação. A contratação não poderia funcionar apenas com mais um deploy do frontend: faltava publicar o catálogo e habilitar a configuração do banco.

Este pacote mantém os planos publicados visíveis mesmo se o serviço de cobrança não estiver ativo. O usuário consegue comparar preço e escopo, escolher plano e Pix/cartão e ver o motivo pelo qual não pode prosseguir. O botão de continuar só é habilitado quando as configurações necessárias estão prontas. A API continua validando tudo no servidor.

## Preços para novas contratações

| Plano | Mensalidade |
|---|---:|
| Consultor Lite | R$ 49,00 |
| Produtor | R$ 79,00 |
| Consultor independente | R$ 139,00 |
| Empresa 10 | R$ 599,00 |
| Empresa 20 | R$ 999,00 |
| Empresa 50 | R$ 1.999,00 |
| Empresa 100 | R$ 3.499,00 |

O usuário confirmou os preços dos planos completos e a redução do Consultor para R$139. O Lite foi definido em R$49 como preço inicial: é um produto mais restrito, voltado a vendas e comissões, abaixo dos planos pagos de entrada usados como referência. Não é garantia de margem ou resultado comercial. Referências consultadas: [Agendor a partir de R$59/mês](https://ajuda.agendor.com.br/pt-BR/articles/163130-como-faco-para-contratar-o-agendor-crm) e [RD Station CRM Basic mensal de R$73 por usuário](https://www.rdstation.com/planos/crm/). Os produtos e recursos são diferentes.

Os preços são lidos do servidor, não fixados nos componentes da tela. A etapa 61 publica esse catálogo para novas ofertas. Ela não altera assinaturas, valores esperados, fotografias de contratos ou pagamentos existentes e não cria cobranças no Asaas. Os limites de vagas permanecem os do catálogo anterior.

## 1. Aplicar a melhoria

Requer os patches anteriores de Lite, contratação obrigatória e recuperação de acesso já aplicados ao projeto. Na raiz `C:\src\MeuAgro`, com o arquivo do patch nessa pasta:

```powershell
git apply --check meuagro-catalogo-e-contratacao.patch
git apply meuagro-catalogo-e-contratacao.patch
```

Se a checagem falhar, envie a mensagem para ajustar o pacote. Não use `--reject`.

## 2. Publicar os preços no Supabase

No **Supabase → SQL Editor**, execute todo o conteúdo de `supabase/stage_61_checkout_catalog.sql` no projeto correto. A etapa pode ser executada novamente, mas reaplica os preços desta tabela; não a reexecute para sobrescrever alterações comerciais futuras deliberadas.

Confira:

```sql
select code, name, monthly_cents, published
from public.app_plans
order by monthly_cents;

select enabled, merchant_name, support_email, terms_url, privacy_url
from public.app_checkout_settings;
```

Devem aparecer sete planos publicados e `enabled=true`. Valores são em centavos: Lite `4900`, Produtor `7900`, Consultor `13900`, empresas `59900`, `99900`, `199900` e `349900`.

**Sem executar essa etapa, o catálogo continuará vazio.** O frontend não inventa preços quando o servidor não publicou nenhum plano.

## 3. Preparar o pagamento no Sandbox

Por decisão deste atendimento, a cobrança real fica para o próximo chat: ainda serão criados nome do fornecedor, e-mail de suporte, termos de uso e política de privacidade. Este pacote não preenche esses dados com informações fictícias nem troca o ambiente do Asaas automaticamente.

Confira a resposta da função `billing-asaas` para a ação `checkout-config`. Para o teste, ela precisa retornar:

```json
{"enabled":true,"environment":"sandbox"}
```

O frontend agora diferencia função indisponível de contratação desativada no banco. A falta de uma configuração não fica mais escondida como ausência de formulário. Se a conta for administradora da plataforma, há um diagnóstico adicional na própria seção de contratação; usuários comuns veem orientação e contato de suporte quando ele estiver cadastrado.

Se o projeto **já está configurado para Sandbox** e a função só está desativada, habilite as flags pelo fluxo habitual da CLI:

```powershell
npx supabase secrets set BILLING_ENABLED=true CHECKOUT_ENABLED=true
```

Essas flags exigem que os outros secrets de cobrança já estejam corretos: `ASAAS_ENV=sandbox`, chave da API Sandbox, token do webhook e `APP_ALLOWED_ORIGINS` contendo a origem HTTPS do app. Não envie as chaves no chat e não coloque em `VITE_` nem no Git.

Se o projeto já utiliza cobrança real, não troque seu `ASAAS_ENV` para Sandbox: mantenha o ambiente de produção e prepare testes em um ambiente separado. Trocar a configuração global pode interferir nas assinaturas já vinculadas.

Este pacote não modifica Edge Functions. A função `billing-asaas` precisa ter recebido o deploy do pacote anterior, que adicionou `CREDIT_CARD`. Se esse deploy ainda não foi feito, execute pelo fluxo existente:

```powershell
npx supabase functions deploy billing-asaas --no-verify-jwt
```

O endpoint compartilhado recebe o webhook externo; as ações de contratação validam a sessão no código e os webhooks validam o token já configurado. Preserve a URL do webhook existente.

## 4. Publicar o site

Faça commit/push dos arquivos desta melhoria para a branch de produção usada pelo Netlify. A etapa SQL é executada separadamente; um deploy do site não publica o catálogo no banco. Não há variável de ambiente nova para o frontend.

Confira o commit do deploy Published. Depois, feche todas as janelas do PWA e abra novamente com conexão. Não limpe dados locais nem IndexedDB para atualizar.

## 5. Testar a contratação

1. Entre com uma conta nova, sem assinatura ativa.
2. Veja os cartões dos planos, agrupados por perfil (Consultores, Produtor, Empresas ou Todos) e organizados por preço, com os valores acima e resumo do escopo. Selecione **Consultor Lite**.
3. Escolha Pix ou cartão recorrente. O botão deve mostrar **Continuar com Consultor Lite**. Se estiver desabilitado, consulte o motivo acima da seleção.
4. Continue para revisar as condições, informe os dados do pagador e confirme a assinatura mensal. A tela direciona a atenção à etapa seguinte.
5. Abra o pagamento hospedado no Asaas. Para cartão, os dados são informados somente nessa página. Para Pix, o pagamento é manual em cada mensalidade.
6. Simule o pagamento no Sandbox e volte ao MeuAgro. Use a atualização da contratação; a licença só libera os módulos depois da confirmação financeira.

O histórico vazio e a pergunta “Já concluiu o pagamento?” não aparecem mais para quem ainda não iniciou a contratação. A consulta da liberação aparece depois de iniciar o contrato; o histórico, renovação e cancelamento ficam agrupados quando há assinatura vinculada.

## Próximo chat: ativação de produção

Precisaremos do nome real do fornecedor, e-mail de atendimento e URLs HTTPS públicas dos termos de uso e da política de privacidade. Também devemos confirmar ambiente, credenciais e webhook do Asaas de produção. O servidor e a tela bloqueiam novas contratações de produção quando as informações comerciais obrigatórias não estão completas.

As condições vigentes ainda são as cadastradas no servidor. Antes da produção, atualize o texto e a versão dos termos para explicar Pix mensal manual e cartão de crédito recorrente. Não será criado nem cobrado nenhum contrato apenas por publicar este catálogo.

## Validação

Testes locais de disponibilidade cobrem catálogo vazio, flags desativadas, erro no serviço, ambiente inválido e informações obrigatórias de produção. Teste SQL confirma os sete preços e a preservação dos contratos existentes. Testes de navegador verificam os cartões, seleção, botão bloqueado/liberado, contato, fluxo Pix/cartão e visualização em 320, 390 e 1280 pixels, com dados simulados. Nenhuma cobrança real foi criada.
