const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { createServer } = require('node:http');
const { readFile, mkdir } = require('node:fs/promises');
const { resolve, extname, sep } = require('node:path');
const assert = require('node:assert/strict');
(async () => {
  const root = resolve(process.env.RECOVERY_TEST_DIST || '../work/access-recovery-build'),
    qa = resolve('../work/access-recovery-qa');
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
  await new Promise((done) => server.listen(4201, '127.0.0.1', done));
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

    let broken = true,
      calls = 0;
    const errors = [];
    const access = {
      mode: 'checkout',
      active: false,
      required: true,
      protected: true,
      valid_until: null,
      legacy_access: false,
      selected_plan: null,
    };
    await context.route('http://127.0.0.1:54321/**', async (route) => {
      const path = new URL(route.request().url()).pathname;
      let result = [];
      if (path === '/auth/v1/user') result = user;
      else if (path === '/auth/v1/token') result = session;
      else if (path.endsWith('/app_lite_access')) {
        calls++;
        await new Promise((r) => setTimeout(r, 150));
        result = broken ? null : access;
      } else if (path.endsWith('/app_checkout_context'))
        result = {
          settings: { enabled: false },
          plans: [],
          checkouts: [],
          has_subscription: false,
          valid_until: null,
        };
      else if (path.endsWith('/app_lifecycle_context'))
        result = { active: false, has_provider: false, valid_until: null, payments: [] };
      else if (path === '/functions/v1/billing-asaas')
        result = { enabled: false, environment: 'sandbox' };
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(result),
      });
    });
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('http://127.0.0.1:4201/dashboard');
    await page.getByRole('heading', { name: 'Não foi possível verificar seu plano' }).waitFor();
    const before = calls;
    await page.getByRole('button', { name: 'Tentar novamente', exact: true }).click();
    await page.getByRole('status').filter({ hasText: 'Verificando acesso ao MeuAgro' }).waitFor();
    await page.getByRole('heading', { name: 'Não foi possível verificar seu plano' }).waitFor();
    assert.ok(calls > before);
    const beforeHelp = calls;
    await page.getByRole('link', { name: 'Abrir ajuda pública' }).click();
    await page.getByRole('heading', { name: 'Central de ajuda do MeuAgro' }).waitFor();
    assert.equal(calls, beforeHelp, 'Ajuda pública não deve consultar o plano');
    await page.goto('http://127.0.0.1:4201/dashboard');
    await page.getByRole('heading', { name: 'Não foi possível verificar seu plano' }).waitFor();
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 850 });
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
        false,
      );
      await page.screenshot({ path: resolve(qa, `recuperacao-${width}.png`), fullPage: true });
    }
    broken = false;
    await page.getByRole('button', { name: 'Tentar novamente', exact: true }).click();
    await page.waitForURL('**/choose-plan');
    await page.getByRole('heading', { name: 'Escolha seu plano para começar' }).waitFor();
    assert.equal(
      await page.getByRole('button', { name: /Ir para produtor|Ir para consultor/ }).count(),
      0,
    );
    broken = true;
    await page.goto('http://127.0.0.1:4201/choose-plan');
    await page.getByRole('heading', { name: 'Não foi possível verificar seu plano' }).waitFor();
    await page.getByRole('button', { name: 'Sair da conta', exact: true }).click();
    await page.waitForURL('**/login');
    await page.getByRole('heading', { name: 'Entrar', exact: true }).waitFor();
    assert.deepEqual(errors, []);
    console.log(
      'Recuperação: retry com progresso, ajuda sem consulta de plano, checkout da resposta real e saída sem limpar dados; 320/390/1280.',
    );
  } finally {
    await browser.close();
    await new Promise((done) => server.close(done));
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
