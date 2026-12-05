export function checkoutAvailability(data) {
  const reasons = [];
  if (!data) return { ready: false, reasons, code: 'loading' };
  if (!Array.isArray(data.plans) || !data.plans.length)
    reasons.push({
      code: 'catalog',
      text: 'Os planos e preços ainda estão sendo disponibilizados pelo responsável.',
    });
  if (data.settings?.enabled !== true)
    reasons.push({
      code: 'settings',
      text: 'A contratação online ainda não foi liberada pelo responsável.',
    });
  if (data.config?.available !== true)
    reasons.push({
      code: 'connection',
      text: 'Não foi possível consultar o serviço de pagamento. Tente atualizar os planos.',
    });
  else if (data.config.enabled !== true)
    reasons.push({
      code: 'provider',
      text: 'O pagamento online ainda não está ativado. Aguarde a liberação ou fale com o suporte.',
    });
  if (
    data.config?.available === true &&
    !['sandbox', 'production'].includes(data.config.environment)
  )
    reasons.push({
      code: 'environment',
      text: 'O serviço de pagamento precisa ser configurado pelo responsável.',
    });
  if (
    data.config?.environment === 'production' &&
    (!data.settings?.merchant_name?.trim() ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.settings?.support_email || '') ||
      !safeHttps(data.settings?.terms_url) ||
      !safeHttps(data.settings?.privacy_url))
  )
    reasons.push({
      code: 'terms',
      text: 'As informações comerciais e os termos de contratação ainda precisam ser concluídos pelo responsável.',
    });
  return { ready: reasons.length === 0, reasons, code: reasons[0]?.code || 'ready' };
}
function safeHttps(value) {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}
export function supportMail(value) {
  const email = String(value || '').trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? 'mailto:' + encodeURIComponent(email) : null;
}
export function planFeatures(plan) {
  if (plan.code === 'lite')
    return [
      'Vendas por produtor e produto',
      'Comissões, parcelas e recebimentos',
      'Exclusivo para consultores; sem modo produtor',
    ];
  if (plan.code === 'producer')
    return [
      'Propriedades, talhões e plantios',
      'Acompanhamento da safra por fotos',
      'Estoque e gestão financeira da produção',
    ];
  if (plan.code === 'independent')
    return [
      'Rotina do consultor e visitas técnicas',
      'Acompanhamento de clientes e trabalho comercial',
      'Recursos do plano completo, conforme permissões',
    ];
  if (/^company\d+$/.test(plan.code))
    return [
      `Titular e até ${Math.max(0, Number(plan.seat_limit) - 1)} representantes`,
      'Gestão de equipe e acompanhamento comercial',
      'Permissões por vínculo e função',
    ];
  return ['Acesso conforme as condições do plano publicado'];
}
export const checkoutMoney = (value) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(
    Number(value) / 100,
  );
