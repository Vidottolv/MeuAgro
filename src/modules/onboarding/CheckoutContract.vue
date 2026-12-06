<script setup>
import { computed, ref, watch } from 'vue';
import { checkoutMoney } from './checkoutAvailability.js';
import { downloadVisitFile } from '../visits/visitFollowup.js';
import { useWorkspace } from '../shared/useWorkspace.js';
import { workspaceRpc } from '../../services/workspaceService.js';

const props = defineProps({ contract: { type: Object, required: true } });
const confirming = ref(false);
const w = useWorkspace(() => workspaceRpc('app_checkout_withdrawal_context'));
const { data, error, busy, loading } = w;
const request = computed(() => data.value?.find((item) => item.checkout_id === props.contract.id));
const date = (value) => new Date(value).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
const methods = {
  PIX: 'Pix mensal manual',
  CREDIT_CARD: 'Cartão de crédito mensal recorrente',
  BOLETO: 'Boleto mensal',
};
watch([w.invalidated, () => props.contract.id], () => (confirming.value = false));

function downloadContract() {
  const q = props.contract;
  const terms = q.terms_snapshot;
  const lines = [
    'MeuAgro — Resumo da contratação',
    `Referência do contrato: ${q.id}`,
    `Ambiente: ${q.environment === 'sandbox' ? 'Teste' : 'Produção'}`,
    `Aceite: ${date(q.accepted_at)} (horário de Brasília)`,
    `Plano: ${q.plan_snapshot.name}`,
    `Mensalidade: ${checkoutMoney(q.amount_cents)}`,
    `Pagamento: ${methods[q.billing_type] || q.billing_type}`,
    `Primeiro vencimento: ${q.due_date?.split('-').reverse().join('/') || 'A confirmar'}`,
    `Fornecedor: ${terms.merchant_name || 'MeuAgro'}`,
    `Atendimento: ${terms.support_email || 'Pelo aplicativo'}`,
    `Versão das condições: ${terms.terms_version}`,
    `Termos de Uso: ${terms.terms_url || 'Não configurados nesta oferta'}`,
    `Política de Privacidade: ${terms.privacy_url || 'Não configurada nesta oferta'}`,
    '',
    'Condições gravadas no momento do aceite',
    terms.conditions,
    '',
    'Este resumo registra o aceite da oferta. Consulte a cobrança para verificar a quitação.',
  ];
  downloadVisitFile(
    lines.join('\n'),
    'text/plain;charset=utf-8',
    `meuagro-contratacao-${q.id}.txt`,
  );
}

async function sendRequest() {
  if (!confirming.value) return;
  await w.command('app_checkout_withdrawal_request', { p_checkout: props.contract.id }, () => {
    confirming.value = false;
  });
}
</script>

<template>
  <section class="rural-card contract-actions">
    <h4>Seu contrato</h4>
    <button type="button" class="button button--secondary" @click="downloadContract">
      Baixar condições aceitas
    </button>
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-if="error" class="recover">
      <button
        type="button"
        class="button button--secondary"
        :disabled="loading || busy"
        @click="w.load"
      >
        Atualizar solicitação
      </button>
    </p>
    <div v-if="request" role="status">
      <p>
        <strong>Pedido recebido.</strong> Protocolo {{ request.id }}. Registrado em
        {{ date(request.requested_at) }}.
      </p>
      <p v-if="request.resolved_at">
        <strong>Resposta do atendimento</strong> {{ request.answer }}
      </p>
      <p v-else>
        Aguardando atendimento. Se você ainda não pagou, aguarde a resposta antes de pagar.
      </p>
    </div>
    <template v-else-if="data">
      <button
        type="button"
        class="button button--secondary"
        :disabled="busy || loading"
        @click="confirming = !confirming"
      >
        Solicitar arrependimento da contratação
      </button>
      <form v-if="confirming" @submit.prevent="sendRequest">
        <p>
          Ao confirmar, você pede o encerramento deste contrato e a devolução do valor pago, quando
          aplicável. O protocolo será exibido aqui.
        </p>
        <button class="button" :disabled="busy || loading">
          Confirmar pedido de arrependimento
        </button>
      </form>
    </template>
  </section>
</template>

<style scoped>
.contract-actions {
  margin-top: 1rem;
  padding: 1rem;
  overflow-wrap: anywhere;
}
.contract-actions p {
  margin: 0.75rem 0;
}
.contract-actions button {
  margin: 0.35rem 0.35rem 0.35rem 0;
}
</style>
