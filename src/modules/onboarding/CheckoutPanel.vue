<script setup>
import { computed, ref, watch, nextTick } from 'vue';
import { useWorkspace } from '../shared/useWorkspace.js';
import { workspaceRpc, workspaceFunction } from '../../services/workspaceService.js';
import {
  checkoutAvailability,
  supportMail,
  planFeatures,
  checkoutMoney,
} from './checkoutAvailability.js';
import CheckoutContract from './CheckoutContract.vue';
import { safePlanUrl } from './onboardingModel.js';
defineProps({ requiredPlan: { type: Boolean, default: false } });
const emit = defineEmits(['updated', 'state']);
const audience = ref('consultants');
const selected = ref(''),
  method = ref('PIX'),
  accepted = ref(false),
  name = ref(''),
  email = ref(''),
  document = ref('');
const working = ref(false),
  checkoutSummary = ref(null);
let revision = 0,
  pendingQuote = null;
const w = useWorkspace(async () => {
  const context = await workspaceRpc('app_checkout_context');
  let config = { enabled: false, environment: null, available: false };
  let configError = '';
  const [payment, admin] = await Promise.allSettled([
    workspaceFunction('billing-asaas', { action: 'checkout-config' }),
    workspaceRpc('app_is_platform_admin'),
  ]);
  if (payment.status === 'fulfilled' && typeof payment.value?.enabled === 'boolean')
    config = { ...payment.value, available: true };
  else
    configError =
      payment.status === 'rejected'
        ? payment.reason.message
        : 'Resposta de pagamento incompatível.';
  return {
    ...context,
    config,
    configError,
    isAdmin: admin.status === 'fulfilled' && admin.value === true,
  };
});
const { data, error, notice, loading, busy, status } = w;
const current = computed(
  () =>
    data.value?.checkouts.find((q) =>
      ['quoted', 'accepted', 'provisioning', 'awaiting_payment', 'review'].includes(q.status),
    ) || data.value?.checkouts[0],
);
const open = computed(
  () =>
    current.value &&
    ['quoted', 'accepted', 'provisioning', 'awaiting_payment', 'review'].includes(
      current.value.status,
    ),
);
const availability = computed(() => checkoutAvailability(data.value));
const publishedPlans = computed(() =>
  [...(data.value?.plans || [])].sort((a, b) => a.monthly_cents - b.monthly_cents),
);
const audienceOptions = [
  ['consultants', 'Consultores'],
  ['producer', 'Produtor'],
  ['company', 'Empresas'],
  ['all', 'Todos'],
];
const audienceOf = (p) =>
  p.code === 'producer'
    ? 'producer'
    : /^company\d+$/.test(p.code)
      ? 'company'
      : ['lite', 'independent'].includes(p.code)
        ? 'consultants'
        : 'all';
const visiblePlans = computed(() =>
  publishedPlans.value.filter((p) => audience.value === 'all' || audienceOf(p) === audience.value),
);
function chooseAudience(value) {
  audience.value = value;
  if (value !== 'all' && selectedPlan.value && audienceOf(selectedPlan.value) !== value)
    selected.value = '';
}
watch(publishedPlans, (plans) => {
  if (
    plans.length &&
    !plans.some((p) => audience.value === 'all' || audienceOf(p) === audience.value)
  )
    audience.value = 'all';
});
const selectedPlan = computed(() => data.value?.plans?.find((p) => p.code === selected.value));
const contact = computed(() => supportMail(data.value?.settings?.support_email));
const canQuote = computed(
  () =>
    availability.value.ready &&
    !!selectedPlan.value &&
    !open.value &&
    !data.value?.has_subscription,
);
watch(
  [data, current],
  () =>
    emit('state', {
      hasContract: !!current.value?.accepted_at || !!data.value?.has_subscription,
      hasSubscription: !!data.value?.has_subscription,
      status: current.value?.status || null,
    }),
  { immediate: true },
);
const labels = {
  quoted: 'Revise a oferta',
  accepted: 'Contratação confirmada',
  provisioning: 'Preparando cobrança',
  awaiting_payment: 'Aguardando pagamento',
  review: 'Aguardando conciliação / atendimento',
  completed: 'Contratação concluída',
  cancelled: 'Oferta descartada',
  rejected: 'Cadastro recusado pelo provedor',
};
const acceptedContracts = computed(
  () => data.value?.checkouts?.filter((item) => item.accepted_at) || [],
);
const contractId = ref('');
const selectedContract = computed(
  () =>
    acceptedContracts.value.find((item) => item.id === contractId.value) ||
    acceptedContracts.value[0],
);
watch(w.invalidated, () => (contractId.value = ''));
function resetPayer() {
  name.value = '';
  email.value = '';
  document.value = '';
  accepted.value = false;
}
watch(w.invalidated, () => {
  revision++;
  working.value = false;
  resetPayer();
  pendingQuote = null;
});
async function perform(body, success) {
  if (working.value || loading.value || busy.value) return;
  const token = revision;
  working.value = true;
  error.value = '';
  notice.value = '';
  try {
    await workspaceFunction('billing-asaas', body);
    if (token !== revision) return;
    resetPayer();
    notice.value = success;
    await w.load();
    if (token === revision) {
      emit('updated');
      if (['checkout-quote', 'checkout-start'].includes(body.action)) {
        await nextTick();
        checkoutSummary.value?.focus();
        checkoutSummary.value?.scrollIntoView({ block: 'start', behavior: 'smooth' });
      }
    }
  } catch (e) {
    if (token === revision) {
      error.value = e.message;
      resetPayer();
      const message = e.message;
      await w.load();
      if (token === revision) error.value = message;
    }
  } finally {
    if (token === revision) working.value = false;
  }
}
async function quote() {
  if (!canQuote.value || working.value || loading.value || busy.value) return;
  const signature = JSON.stringify([selected.value, method.value]);
  if (!pendingQuote || pendingQuote.signature !== signature)
    pendingQuote = { signature, id: crypto.randomUUID() };
  await perform(
    {
      action: 'checkout-quote',
      operation: pendingQuote.id,
      plan: selected.value,
      method: method.value,
    },
    'Oferta preparada. Confira os dados antes de confirmar.',
  );
}
async function contract() {
  if (!current.value || !accepted.value) return;
  await perform(
    {
      action: 'checkout-start',
      id: current.value.id,
      accepted: true,
      payer: { name: name.value, email: email.value, document: document.value },
    },
    'Solicitação processada. Consulte o estado abaixo; a licença depende da confirmação do pagamento.',
  );
}
async function refresh() {
  if (!current.value) return;
  await perform(
    { action: 'checkout-refresh', id: current.value.id },
    'Contratação consultada. Confira o estado e a vigência atualizados.',
  );
}
async function discard() {
  if (working.value) return;
  await w.command('app_checkout_discard', { p_id: current.value.id }, () => {
    resetPayer();
    pendingQuote = null;
  });
}
function https(value) {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}
</script>
<template>
  <section class="rural-panel checkout-panel">
    <h3>Contratar plano</h3>
    <p v-if="!status.online">Conecte-se para contratar e acompanhar pagamentos.</p>
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-if="notice" role="status">{{ notice }}</p>
    <button :disabled="working || loading || busy" @click="w.load">
      Atualizar planos e histórico
    </button>
    <template v-if="data && status.online">
      <p v-if="data.config.environment === 'sandbox'" class="sandbox">
        Ambiente de testes: cobranças simuladas, sem pagamento real.
      </p>
      <div v-if="!availability.ready" class="checkout-unavailable" role="status">
        <h4>
          {{
            availability.code === 'connection'
              ? 'Não foi possível consultar o pagamento'
              : 'Contratação aguardando liberação'
          }}
        </h4>
        <p v-for="reason in availability.reasons" :key="reason.code">{{ reason.text }}</p>
        <p v-if="data.plans.length">
          Você pode conhecer e selecionar os planos abaixo. O pagamento será disponibilizado assim
          que a contratação for liberada.
        </p>
        <a v-if="contact" :href="contact" class="button button--secondary">Falar com o suporte</a>
        <p v-else>
          Se você recebeu um convite para usar o MeuAgro, peça ao responsável a liberação da
          contratação.
        </p>
      </div>
      <details v-if="data.isAdmin" class="checkout-admin">
        <summary>Configuração da contratação — administrador</summary>
        <ul>
          <li>Planos publicados com preço: {{ data.plans.length }}</li>
          <li>Contratação no banco: {{ data.settings.enabled ? 'ativada' : 'desativada' }}</li>
          <li>
            Serviço de pagamento:
            {{
              data.config.available
                ? data.config.enabled
                  ? 'ativado'
                  : 'desativado'
                : 'indisponível'
            }}
          </li>
          <li>Ambiente: {{ data.config.environment || 'não identificado' }}</li>
        </ul>
        <p v-if="data.configError">{{ data.configError }}</p>
        <p>
          Publique os preços e conclua fornecedor, atendimento e termos nas configurações
          comerciais. Confira também a ativação da função de cobrança antes de liberar vendas.
        </p>
      </details>
      <p v-if="data.has_subscription && !open">
        Você já tem uma assinatura vinculada. Consulte os pagamentos ou o cancelamento abaixo.
        Alterações e nova contratação após cancelamento são atendidas pelo suporte.
      </p>
      <form
        v-if="!open && !data.has_subscription"
        @submit.prevent="quote"
        class="checkout-selector"
      >
        <fieldset :disabled="working || busy || loading">
          <legend>1. Escolha seu plano</legend>
          <p v-if="!data.plans.length" class="checkout-empty">
            Os planos aparecerão aqui com preço e botão de seleção assim que forem publicados.
            Nenhum pagamento pode ser iniciado antes disso.
          </p>
          <div
            v-if="data.plans.length"
            class="plan-audiences"
            role="group"
            aria-label="Perfil do plano"
          >
            <button
              v-for="[value, label] in audienceOptions"
              :key="value"
              type="button"
              :aria-pressed="audience === value"
              @click="chooseAudience(value)"
            >
              {{ label }}
            </button>
          </div>
          <div class="plan-grid">
            <label
              v-for="p in visiblePlans"
              :key="p.code"
              class="plan-option"
              :class="{ 'plan-option--selected': selected === p.code }"
            >
              <span class="plan-heading"
                ><input
                  type="radio"
                  name="checkout-plan"
                  v-model="selected"
                  :value="p.code"
                  :aria-label="'Selecionar ' + p.name"
                  required
                /><strong>{{ p.name }}</strong></span
              >
              <span class="plan-price"
                >{{ checkoutMoney(p.monthly_cents) }}<small>/mês</small></span
              >
              <ul>
                <li v-for="feature in planFeatures(p)" :key="feature">{{ feature }}</li>
              </ul>
              <span class="plan-selection">{{
                selected === p.code ? 'Plano selecionado' : 'Selecionar este plano'
              }}</span>
            </label>
          </div>
        </fieldset>
        <fieldset v-if="data.plans.length" :disabled="working || busy || loading">
          <legend>2. Escolha como pagar</legend>
          <label for="checkout-method">Pagamento da mensalidade</label>
          <select id="checkout-method" v-model="method">
            <option value="PIX">Pix</option>
            <option value="CREDIT_CARD">Cartão de crédito — recorrente mensal</option>
          </select>
          <p>
            {{
              method === 'PIX'
                ? 'Você paga cada mensalidade por Pix na página do Asaas. Não há débito automático.'
                : 'Você informa o cartão na página do Asaas e autoriza as cobranças mensais recorrentes.'
            }}
          </p>
          <div v-if="selectedPlan" class="checkout-choice">
            <strong
              >{{ selectedPlan.name }} · {{ checkoutMoney(selectedPlan.monthly_cents) }}/mês</strong
            >
            <p>
              Você revisará as condições e os dados do pagador antes de confirmar a assinatura.
              Escolher um plano não cria cobrança.
            </p>
          </div>
          <button
            class="button checkout-continue"
            :disabled="!canQuote || working || busy || loading"
          >
            {{
              working
                ? 'Preparando contratação…'
                : selectedPlan
                  ? 'Continuar com ' + selectedPlan.name
                  : 'Selecione um plano para continuar'
            }}
          </button>
          <p v-if="!availability.ready">
            O pagamento ainda não pode ser iniciado. Consulte o aviso de liberação acima.
          </p>
          <p class="checkout-note">
            IA e satélite dependem das condições e ativações específicas. Confira os termos antes de
            contratar.
          </p>
        </fieldset>
      </form>
      <article v-if="current" ref="checkoutSummary" tabindex="-1" class="checkout-summary">
        <h4>{{ labels[current.status] || current.status }}</h4>
        <p>
          {{ current.plan_snapshot.name }} •
          <strong
            >R$ {{ (current.amount_cents / 100).toFixed(2).replace('.', ',') }} por mês</strong
          >
          •
          {{
            current.billing_type === 'CREDIT_CARD'
              ? 'Cartão de crédito recorrente'
              : current.billing_type === 'PIX'
                ? 'Pix'
                : 'Boleto'
          }}
        </p>
        <p>
          Limite de {{ current.plan_snapshot.seat_limit }} pessoas, incluindo o titular.
          Armazenamento de referência:
          {{
            current.plan_snapshot.storage_bytes == null
              ? 'a definir'
              : (current.plan_snapshot.storage_bytes / 1073741824).toFixed(2) + ' GB'
          }}.
        </p>
        <p v-if="!requiredPlan && current.plan_snapshot.trial_days > 0">
          Este plano oferece {{ current.plan_snapshot.trial_days }} dias de teste para contas
          elegíveis. Esta contratação cria uma assinatura paga; para experimentar sem cobrança, use
          a área Condições comerciais, teste e troca de plano.
        </p>
        <p>
          Trocas:
          {{
            current.plan_snapshot.change_policy === 'blocked'
              ? 'atendimento específico'
              : 'assistidas para o próximo período, sem prorrata automática'
          }}.
        </p>
        <p v-if="current.due_date">
          Primeiro vencimento: {{ current.due_date.split('-').reverse().join('/') }}. A criação da
          assinatura não significa pagamento.
        </p>
        <p v-if="data.valid_until">
          Vigência atual: {{ new Date(data.valid_until).toLocaleString('pt-BR') }}.
        </p>
        <p v-else>
          Sem período ativo confirmado. Os recursos do plano dependem da confirmação do pagamento.
        </p>
        <details :open="current.status === 'quoted'">
          <summary>
            Condições aceitas / para revisão — versão {{ current.terms_snapshot.terms_version }}
          </summary>
          <p v-if="current.terms_snapshot.merchant_name">
            Fornecedor: {{ current.terms_snapshot.merchant_name }}
          </p>
          <p class="conditions">{{ current.terms_snapshot.conditions }}</p>
          <p>
            As cobranças são mensais até o cancelamento. Pix e boleto exigem pagamento manual a cada
            mês. O cartão de crédito é informado na página do Asaas e utilizado nas próximas
            cobranças mensais autorizadas. Não há débito automático via Pix.
          </p>
          <p v-if="current.terms_snapshot.support_email">
            Atendimento: {{ current.terms_snapshot.support_email }}
          </p>
          <a
            v-if="https(current.terms_snapshot.terms_url)"
            :href="https(current.terms_snapshot.terms_url)"
            target="_blank"
            rel="noopener noreferrer"
            >Termos de uso</a
          >
          <a
            v-if="https(current.terms_snapshot.privacy_url)"
            :href="https(current.terms_snapshot.privacy_url)"
            target="_blank"
            rel="noopener noreferrer"
            >Privacidade</a
          >
        </details>
        <p v-if="current.accepted_at">
          Aceite registrado em {{ new Date(current.accepted_at).toLocaleString('pt-BR') }}.
        </p>
        <p v-if="current.status === 'quoted'">
          Oferta válida até {{ new Date(current.expires_at).toLocaleString('pt-BR') }}.
        </p>
        <form
          v-if="
            ['quoted', 'accepted', 'provisioning', 'review'].includes(current.status) &&
            data.config.enabled
          "
          @submit.prevent="contract"
        >
          <fieldset :disabled="working || loading || busy">
            <legend>Responsável pelo pagamento</legend>
            <label
              >Nome ou razão social<input
                v-model="name"
                required
                minlength="2"
                maxlength="120"
                autocomplete="name"
            /></label>
            <label
              >E-mail de cobrança<input
                v-model="email"
                type="email"
                required
                maxlength="254"
                autocomplete="email"
            /></label>
            <label
              >CPF ou CNPJ<input v-model="document" required maxlength="20" autocomplete="off"
            /></label>
            <p>
              Estes dados serão enviados ao Asaas para cadastrar o pagador. Não informe dados de
              cartão. As notificações automáticas do novo cliente ficam desativadas; acompanhe as
              faturas no aplicativo.
            </p>
            <label
              ><input v-model="accepted" type="checkbox" required /> Li as condições e autorizo a
              criação de uma assinatura mensal de R$
              {{ (current.amount_cents / 100).toFixed(2).replace('.', ',') }} no plano acima.</label
            >
            <button class="button checkout-continue" :disabled="!accepted">
              {{
                current.status === 'quoted'
                  ? 'Confirmar assinatura mensal'
                  : 'Retomar contratação existente'
              }}
            </button>
          </fieldset>
        </form>
        <p v-if="current.status === 'review'">
          Precisamos conferir uma operação enviada ao provedor. Atualize esta contratação; não crie
          uma segunda assinatura. Se persistir, informe ao atendimento a referência abaixo.
        </p>
        <p v-if="current.status === 'rejected'">
          O provedor recusou o cadastro. Revise os dados antes de preparar nova oferta; se
          persistir, procure o atendimento.
        </p>
        <a
          v-if="safePlanUrl(current.invoice_url)"
          class="button"
          :href="safePlanUrl(current.invoice_url)"
          target="_blank"
          rel="noopener noreferrer"
          >{{
            current.billing_type === 'CREDIT_CARD'
              ? 'Informar cartão e autorizar recorrência no Asaas'
              : 'Pagar mensalidade no Asaas'
          }}</a
        >
        <button
          v-if="current.accepted_at && !['cancelled', 'rejected'].includes(current.status)"
          :disabled="working || loading || busy"
          @click="refresh"
        >
          Atualizar contratação
        </button>
        <button v-if="current.can_discard" :disabled="working || loading || busy" @click="discard">
          {{
            current.status === 'quoted'
              ? 'Descartar oferta sem contratar'
              : 'Encerrar antes de criar assinatura'
          }}
        </button>
        <p>
          Referência de atendimento: {{ current.id }} •
          {{ current.environment === 'sandbox' ? 'Teste' : 'Produção' }}.
        </p>
      </article>
      <section v-if="selectedContract" aria-label="Comprovante e atendimento da contratação">
        <label v-if="acceptedContracts.length > 1"
          >Contratação para consultar
          <select :value="selectedContract.id" @change="contractId = $event.target.value">
            <option v-for="item in acceptedContracts" :key="item.id" :value="item.id">
              {{ item.plan_snapshot.name }} —
              {{ new Date(item.accepted_at).toLocaleDateString('pt-BR') }}
            </option>
          </select>
        </label>
        <CheckoutContract :key="selectedContract.id" :contract="selectedContract" />
      </section>
    </template>
  </section>
</template>
<style scoped>
.checkout-panel {
  overflow-wrap: anywhere;
}
fieldset {
  min-width: 0;
  border: 1px solid #d7dfd4;
  border-radius: 12px;
  padding: 1rem;
  margin: 1rem 0;
}
label {
  display: block;
  margin: 0.8rem 0;
}
input:not([type='checkbox']):not([type='radio']),
select {
  display: block;
  width: 100%;
  box-sizing: border-box;
  padding: 0.8rem;
  min-height: 48px;
  font: inherit;
}
button,
a {
  margin: 0.4rem 0;
  padding: 0.7rem;
  display: inline-block;
}
.conditions {
  white-space: pre-wrap;
}
.sandbox {
  background: #fff0cb;
  padding: 0.8rem;
  border-radius: 8px;
}

.plan-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(245px, 100%), 1fr));
  gap: 14px;
}
.plan-option {
  display: flex;
  flex-direction: column;
  gap: 10px;
  border: 2px solid #d8e1da;
  border-radius: 18px;
  padding: 18px;
  margin: 0;
  cursor: pointer;
  background: var(--color-surface, #fff);
}
.plan-option--selected {
  border-color: #215f3d;
  box-shadow: 0 0 0 2px #215f3d18;
}
.plan-heading {
  display: flex;
  align-items: center;
  gap: 10px;
}
.plan-heading input {
  width: 20px;
  height: 20px;
  accent-color: #215f3d;
  flex-shrink: 0;
}
.plan-price {
  font-size: 1.7rem;
  font-weight: 800;
}
.plan-price small {
  font-size: 0.9rem;
  font-weight: 400;
}
.plan-option ul {
  padding-left: 20px;
  line-height: 1.5;
  margin: 0;
  flex: 1;
}
.plan-option li {
  margin: 0.4rem 0;
}
.plan-selection {
  font-weight: 700;
  color: var(--color-text, #215f3d);
}
.checkout-unavailable {
  border: 1px solid #d7bb77;
  background: var(--color-surface, #fff9e9);
  border-radius: 14px;
  padding: 16px;
  margin: 16px 0;
}
.checkout-unavailable h4 {
  margin: 0;
}
.checkout-admin {
  padding: 12px 0;
}
.checkout-admin summary {
  cursor: pointer;
}
.checkout-empty,
.checkout-choice {
  border-radius: 12px;
  background: var(--color-surface, #edf4ef);
  padding: 16px;
}
.checkout-continue {
  width: 100%;
  min-height: 50px;
  border: 0;
  border-radius: 12px;
  background: #215f3d;
  color: white;
  font: inherit;
  font-weight: 800;
  cursor: pointer;
}
.checkout-continue:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.checkout-note {
  font-size: 0.9rem;
}
fieldset legend {
  font-weight: 800;
}
button:disabled {
  cursor: not-allowed;
}
.checkout-selector {
  margin-top: 16px;
}
.plan-audiences {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: 12px 0;
}
.plan-audiences button {
  border: 1px solid #a8bcae;
  border-radius: 12px;
  padding: 10px 14px;
  min-height: 44px;
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;
}
.plan-audiences button[aria-pressed='true'] {
  background: #215f3d;
  color: white;
  border-color: #215f3d;
}
</style>
