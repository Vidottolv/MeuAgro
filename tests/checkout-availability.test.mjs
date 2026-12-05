import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  checkoutAvailability,
  supportMail,
  planFeatures,
} from '../src/modules/onboarding/checkoutAvailability.js';
import { profileOnboardingFixture } from './profile-onboarding-fixture.mjs';
const ready = () => ({
  plans: [{ code: 'lite' }],
  settings: { enabled: true },
  config: { available: true, enabled: true, environment: 'sandbox' },
});
test('identifica catálogo vazio e contratação desativada sem esconder a seleção', () => {
  const d = ready();
  d.plans = [];
  d.settings.enabled = false;
  assert.deepEqual(
    checkoutAvailability(d).reasons.map((x) => x.code),
    ['catalog', 'settings'],
  );
  assert.equal(checkoutAvailability(d).ready, false);
});
test('distingue erro de conexão, função desativada, ambiente e produção sem termos', () => {
  let d = ready();
  d.config.available = false;
  assert.equal(checkoutAvailability(d).code, 'connection');
  d = ready();
  d.config.enabled = false;
  assert.equal(checkoutAvailability(d).code, 'provider');
  d = ready();
  d.config.environment = null;
  assert.equal(checkoutAvailability(d).code, 'environment');
  d = ready();
  d.config.environment = 'production';
  assert.equal(checkoutAvailability(d).code, 'terms');
  Object.assign(d.settings, {
    merchant_name: 'MeuAgro',
    support_email: 'suporte@example.test',
    terms_url: 'https://example.test/termos',
    privacy_url: 'https://example.test/privacidade',
  });
  assert.equal(checkoutAvailability(d).ready, true);
});
test('contato não aceita URLs ou injeção; Lite descreve explicitamente restrição de modo', () => {
  assert.equal(supportMail('javascript:alert(1)'), null);
  assert.equal(supportMail('a@test.com\r\nBcc:x@test.com'), null);
  assert.ok(supportMail('suporte@example.test').startsWith('mailto:'));
  assert.ok(planFeatures({ code: 'lite' }).some((s) => s.includes('sem modo produtor')));
});
test('publica os sete preços aprovados sem alterar contratos existentes ou criar cobranças', async (t) => {
  const f = await profileOnboardingFixture();
  t.after(() => f.db.close());
  await f.db.exec('reset role');
  // Stage 59 creates Lite; the fixture already has the rest of the plan catalog.
  await f.db.exec("insert into app_plans(code,name,seat_limit) values('lite','Consultor Lite',1)");
  const before = (
    await f.db.query('select to_jsonb(s) data from app_subscriptions s order by user_id')
  ).rows;
  const payments = (await f.db.query('select count(*) n from app_billing_payments')).rows[0].n;
  const sql = readFileSync(
    new URL('../supabase/stage_61_checkout_catalog.sql', import.meta.url),
    'utf8',
  );
  await f.db.exec(sql);
  await f.db.exec(sql);
  const actual = (
    await f.db.query('select code,monthly_cents,published from app_plans order by code')
  ).rows;
  const expected = {
    lite: 4900,
    producer: 7900,
    independent: 13900,
    company10: 59900,
    company20: 99900,
    company50: 199900,
    company100: 349900,
  };
  for (const p of actual) {
    assert.equal(p.monthly_cents, expected[p.code]);
    assert.equal(p.published, true);
  }
  assert.deepEqual(
    (await f.db.query('select to_jsonb(s) data from app_subscriptions s order by user_id')).rows,
    before,
  );
  assert.equal(
    (await f.db.query('select count(*) n from app_billing_payments')).rows[0].n,
    payments,
  );
  assert.equal(
    (await f.db.query('select enabled from app_checkout_settings')).rows[0].enabled,
    true,
  );
});
