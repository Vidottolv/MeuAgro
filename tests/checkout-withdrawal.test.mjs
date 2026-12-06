import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { profileOnboardingFixture } from './profile-onboarding-fixture.mjs';

test('arrependimento da contratação é acessível ao titular antes da vigência e tem protocolo único', async (t) => {
  const f = await profileOnboardingFixture();
  t.after(() => f.db.close());
  await f.db.exec('reset role; create role authenticator;');
  for (const name of [
    'stage_59_consultant_lite.sql',
    'stage_60_required_plan_checkout.sql',
    'stage_62_checkout_withdrawal.sql',
    'stage_62_checkout_withdrawal.sql',
  ]) {
    await f.db.exec(readFileSync(new URL('../supabase/' + name, import.meta.url), 'utf8'));
  }
  const owner = randomUUID(),
    foreign = randomUUID();
  await f.db.query('insert into auth.users(id) values ($1),($2)', [owner, foreign]);
  async function request(user, name, args = []) {
    await f.as(user);
    await f.db.exec('begin');
    try {
      await f.db.query("select set_config('request.path',$1,true)", ['rpc/' + name]);
      await f.rpc('app_registration_request_guard');
      const data = await f.rpc(name, args);
      await f.db.exec('commit');
      return data;
    } catch (e) {
      await f.db.exec('rollback');
      throw e;
    }
  }
  const quote = randomUUID();
  f.asActor(owner);
  assert.equal(
    (
      await f.request({
        action: 'checkout-quote',
        operation: quote,
        plan: 'company10',
        method: 'PIX',
      })
    ).status,
    200,
  );
  const send = (account) =>
    request(account, 'app_checkout_withdrawal_request', [quote, randomUUID()]);
  await assert.rejects(send(owner), /Contratação aceita não encontrada/);
  const started = await f.request({
    action: 'checkout-start',
    id: quote,
    accepted: true,
    payer: { name: 'Titular Teste', email: 'titular@example.test', document: '12345678909' },
  });
  assert.equal(started.status, 200);
  assert.equal((await request(owner, 'app_lite_access')).mode, 'checkout');
  await assert.rejects(send(foreign), /Contratação aceita não encontrada/);
  const item = await send(owner);
  assert.equal((await send(owner)).id, item.id);
  assert.deepEqual(await request(foreign, 'app_checkout_withdrawal_context'), []);
  assert.equal((await request(owner, 'app_checkout_withdrawal_context'))[0].id, item.id);
  assert.equal((await request(owner, 'app_lite_access')).mode, 'checkout');
  await assert.rejects(
    request(owner, 'app_checkout_withdrawal_admin', [0]),
    /Escolha seu plano|Acesso exclusivo/,
  );
  const queue = await request(f.user, 'app_checkout_withdrawal_admin', [0]);
  assert.equal(queue.pending, 1);
  assert.equal(queue.items[0].id, item.id);
  const resolve = (who, outcome = 'no_payment') =>
    request(who, 'app_checkout_withdrawal_resolve', [
      item.id,
      outcome,
      'Assinatura encerrada sem valores pagos.',
      randomUUID(),
    ]);
  await assert.rejects(resolve(owner), /Escolha seu plano|Acesso exclusivo/);
  const finished = await resolve(f.user);
  assert.equal((await resolve(f.user)).resolved_at, finished.resolved_at);
  await assert.rejects(resolve(f.user, 'refunded'), /já foi concluído/);
  const result = (await request(owner, 'app_checkout_withdrawal_context'))[0];
  assert.equal(result.outcome, 'no_payment');
  assert.match(result.answer, /Assinatura encerrada/);
  assert.equal((await request(f.user, 'app_checkout_withdrawal_admin', [0])).pending, 0);
});
