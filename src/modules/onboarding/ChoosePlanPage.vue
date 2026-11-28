<script setup>
import { ref, onMounted, onScopeDispose } from 'vue';
import CheckoutPanel from './CheckoutPanel.vue';
import LifecyclePanel from './LifecyclePanel.vue';
import { getSession } from '../../services/authService.js';
import { resolveAccessMode } from '../../services/accessModeService.js';
import { navigate } from '../../js/router.js';
import '../properties/rural.css';
const checking = ref(false),
  error = ref('');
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
        Selecione um plano, revise as condições e conclua o pagamento. Os recursos ficam disponíveis
        após a confirmação financeira.
      </p>
      <ol>
        <li>Escolha o plano e a forma de pagamento.</li>
        <li>Confirme a contratação e abra o pagamento no Asaas.</li>
        <li>Volte para cá e confira a liberação do acesso.</li>
      </ol>
      <p>
        <strong>Pix:</strong> você paga cada mensalidade manualmente.
        <strong>Cartão de crédito:</strong> você informa o cartão na página do Asaas e autoriza
        cobranças mensais recorrentes.
      </p>
      <p>
        O Consultor Lite oferece apenas vendas e comissões, sem modo produtor. Os planos disponíveis
        e seus preços aparecem abaixo.
      </p>
    </header>
    <p v-if="error" role="alert">{{ error }}</p>
    <CheckoutPanel required-plan @updated="check" />
    <LifecyclePanel checkout-only @updated="check" />
    <section class="rural-panel">
      <h3>Já concluiu o pagamento?</h3>
      <p>
        A criação da assinatura e o retorno da página de pagamento não confirmam a quitação. Use
        Atualizar contratação na cobrança acima para consultar o Asaas.
      </p>
      <button class="button" :disabled="checking" @click="check">
        {{ checking ? 'Verificando…' : 'Verificar liberação do acesso' }}
      </button>
      <p>
        Se não houver planos disponíveis ou a contratação estiver desativada, entre em contato com o
        atendimento. Você continua podendo acessar seu perfil e sair da conta.
      </p>
      <a href="/more/profile" data-link>Meu perfil e sair</a> ·
      <a href="/more/help?topic=contratacao-obrigatoria" data-link>Ajuda com a contratação</a>
    </section>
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
</style>
