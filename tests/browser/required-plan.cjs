const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { createServer } = require('node:http');
const { readFile, mkdir } = require('node:fs/promises');
const { resolve, extname, sep } = require('node:path');
const assert = require('node:assert/strict');
(async () => {
  const root = resolve(process.env.PLAN_TEST_DIST || '../work/required-plan-build'),
    qa = resolve('../work/required-plan-qa');
  await mkdir(qa, { recursive: true });
  const server = createServer(async (req, res) => {
    try {
      let p = new URL(req.url, 'http://localhost').pathname;
      if (!extname(p)) p = '/index.html';
      const file = resolve(root, '.' + p);
      if (!file.startsWith(root + sep)) throw Error();
      res.writeHead(200, {
        'content-type':
          {
            '.html': 'text/html',
            '.js': 'text/javascript',
            '.css': 'text/css',
            '.png': 'image/png',
            '.webmanifest': 'application/manifest+json',
          }[extname(file)] || 'application/octet-stream',
      });
      res.end(await readFile(file));
    } catch {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise((done) => server.listen(4199, '127.0.0.1', done));
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROME_EXECUTABLE || undefined,
  });
  try {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      serviceWorkers: 'block',
    });
    const user = {
      id: '11111111-1111-4111-8111-111111111111',
      email: 'novo@example.test',
      aud: 'authenticated',
      role: 'authenticated',
      user_metadata: { full_name: 'Novo Consultor' },
    };
    const token =
      Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url') +
      '.' +
      Buffer.from(
        JSON.stringify({
          sub: user.id,
          role: 'authenticated',
          exp: Math.floor(Date.now() / 1000) + 3600,
        }),
      ).toString('base64url') +
      '.test';
    const session = {
      user,
      access_token: token,
      refresh_token: 'test-refresh',
      expires_in: 3600,
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      token_type: 'bearer',
    };
    await context.addInitScript(
      (s) => localStorage.setItem('sb-127-auth-token', JSON.stringify(s)),
      session,
    );
    let paid = false,
      current = null,
      lastMethod = null,
      enabled = true;
    const settings = {
      enabled: true,
      terms_version: 'teste-60',
      conditions: 'Assinatura mensal. Pix manual e cartão recorrente.',
      merchant_name: 'MeuAgro',
      support_email: 'suporte@example.test',
      terms_url: 'https://example.test/termos',
      privacy_url: 'https://example.test/privacidade',
    };
    const plan = {
      code: 'lite',
      name: 'Consultor Lite',
      monthly_cents: 2000,
      seat_limit: 1,
      storage_bytes: null,
      trial_days: 0,
      change_policy: 'assisted',
    };
    const errors = [];
    await context.route('http://127.0.0.1:54321/**', async (route) => {
      const path = new URL(route.request().url()).pathname,
        body = route.request().postDataJSON() || {};
      let result = [];
      if (path === '/auth/v1/user') result = user;
      else if (path === '/auth/v1/token') result = session;
      else if (path.endsWith('/app_lite_access'))
        result = {
          mode: paid ? 'lite' : 'checkout',
          active: paid,
          protected: true,
          required: !paid,
          legacy_access: false,
          valid_until: paid ? '2030-01-01T00:00:00Z' : null,
        };
      else if (path.endsWith('/app_checkout_context'))
        result = {
          settings: { ...settings, enabled },
          plans: [plan],
          checkouts: current ? [current] : [],
          has_subscription: !!current?.provider_subscription,
          valid_until: paid ? '2030-01-01' : null,
        };
      else if (path.endsWith('/app_lifecycle_context'))
        result = { active: paid, has_provider: false, valid_until: null, payments: [] };
      else if (path.endsWith('/app_lite_context'))
        result = {
          access: { active: true, protected: true },
          summary: { count: 0, sales: 0, earned: 0 },
          received: 0,
          overdue: 0,
          months: [],
          sales: [],
          count: 0,
        };
      else if (path === '/functions/v1/billing-asaas') {
        if (body.action === 'checkout-config') result = { enabled, environment: 'sandbox' };
        else if (body.action === 'checkout-quote') {
          lastMethod = body.method;
          current = {
            id: body.operation,
            plan_snapshot: plan,
            terms_snapshot: settings,
            amount_cents: 2000,
            billing_type: body.method,
            status: 'quoted',
            expires_at: '2030-01-01T00:00:00Z',
            environment: 'sandbox',
            can_discard: true,
          };
          result = current;
        } else if (body.action === 'checkout-start') {
          current = {
            ...current,
            status: 'awaiting_payment',
            accepted_at: new Date().toISOString(),
            provider_subscription: 'sub_test',
            invoice_url: 'https://sandbox.asaas.com/i/test',
            can_discard: false,
          };
          result = { checkout: current };
        } else if (body.action === 'checkout-refresh') {
          paid = true;
          current = { ...current, status: 'completed' };
          result = { checkout: current };
        }
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(result),
      });
    });
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('http://127.0.0.1:4199/dashboard');
    await page.waitForURL('**/choose-plan');
    await page.getByRole('heading', { name: 'Escolha seu plano para começar' }).waitFor();
    assert.equal(
      await page.getByRole('button', { name: /Ir para produtor|Ir para consultor/ }).count(),
      0,
    );
    assert.equal(await page.locator('.bottom-nav__item').count(), 0);
    await page.getByRole('radio', { name: 'Selecionar Consultor Lite', exact: true }).check();
    await page.getByLabel('Pagamento da mensalidade').selectOption('CREDIT_CARD');
    assert.equal(
      await page.getByLabel('Pagamento da mensalidade').locator('option[value="BOLETO"]').count(),
      0,
    );
    await page.getByRole('button', { name: 'Continuar com Consultor Lite' }).click();
    await page.getByRole('heading', { name: 'Revise a oferta', exact: true }).waitFor();
    assert.equal(lastMethod, 'CREDIT_CARD');
    assert.match(page.url(), /choose-plan$/);
    await page.getByLabel('Nome ou razão social').fill('Novo Consultor');
    await page.getByLabel('E-mail de cobrança').fill('novo@example.test');
    await page.getByLabel('CPF ou CNPJ').fill('12345678909');
    await page.getByRole('checkbox').check();
    await page.getByRole('button', { name: 'Confirmar assinatura mensal' }).click();
    await page.getByRole('heading', { name: 'Aguardando pagamento', exact: true }).waitFor();
    assert.match(page.url(), /choose-plan$/);
    const link = page.getByRole('link', {
      name: 'Informar cartão e autorizar recorrência no Asaas',
    });
    assert.equal(await link.getAttribute('href'), 'https://sandbox.asaas.com/i/test');
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
        false,
      );
      await page.screenshot({ path: resolve(qa, `contratacao-${width}.png`), fullPage: true });
    }
    await page.goto('http://127.0.0.1:4199/properties');
    await page.waitForURL('**/choose-plan');
    await page.getByRole('button', { name: 'Atualizar contratação', exact: true }).click();
    await page.waitForURL('**/consultor/lite');
    await page.getByRole('heading', { name: 'Consultor Lite', exact: true }).waitFor();
    await context.setOffline(true);
    await page.evaluate(
      (id) =>
        localStorage.setItem(
          'meuagro-access:http://127.0.0.1:54321:' + id,
          JSON.stringify({
            mode: 'lite',
            legacy_access: false,
            valid_until: '2001-01-01T00:00:00Z',
          }),
        ),
      user.id,
    );
    await page.getByRole('link', { name: 'Vendas', exact: true }).click();
    await page.waitForURL('**/choose-plan');
    await page.getByText('Conecte-se para contratar e acompanhar pagamentos.').waitFor();
    await context.setOffline(false);
    paid = false;
    enabled = false;
    await page.goto('http://127.0.0.1:4199/dashboard');
    await page.waitForURL('**/choose-plan');
    await page.getByText(/A contratação online ainda não foi liberada pelo responsável/).waitFor();
    await context.setOffline(true);
    await page.getByRole('link', { name: 'Plano e pagamento', exact: true }).click();
    await page.getByText('Conecte-se para contratar e acompanhar pagamentos.').waitFor();
    assert.deepEqual(errors, []);
    console.log(
      'Contratação: bloqueio inicial, cartão, aceite, pendência, liberação Lite, billing desativado, offline e telas 320/390/1280.',
    );
  } finally {
    await browser.close();
    await new Promise((done) => server.close(done));
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
