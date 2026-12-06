<script setup>
import { ref, watch } from 'vue';
import { checkoutMoney } from './checkoutAvailability.js';
import { useWorkspace } from '../shared/useWorkspace.js';
import { workspaceRpc } from '../../services/workspaceService.js';

const offset = ref(0);
const w = useWorkspace(() =>
  workspaceRpc('app_checkout_withdrawal_admin', { p_offset: offset.value }),
);
const { data, error, notice, busy, loading } = w;
const editing = ref(null);
const outcome = ref('');
const answer = ref('');
const checked = ref(false);
const outcomes = {
  refunded: 'Estorno realizado no Asaas',
  no_payment: 'Encerrada sem pagamento',
  answered: 'Respondida com justificativa',
};
watch(w.invalidated, () => (editing.value = null));
function edit(item) {
  editing.value = item.id;
  outcome.value = '';
  answer.value = '';
  checked.value = false;
}
function page(delta) {
  offset.value += delta;
  editing.value = null;
  void w.load();
}
async function resolve(item) {
  if (!checked.value) return;
  await w.command(
    'app_checkout_withdrawal_resolve',
    {
      p_id: item.id,
      p_outcome: outcome.value,
      p_answer: answer.value,
    },
    () => (editing.value = null),
  );
}
</script>

<template>
  <section class="rural-panel">
    <h3>Pedidos de arrependimento</h3>
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-if="notice" role="status">{{ notice }}</p>
    <button class="button button--secondary" :disabled="loading || busy" @click="w.load">
      Atualizar pedidos
    </button>
    <template v-if="data">
      <p>{{ data.pending }} pendente(s). Atenda primeiro os pedidos mais antigos.</p>
      <p v-if="!data.items.length">Nenhum pedido nesta página.</p>
      <article v-for="item in data.items" :key="item.id" class="rural-card withdrawal-item">
        <h4>
          {{ item.plan_name }} · {{ checkoutMoney(item.amount_cents) }} ·
          {{ item.environment === 'sandbox' ? 'Teste' : 'Produção' }}
        </h4>
        <p>
          Protocolo {{ item.id }} · Recebido em
          {{ new Date(item.requested_at).toLocaleString('pt-BR') }}
        </p>
        <p>
          Aceite em {{ new Date(item.accepted_at).toLocaleString('pt-BR') }} · Titular
          {{ item.user_id }}
        </p>
        <p>Assinatura no Asaas {{ item.provider_subscription || 'Ainda não vinculada' }}</p>
        <p v-if="item.resolved_at">{{ outcomes[item.outcome] }}. {{ item.answer }}</p>
        <button
          v-else
          type="button"
          class="button button--secondary"
          :disabled="busy"
          @click="edit(item)"
        >
          Responder pedido
        </button>
        <form v-if="editing === item.id" @submit.prevent="resolve(item)">
          <p>
            Confira a cobrança e, conforme o caso, processe o cancelamento ou estorno no Asaas.
            Depois registre aqui o resultado para o cliente.
          </p>
          <label
            >Resultado
            <select v-model="outcome" required>
              <option value="">Selecione</option>
              <option v-for="(label, key) in outcomes" :key="key" :value="key">{{ label }}</option>
            </select>
          </label>
          <label
            >Resposta ao cliente
            <textarea v-model="answer" minlength="8" maxlength="1500" required />
          </label>
          <label
            ><input v-model="checked" type="checkbox" required /> Conferi o resultado no provedor e
            a resposta ao cliente.</label
          >
          <button class="button" :disabled="busy || loading">Registrar resposta</button>
        </form>
      </article>
      <button
        v-if="offset"
        class="button button--secondary"
        :disabled="loading || busy"
        @click="page(-30)"
      >
        Página anterior
      </button>
      <button
        v-if="data.items.length === 30"
        class="button button--secondary"
        :disabled="loading || busy"
        @click="page(30)"
      >
        Próxima página
      </button>
    </template>
  </section>
</template>

<style scoped>
.withdrawal-item {
  margin-top: 0.8rem;
  padding: 1rem;
  overflow-wrap: anywhere;
}
label {
  display: block;
  margin: 0.8rem 0;
}
textarea,
select {
  display: block;
  width: 100%;
  max-width: 40rem;
}
</style>
