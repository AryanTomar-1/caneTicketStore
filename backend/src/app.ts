import express, { type NextFunction, type Request, type Response } from 'express';
import type { UpstreamAdapter } from './adapter';
import { MockUpstreamAdapter } from './mockAdapter';
import { RealUpstreamAdapter } from './realAdapter';
import { MAX_CAPTCHA_ATTEMPTS, SessionStore } from './sessionStore';
import { CaneError } from './types';

function selectAdapter(): UpstreamAdapter {
  return process.env.UPSTREAM_ADAPTER === 'real'
    ? new RealUpstreamAdapter()
    : new MockUpstreamAdapter();
}

function sendError(res: Response, err: unknown): void {
  if (err instanceof CaneError) {
    res.status(err.status).json({
      error: {
        code: err.code,
        message: err.message,
        ...(err.captchaImageDataUri
          ? { captchaImageDataUri: err.captchaImageDataUri }
          : {}),
      },
    });
    return;
  }
  // Never echo internal errors (or request values) to the client.
  console.error('[cane-backend] unexpected error:', err instanceof Error ? err.message : 'unknown');
  res.status(503).json({
    error: {
      code: 'UPSTREAM_UNAVAILABLE',
      message: 'Service abhi uplabdh nahi hai. Baad me prayas karein.',
    },
  });
}

function requireString(body: unknown, field: string): string {
  const value = (body as Record<string, unknown> | null)?.[field];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new CaneError('VALIDATION_ERROR', `${field} is required.`, 400);
  }
  return value.trim();
}

export function createApp(adapter: UpstreamAdapter = selectAdapter()) {
  const app = express();
  const store = new SessionStore();

  app.disable('x-powered-by');
  app.use(express.json({ limit: '32kb' }));

  // Prototype CORS: the Android app is not a browser, but this keeps local
  // web/curl testing simple. Tighten before any real deployment.
  app.use((_req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.options('*', (_req, res) => res.sendStatus(204));

  // Access log: method/path/status/duration only. Never bodies, UGC, or captcha.
  app.use((req, res, next) => {
    const started = Date.now();
    res.on('finish', () => {
      console.log(
        `[cane-backend] ${req.method} ${req.path} ${res.statusCode} ${Date.now() - started}ms`,
      );
    });
    next();
  });

  app.get('/health', (_req, res) => {
    res.json({ ok: true, upstream: adapter.name });
  });

  // Friendly index so opening the backend in a browser is not confusing.
  app.get('/', (_req, res) => {
    res.json({
      ok: true,
      service: 'cane-enquiry-backend',
      upstream: adapter.name,
      routes: [
        'GET /health',
        'POST /api/cane/session',
        'POST /api/cane/session/:sessionId/refresh',
        'POST /api/cane/lookup',
      ],
      note: 'Captcha routes are POST only. Opening them in a browser (GET) will not work; use the app or curl.',
    });
  });

  // Method hints for the common mistake of opening POST routes in a browser.
  const postOnly = (_req: Request, res: Response) => {
    res.status(405).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Use POST for this route, not GET. Example: curl -X POST http://localhost:4000/api/cane/session',
      },
    });
  };
  app.get('/api/cane/session', postOnly);
  app.get('/api/cane/lookup', postOnly);

  app.post('/api/cane/session', async (_req, res) => {
    try {
      const upstream = await adapter.createSession();
      const session = store.create(upstream);
      res.status(201).json({
        sessionId: session.id,
        captchaImageDataUri: upstream.captchaImageDataUri,
        expiresInSeconds: store.expiresInSeconds(session),
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/cane/session/:sessionId/refresh', async (req, res) => {
    try {
      const session = store.get(req.params.sessionId);
      if (!session) {
        throw new CaneError(
          'SESSION_EXPIRED',
          'Session samapt ho gaya. Naya captcha lein.',
          410,
        );
      }
      const captchaImageDataUri = await store.withLock(session, () =>
        adapter.refreshCaptcha(session.upstream),
      );
      res.json({
        sessionId: session.id,
        captchaImageDataUri,
        expiresInSeconds: store.expiresInSeconds(session),
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/cane/session/:sessionId/verify-captcha', async (req, res) => {
    try {
      const captcha = requireString(req.body, 'captcha');
      const session = store.get(req.params.sessionId);
      if (!session) {
        throw new CaneError('SESSION_EXPIRED', 'Session samapt ho gaya. Naya captcha lein.', 410);
      }
      await store.withLock(session, async () => {
        try {
          await adapter.verifyCaptcha(session.upstream, captcha);
        } catch (err) {
          if (err instanceof CaneError && err.code === 'CAPTCHA_INVALID') {
            session.attempts += 1;
            if (session.attempts >= MAX_CAPTCHA_ATTEMPTS) {
              store.delete(session.id);
              throw new CaneError(
                'SESSION_EXPIRED',
                'Bahut baar galat captcha bhara gaya. Naya captcha lein.',
                410,
              );
            }
          }
          throw err;
        }
      });
      res.json({ sessionId: session.id, lookupReady: true, expiresInSeconds: store.expiresInSeconds(session) });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/cane/lookup', async (req, res) => {
    try {
      const sessionId = requireString(req.body, 'sessionId');
      const ugc = requireString(req.body, 'ugc');
      const captcha = typeof req.body?.captcha === 'string' ? req.body.captcha.trim() : undefined;

      if (!/^\d{6,20}$/.test(ugc)) {
        throw new CaneError(
          'VALIDATION_ERROR',
          'UGC sirf ank (digits) me bharein.',
          400,
        );
      }

      const session = store.get(sessionId);
      if (!session) {
        throw new CaneError(
          'SESSION_EXPIRED',
          'Session samapt ho gaya. Naya captcha lein.',
          410,
        );
      }

      const record = await store.withLock(session, async () => {
        try {
          const result = await adapter.lookup(session.upstream, ugc, captcha);
          store.delete(session.id); // one successful lookup per session
          return result;
        } catch (err) {
          if (err instanceof CaneError && err.code === 'CAPTCHA_INVALID') {
            session.attempts += 1;
            if (session.attempts >= MAX_CAPTCHA_ATTEMPTS) {
              store.delete(session.id);
              throw new CaneError(
                'SESSION_EXPIRED',
                'Bahut baar galat captcha bhara gaya. Naya captcha lein.',
                410,
              );
            }
          }
          if (err instanceof CaneError && err.code === 'RECORD_NOT_FOUND') {
            store.delete(session.id); // captcha was consumed
          }
          throw err;
        }
      });

      res.json({ record });
    } catch (err) {
      sendError(res, err);
    }
  });

  // Test-only hook: lets the smoke test read the mock captcha code so it can
  // simulate a human typing it. Registered ONLY under NODE_ENV=test, and only
  // for the mock adapter. In normal mode this route does not exist (404).
  if (process.env.NODE_ENV === 'test' && adapter instanceof MockUpstreamAdapter) {
    app.get('/__test__/sessions/:sessionId/captcha-code', (req, res) => {
      const session = store.get(req.params.sessionId);
      if (!session) {
        res.status(404).json({ error: { code: 'SESSION_EXPIRED' } });
        return;
      }
      res.json({ captchaCode: adapter.peekCaptchaCodeForTest(session.upstream) });
    });
  }

  app.use((_req, res) => {
    res.status(404).json({
      error: { code: 'VALIDATION_ERROR', message: 'Route not found.' },
    });
  });

  // JSON body parse errors etc.
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof SyntaxError) {
      res.status(400).json({
        error: { code: 'VALIDATION_ERROR', message: 'Invalid JSON body.' },
      });
      return;
    }
    sendError(res, err);
  });

  return app;
}
