<script setup>
import { ref, onScopeDispose } from 'vue';
import { signOut } from '../../services/authService.js';
import { navigate } from '../../js/router.js';
import '../properties/rural.css';
defineProps({ message: { type: String, default: '' }, retry: { type: Function, required: true } });
const busy = ref(false),
  error = ref('');
let disposed = false;
onScopeDispose(() => {
  disposed = true;
});
async function logout() {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  try {
    await signOut();
    if (!disposed) navigate('/login', { replace: true });
  } catch (e) {
    if (!disposed) error.value = e.message;
  } finally {
    if (!disposed) busy.value = false;
  }
}
</script>
<template>
  <main class="access-recovery" aria-labelledby="access-recovery-title">
    <section class="access-recovery__card">
      <p class="access-recovery__brand">MeuAgro</p>
      <h1 id="access-recovery-title">Não foi possível verificar seu plano</h1>
      <p role="alert">{{ message }}</p>
      <p>
        Isso pode acontecer quando o aplicativo publicado está em uma versão anterior à configuração
        do servidor. Seus registros não foram apagados.
      </p>
      <div class="access-recovery__actions">
        <button type="button" :disabled="busy" @click="retry()">Tentar novamente</button
        ><a href="/help" data-link>Abrir ajuda pública</a
        ><button type="button" class="secondary" :disabled="busy" @click="logout">
          {{ busy ? 'Saindo…' : 'Sair da conta' }}
        </button>
      </div>
      <p v-if="error" role="alert">{{ error }}</p>
      <details>
        <summary>Como atualizar o aplicativo</summary>
        <p>
          Feche todas as abas e janelas do MeuAgro, inclusive o aplicativo instalado, e abra
          novamente com conexão. Se continuar, o administrador precisa conferir a versão publicada
          no Netlify.
        </p>
        <p>
          Não é necessário limpar os dados do site ou reinstalar o aplicativo para tentar novamente.
          Preserve os registros de campo ainda não sincronizados.
        </p>
      </details>
    </section>
  </main>
</template>
<style scoped>
.access-recovery {
  min-height: 70vh;
  display: grid;
  place-items: center;
  padding: 24px;
  font-family: inherit;
  color: var(--color-text, #17382a);
}
.access-recovery__card {
  width: min(100%, 640px);
  box-sizing: border-box;
  padding: clamp(20px, 5vw, 36px);
  border-radius: 24px;
  background: var(--color-surface, #fff);
  border: 1px solid #b8c9bd;
  box-shadow: 0 12px 32px #163b2010;
}
.access-recovery__brand {
  color: #215f3d;
  font-weight: 800;
  letter-spacing: 0.1em;
}
.access-recovery h1 {
  font-size: clamp(1.4rem, 4vw, 1.9rem);
  line-height: 1.3;
}
.access-recovery p {
  line-height: 1.6;
  margin: 1rem 0;
  overflow-wrap: anywhere;
}
.access-recovery__actions {
  display: flex;
  gap: 12px;
  flex-wrap: wrap;
  margin: 24px 0;
}
.access-recovery button,
.access-recovery a {
  min-height: 44px;
  padding: 12px 16px;
  border-radius: 12px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font: inherit;
  font-weight: 700;
  cursor: pointer;
  border: 1px solid #215f3d;
  background: #215f3d;
  color: #fff;
  text-decoration: none;
}
.access-recovery a,
.access-recovery button.secondary {
  background: transparent;
  color: var(--color-text, #17382a);
}
.access-recovery button:disabled {
  opacity: 0.6;
  cursor: wait;
}
.access-recovery summary {
  cursor: pointer;
  min-height: 44px;
  padding: 12px 0;
}
</style>
