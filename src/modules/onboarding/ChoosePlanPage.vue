<script setup>
import { ref, onMounted, onScopeDispose } from 'vue';
import CheckoutPanel from './CheckoutPanel.vue';
import LifecyclePanel from './LifecyclePanel.vue';
import { getSession } from '../../services/authService.js';
import { resolveAccessMode } from '../../services/accessModeService.js';
import { navigate } from '../../js/router.js';
import '../properties/rural.css';
const checking = ref(false),
  error = ref(''),
  checkout = ref({ hasContract: false, hasSubscription: false });
let disposed = false;
async function check() {
  if (checking.value || !navigator.onLine) return;
  checking.value = true;
  error.value = '';
  try {
    const session = await getSession();
    if (disposed) return;
    const access = await resolveAccessMode(session);
    if (disposed) return;
    if (access.mode !== 'checkout')
      navigate(access.mode === 'lite' ? '/consultor/lite' : '/dashboard', { replace: true });
  } catch (e) {
    if (!disposed) error.value = e.message;
  } finally {
    if (!disposed) checking.value = false;
  }
}
function focus() {
  void check();
}
onMounted(() => window.addEventListener('focus', focus));
onScopeDispose(() => {
  disposed = true;
  window.removeEventListener('focus', focus);
});
</script>
<template>
  <div class="rural-vue choose-plan">
    <header class="rural-panel">
      <p class="eyebrow">Bem-vindo ao MeuAgro</p>
      <h2>Escolha seu plano para começar</h2>
      <p>
        Escolha abaixo o plano que combina com sua rotina. Depois, revise as condições e pague com
        Pix ou cartão recorrente.
      </p>
      <ol class="checkout-steps">
        <li>Escolher plano</li>
        <li>Revisar contratação</li>
        <li>Pagar no Asaas</li>
      </ol>
    </header>
    <p v-if="error" role="alert">{{ error }}</p>
    <CheckoutPanel required-plan @updated="check" @state="checkout = $event" />
    <details v-if="checkout.hasSubscription" class="rural-panel payment-history">
      <summary>Pagamentos, renovação e cancelamento</summary>
      <LifecyclePanel checkout-only @updated="check" />
    </details>
    <section v-if="checkout.hasContract" class="rural-panel">
      <h3>Já concluiu o pagamento?</h3>
      <p>
        A criação da assinatura e o retorno da página de pagamento não confirmam a quitação. Use
        Atualizar contratação na cobrança acima para consultar o Asaas.
      </p>
      <button class="button" :disabled="checking" @click="check">
        {{ checking ? 'Verificando…' : 'Verificar liberação do acesso' }}
      </button>
    </section>
    <footer class="choose-plan-footer">
      <a href="/more/profile" data-link>Meu perfil e sair</a
      ><a href="/more/help?topic=contratacao-obrigatoria" data-link>Ajuda com a contratação</a>
    </footer>
  </div>
</template>
<style scoped>
.choose-plan {
  max-width: 850px;
  margin: auto;
}
li {
  margin: 0.6rem 0;
}
.eyebrow {
  text-transform: uppercase;
  letter-spacing: 0.1em;
  font-size: 0.8rem;
}
button {
  min-height: 44px;
  background: #215f3d;
  color: white;
  padding: 0.8rem 1rem;
  border: 0;
  border-radius: 12px;
}
p {
  overflow-wrap: anywhere;
}
.checkout-steps {
  display: flex;
  flex-wrap: wrap;
  gap: 12px 32px;
  padding-left: 24px;
  font-size: 0.9rem;
}
.choose-plan-footer {
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
  margin: 20px 0;
}
.choose-plan-footer a {
  padding: 8px 0;
  min-height: 44px;
}
.payment-history summary {
  cursor: pointer;
  font-weight: 700;
  padding: 12px 0;
}
</style>
