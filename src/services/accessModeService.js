import { reactive } from 'vue';
import { supabase } from '../js/supabase.js';
export const accessMode = reactive({ mode: 'unknown', active: false, protected: false });
// Must include the mandatory subscription screen returned by stage 60.
const ACCESS_MODES = ['full', 'lite', 'checkout'];
let currentUser = '';
export async function resolveAccessMode(session) {
  const user = session?.user?.id || '';
  currentUser = user;
  Object.assign(accessMode, { mode: 'unknown', active: false, protected: false });
  if (!user) return accessMode;
  const key = `meuagro-access:${import.meta.env.VITE_SUPABASE_URL}:${user}`;
  if (!navigator.onLine) {
    let cached;
    try {
      cached = localStorage.getItem(key);
    } catch {}
    let snapshot;
    try {
      snapshot = JSON.parse(cached);
    } catch {
      snapshot = { mode: cached };
    }
    if (!snapshot || !ACCESS_MODES.includes(snapshot.mode))
      throw Error('Conecte-se para identificar o plano da conta.');
    // For newly enrolled accounts, an offline snapshot never extends the paid period.
    const expired =
      snapshot.legacy_access === false && !(Date.parse(snapshot.valid_until) > Date.now());
    Object.assign(accessMode, snapshot, { mode: expired ? 'checkout' : snapshot.mode });
    return accessMode;
  }
  const { data, error } = await supabase.rpc('app_lite_access');
  if (currentUser !== user) throw Error('A conta mudou. Atualize a página.');
  // Preserve compatibility before the administrator installs stage 59.
  if (error && !['PGRST202', '42883'].includes(error.code))
    throw Error('Não foi possível verificar o plano. Atualize a página para tentar novamente.');
  const value = error ? { mode: 'full', active: true } : data;
  if (!ACCESS_MODES.includes(value?.mode))
    throw Error(
      'A resposta de plano não é compatível com esta versão. Atualize o aplicativo e confira a publicação da etapa 60.',
    );
  if (['lite', 'checkout'].includes(value.mode) && !value.protected)
    throw Error('O administrador precisa ativar a proteção de acesso por plano no Supabase.');
  Object.assign(accessMode, value);
  try {
    localStorage.setItem(
      key,
      typeof value.legacy_access === 'boolean'
        ? JSON.stringify({
            mode: value.mode,
            legacy_access: value.legacy_access,
            valid_until: value.valid_until || null,
          })
        : value.mode,
    );
  } catch {}
  return accessMode;
}
export function liteRouteAllowed(path) {
  return (
    path.startsWith('/consultor/lite') ||
    [
      '/help',
      '/more/help',
      '/more/profile',
      '/more/account-plan',
      '/reset-password',
      '/login',
      '/register',
      '/forgot-password',
    ].includes(path)
  );
}

export function checkoutRouteAllowed(path) {
  return [
    '/choose-plan',
    '/help',
    '/more/help',
    '/more/profile',
    '/reset-password',
    '/login',
    '/register',
    '/forgot-password',
  ].includes(path);
}
