import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { profileOnboardingFixture } from './profile-onboarding-fixture.mjs';

test('conta nova: escolha obrigatória, cartão recorrente e liberação financeira', async (t) => {
  const f = await profileOnboardingFixture();
  t.after(() => f.db.close());
  await f.db.exec(`reset role;create role authenticator;
 alter table properties enable row level security;
 create policy fixture_own_properties on properties to authenticated using(user_id=auth.uid()) with check(user_id=auth.uid());
 grant select on properties to authenticated;`);
  await f.db.exec(
    readFileSync(new URL('../supabase/stage_59_consultant_lite.sql', import.meta.url), 'utf8'),
  );
  const sql = readFileSync(
    new URL('../supabase/stage_60_required_plan_checkout.sql', import.meta.url),
    'utf8',
  );
  await f.db.exec(sql);
  const user = randomUUID();
  await f.db.query('insert into auth.users(id) values($1)', [user]);
  // Running the migration again must not turn a newly registered account into a legacy account.
  await f.db.exec(sql);
  async function request(name, args = [], path = 'rpc/' + name, uid = user) {
    await f.as(uid);
    await f.db.exec('begin');
    try {
      await f.db.query("select set_config('request.path',$1,true)", [path]);
      await f.rpc('app_registration_request_guard');
      const result = await f.rpc(name, args);
      await f.db.exec('commit');
      return result;
    } catch (e) {
      await f.db.exec('rollback');
      throw e;
    }
  }
  await t.test('não libera dados, RPCs agrícolas ou teste gratuito antes de pagar', async () => {
    const access = await request('app_lite_access');
    assert.equal(access.mode, 'checkout');
    assert.equal(access.protected, true);
    await assert.rejects(request('app_lite_access', [], 'properties'), /Escolha seu plano/);
    await assert.rejects(
      request('app_lite_access', [], 'rpc/app_trial_start'),
      /Escolha seu plano/,
    );
    await assert.rejects(
      request('app_lite_access', [], 'rpc/app_onboarding_context'),
      /Escolha seu plano/,
    );
    assert.equal((await request('app_lite_access', [], 'profiles')).mode, 'checkout');
    assert.equal((await request('app_checkout_context')).has_subscription, false);
    await f.as(user);
    await assert.rejects(
      f.db.exec('update app_enrollment set legacy_access=true'),
      /permission denied/,
    );
    await f.db.exec('reset role');
    await f.db.query('insert into properties(id,user_id,name) values($1,$2,$3)', [
      randomUUID(),
      user,
      'Registro protegido',
    ]);
    await f.as(user);
    assert.equal((await f.db.query('select * from properties')).rows.length, 0);
  });
  await t.test('contas antigas conservam acesso', async () => {
    assert.equal(
      (await request('app_lite_access', [], 'rpc/app_lite_access', f.user)).mode,
      'full',
    );
  });
  f.asActor(user);
  let offer;
  await t.test('preço é do servidor e seleção da oferta ainda não libera recursos', async () => {
    const id = randomUUID();
    offer = await f.request({
      action: 'checkout-quote',
      operation: id,
      plan: 'company10',
      method: 'CREDIT_CARD',
      amount_cents: 1,
    });
    assert.equal(offer.status, 200);
    assert.equal(offer.body.amount_cents, 1000);
    assert.equal(offer.body.billing_type, 'CREDIT_CARD');
    assert.equal((await request('app_lite_access')).selected_plan, 'company10');
    assert.equal((await request('app_lite_access')).mode, 'checkout');
    assert.equal(
      f.provider.posts.filter(
        (p) => p[0] === '/subscriptions' && p[1].billingType === 'CREDIT_CARD',
      ).length,
      0,
    );
  });
  let payment;
  await t.test(
    'cria recorrência sem receber dados do cartão e mantém pendente bloqueado',
    async () => {
      const result = await f.request({
        action: 'checkout-start',
        id: offer.body.id,
        accepted: true,
        payer: { name: 'Novo titular', email: 'novo@example.test', document: '12345678909' },
      });
      assert.equal(result.status, 200);
      assert.equal(result.body.checkout.status, 'awaiting_payment');
      assert.match(result.body.checkout.invoice_url, /sandbox.asaas.com/);
      const post = f.provider.posts.find(
        (p) => p[0] === '/subscriptions' && p[1].billingType === 'CREDIT_CARD',
      )[1];
      assert.equal(post.cycle, 'MONTHLY');
      assert.equal(post.value, 10);
      assert.equal('creditCard' in post, false);
      assert.equal('creditCardToken' in post, false);
      assert.equal((await request('app_lite_access')).mode, 'checkout');
      payment = f.provider.payments.find(
        (p) => p.subscription === result.body.checkout.provider_subscription,
      );
      assert.ok(payment);
    },
  );
  await t.test('pagamento insuficiente não libera; confirmado correto libera', async () => {
    payment.status = 'RECEIVED';
    payment.value = 0.01;
    const body = {
      id: 'evt_' + randomUUID(),
      event: 'PAYMENT_RECEIVED',
      payment: { id: payment.id },
    };
    assert.equal((await f.request(body)).status, 200);
    assert.equal((await request('app_lite_access')).mode, 'checkout');
    payment.value = 10;
    body.id = 'evt_' + randomUUID();
    assert.equal((await f.request(body)).status, 200);
    const access = await request('app_lite_access');
    assert.equal(access.mode, 'full');
    assert.equal(access.active, true);
    assert.equal((await request('app_lite_access', [], 'properties')).mode, 'full');
  });
  await t.test('reenvio não duplica assinatura e chargeback bloqueia novamente', async () => {
    const before = f.provider.posts.length;
    await f.cool();
    await f.request({ action: 'checkout-refresh', id: offer.body.id });
    assert.equal(f.provider.posts.length, before);
    payment.status = 'CHARGEBACK_REQUESTED';
    await f.request({
      id: 'evt_' + randomUUID(),
      event: 'PAYMENT_CHARGEBACK_REQUESTED',
      payment: { id: payment.id },
    });
    assert.equal((await request('app_lite_access')).mode, 'checkout');
  });
  await t.test('Pix continua manual e selecionado Lite não oferece modo produtor', async () => {
    await f.db.exec('reset role');
    const other = randomUUID();
    await f.db.query('insert into auth.users(id) values($1)', [other]);
    await f.db.exec("update app_plans set monthly_cents=2000,published=true where code='lite'");
    f.asActor(other);
    const q = await f.request({
      action: 'checkout-quote',
      operation: randomUUID(),
      plan: 'lite',
      method: 'PIX',
    });
    assert.equal(q.status, 200);
    assert.equal(
      (await request('app_lite_access', [], 'rpc/app_lite_access', other)).mode,
      'checkout',
    );
    const result = await f.request({
      action: 'checkout-start',
      id: q.body.id,
      accepted: true,
      payer: { name: 'Novo Lite', email: 'lite@example.test', document: '98765432100' },
    });
    assert.equal(result.status, 200);
    const post = f.provider.posts.filter((p) => p[0] === '/subscriptions').at(-1)[1];
    assert.equal(post.billingType, 'PIX');
    assert.equal(post.pixAutomaticAuthorizationMode, 'DISABLED');
    const pay = f.provider.payments.find(
      (p) => p.subscription === result.body.checkout.provider_subscription,
    );
    pay.status = 'RECEIVED';
    await f.request({
      id: 'evt_' + randomUUID(),
      event: 'PAYMENT_RECEIVED',
      payment: { id: pay.id },
    });
    assert.equal((await request('app_lite_access', [], 'rpc/app_lite_access', other)).mode, 'lite');
    await assert.rejects(request('app_lite_access', [], 'properties', other), /Lite/);
  });
});
