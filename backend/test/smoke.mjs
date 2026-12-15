// Smoke test: starts the built server in NODE_ENV=test (mock upstream),
// exercises session -> wrong captcha -> refresh -> correct lookup, then
// verifies the test-only captcha-code hook does NOT exist in normal mode.
// No real CaneUP calls, no real UGC/grower data.
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

let passed = 0;
function check(name, condition) {
  if (!condition) throw new Error(`FAIL: ${name}`);
  passed += 1;
  console.log(`ok ${passed} - ${name}`);
}

async function waitForHealth(base, child) {
  for (let i = 0; i < 50; i += 1) {
    if (child.exitCode !== null) throw new Error('server exited early');
    try {
      const res = await fetch(`${base}/health`);
      if (res.ok) return res.json();
    } catch {
      // not up yet
    }
    await sleep(200);
  }
  throw new Error(`server did not become healthy at ${base}`);
}

async function json(res) {
  return { status: res.status, body: await res.json() };
}

function startServer(port, nodeEnv) {
  return spawn(process.execPath, ['dist/server.js'], {
    cwd: new URL('..', import.meta.url).pathname,
    env: { ...process.env, PORT: String(port), NODE_ENV: nodeEnv, UPSTREAM_ADAPTER: 'mock' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

const testPort = 4011;
const normalPort = 4012;
const base = `http://127.0.0.1:${testPort}`;
const normalBase = `http://127.0.0.1:${normalPort}`;
let server;
let normalServer;

try {
  server = startServer(testPort, 'test');
  const health = await waitForHealth(base, server);
  check('health reports mock upstream', health.ok === true && health.upstream === 'mock');

  const created = await json(await fetch(`${base}/api/cane/session`, { method: 'POST' }));
  check('create session returns 201', created.status === 201);
  check('session has id', typeof created.body.sessionId === 'string' && created.body.sessionId.length > 0);
  check(
    'captcha is an SVG data URI',
    typeof created.body.captchaImageDataUri === 'string' &&
      created.body.captchaImageDataUri.startsWith('data:image/svg+xml'),
  );
  check('expiry is about 300 seconds', created.body.expiresInSeconds > 290 && created.body.expiresInSeconds <= 300);
  const sessionId = created.body.sessionId;
  const firstCaptcha = created.body.captchaImageDataUri;

  const wrong = await json(
    await fetch(`${base}/api/cane/lookup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId, captcha: '!!!!!', ugc: '1234567890' }),
    }),
  );
  check('wrong captcha returns 400', wrong.status === 400);
  check('wrong captcha code is CAPTCHA_INVALID', wrong.body.error?.code === 'CAPTCHA_INVALID');
  check(
    'wrong captcha returns a fresh captcha image',
    typeof wrong.body.error?.captchaImageDataUri === 'string' &&
      wrong.body.error.captchaImageDataUri !== firstCaptcha,
  );

  const refreshed = await json(
    await fetch(`${base}/api/cane/session/${sessionId}/refresh`, { method: 'POST' }),
  );
  check('refresh returns 200', refreshed.status === 200);
  check(
    'refresh returns a new captcha image',
    typeof refreshed.body.captchaImageDataUri === 'string' &&
      refreshed.body.captchaImageDataUri !== wrong.body.error.captchaImageDataUri,
  );

  const hook = await json(await fetch(`${base}/__test__/sessions/${sessionId}/captcha-code`));
  check('test hook returns mock code in NODE_ENV=test', typeof hook.body.captchaCode === 'string' && hook.body.captchaCode.length === 5);

  const lookup = await json(
    await fetch(`${base}/api/cane/lookup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId, captcha: hook.body.captchaCode, ugc: '1234567890' }),
    }),
  );
  check('correct lookup returns 200', lookup.status === 200);
  check('record is clearly mock', lookup.body.record?.isMock === true && lookup.body.record?.source === 'mock');
  check('record total bonding is 900', lookup.body.record?.totalBondingQuintals === 900);
  check('record has 2 survey plots', Array.isArray(lookup.body.record?.surveyPlots) && lookup.body.record.surveyPlots.length === 2);

  const reuse = await json(
    await fetch(`${base}/api/cane/lookup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId, captcha: hook.body.captchaCode, ugc: '1234567890' }),
    }),
  );
  check('reusing a consumed session returns SESSION_EXPIRED', reuse.status === 410 && reuse.body.error?.code === 'SESSION_EXPIRED');

  const created2 = await json(await fetch(`${base}/api/cane/session`, { method: 'POST' }));
  const hook2 = await json(
    await fetch(`${base}/__test__/sessions/${created2.body.sessionId}/captcha-code`),
  );
  const notFound = await json(
    await fetch(`${base}/api/cane/lookup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: created2.body.sessionId,
        captcha: hook2.body.captchaCode,
        ugc: '0000000000',
      }),
    }),
  );
  check('documented test UGC returns RECORD_NOT_FOUND', notFound.status === 404 && notFound.body.error?.code === 'RECORD_NOT_FOUND');

  const invalid = await json(
    await fetch(`${base}/api/cane/lookup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: created2.body.sessionId, captcha: 'ABCDE', ugc: 'abc' }),
    }),
  );
  check('non-numeric UGC returns VALIDATION_ERROR', invalid.status === 400 && invalid.body.error?.code === 'VALIDATION_ERROR');

  normalServer = startServer(normalPort, 'production');
  await waitForHealth(normalBase, normalServer);
  const normalCreated = await json(await fetch(`${normalBase}/api/cane/session`, { method: 'POST' }));
  const normalHook = await fetch(
    `${normalBase}/__test__/sessions/${normalCreated.body.sessionId}/captcha-code`,
  );
  check('test hook is absent (404) in normal mode', normalHook.status === 404);

  console.log(`\nSMOKE TEST PASSED: ${passed}/${passed} checks`);
} finally {
  server?.kill();
  normalServer?.kill();
}
