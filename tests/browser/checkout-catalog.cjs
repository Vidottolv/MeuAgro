const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { createServer } = require('node:http');
const { readFile, mkdir } = require('node:fs/promises');
const { resolve, extname, sep } = require('node:path');
const assert = require('node:assert/strict');
(async () => {
  const root = resolve(process.env.CHECKOUT_UX_DIST || '../work/checkout-ux-build'),
    qa = resolve('../work/checkout-ux-qa');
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
  await new Promise((done) => server.listen(4202, '127.0.0.1', done));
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

    let apiFailure = false,
      providerEnabled = false,
      settingsEnabled = false,
      empty = false,
      isAdmin = false;
    const plans = [
      ['lite', 'Consultor Lite', 4900, 1],
      ['producer', 'Produtor', 7900, 1],
      ['independent', 'Consultor independente', 13900, 1],
      ['company10', 'Empresa 10', 59900, 11],
      ['company20', 'Empresa 20', 99900, 21],
      ['company50', 'Empresa 50', 199900, 51],
      ['company100', 'Empresa 100', 349900, 101],
    ].map(([code, name, monthly_cents, seat_limit]) => ({ code, name, monthly_cents, seat_limit }));
    await context.route('http://127.0.0.1:54321/**', async (route) => {
      const path = new URL(route.request().url()).pathname;
      let result = [];
      if (path === '/auth/v1/user') result = user;
      else if (path === '/auth/v1/token') result = session;
      else if (path.endsWith('/app_lite_access'))
        result = { mode: 'checkout', active: false, protected: true, required: true };
      else if (path.endsWith('/app_is_platform_admin')) result = isAdmin;
      else if (path.endsWith('/app_checkout_context'))
        result = {
          settings: { enabled: settingsEnabled, support_email: 'suporte@example.test' },
          plans: empty ? [] : plans,
          checkouts: [],
          has_subscription: false,
        };
      else if (path === '/functions/v1/billing-asaas') {
        if (apiFailure) {
          await route.fulfill({
            status: 503,
            contentType: 'application/json',
            body: JSON.stringify({ error: 'Cobrança ainda não ativada pelo administrador.' }),
          });
          return;
        }
        result = { enabled: providerEnabled, environment: 'sandbox' };
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(result),
      });
    });
    const page = await context.newPage(),
      errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('http://127.0.0.1:4202/dashboard');
    await page.waitForURL('**/choose-plan');
    await page.getByRole('heading', { name: 'Contratação aguardando liberação' }).waitFor();
    await page.getByRole('button', { name: 'Todos', exact: true }).click();
    assert.equal(await page.getByRole('radio').count(), 7);
    await page.getByRole('button', { name: 'Consultores', exact: true }).click();
    assert.equal(await page.getByRole('heading', { name: 'Já concluiu o pagamento?' }).count(), 0);
    assert.equal(await page.getByText('Últimas cobranças sincronizadas (até 24)').count(), 0);
    await page.getByRole('radio', { name: 'Selecionar Consultor Lite', exact: true }).check();
    assert.equal(
      await page
        .getByRole('button', { name: 'Continuar com Consultor Lite', exact: true })
        .isDisabled(),
      true,
    );
    await page
      .getByText('Exclusivo para consultores; sem modo produtor', { exact: true })
      .waitFor();
    assert.equal(
      await page.getByRole('link', { name: 'Falar com o suporte' }).getAttribute('href'),
      'mailto:suporte%40example.test',
    );
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
        false,
      );
      await page.screenshot({ path: resolve(qa, `catalogo-${width}.png`), fullPage: true });
    }
    settingsEnabled = true;
    providerEnabled = true;
    await page.getByRole('button', { name: 'Atualizar planos e histórico' }).click();
    await page.waitForFunction(
      () => !document.body.textContent.includes('Contratação aguardando liberação'),
    );
    assert.equal(
      await page
        .getByRole('button', { name: 'Continuar com Consultor Lite', exact: true })
        .isEnabled(),
      true,
    );
    await page.screenshot({ path: resolve(qa, 'catalogo-ativado.png'), fullPage: true });
    empty = true;
    await page.getByRole('button', { name: 'Atualizar planos e histórico' }).click();
    await page
      .getByText(
        'Os planos aparecerão aqui com preço e botão de seleção assim que forem publicados. Nenhum pagamento pode ser iniciado antes disso.',
      )
      .waitFor();
    assert.equal(await page.getByRole('radio').count(), 0);
    empty = false;
    apiFailure = true;
    isAdmin = true;
    await page.getByRole('button', { name: 'Atualizar planos e histórico' }).click();
    await page.getByRole('heading', { name: 'Não foi possível consultar o pagamento' }).waitFor();
    assert.equal(await page.getByRole('radio').count(), 2);
    await page.getByText('Configuração da contratação — administrador', { exact: true }).click();
    await page
      .getByText('Cobrança ainda não ativada pelo administrador.', { exact: true })
      .waitFor();
    assert.equal(
      await page
        .getByRole('button', { name: 'Continuar com Consultor Lite', exact: true })
        .isDisabled(),
      true,
    );
    assert.deepEqual(errors, []);
    console.log(
      'Catálogo: sete planos e preços, bloqueios separados, seleção visível, contato, ativação, catálogo vazio, erro de API e diagnóstico administrativo.',
    );
  } finally {
    await browser.close();
    await new Promise((done) => server.close(done));
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
