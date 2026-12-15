import { randomUUID } from 'node:crypto';
import type { UpstreamSession } from './adapter';

export const SESSION_TTL_MS = 5 * 60 * 1000;
export const MAX_CAPTCHA_ATTEMPTS = 5;

export interface StoredSession {
  id: string;
  upstream: UpstreamSession;
  createdAt: number;
  expiresAt: number;
  attempts: number;
  /** Promise chain used as a per-session mutex. */
  lock: Promise<unknown>;
}

/**
 * In-memory session store for the prototype.
 * Production would use Redis so multiple instances share sessions — and they
 * must also share one egress IP, or upstream sessions may break.
 */
export class SessionStore {
  private readonly sessions = new Map<string, StoredSession>();
  private readonly sweeper: NodeJS.Timeout;

  constructor() {
    this.sweeper = setInterval(() => this.sweep(), 60_000);
    this.sweeper.unref();
  }

  create(upstream: UpstreamSession): StoredSession {
    const now = Date.now();
    const session: StoredSession = {
      id: randomUUID(),
      upstream,
      createdAt: now,
      expiresAt: now + SESSION_TTL_MS,
      attempts: 0,
      lock: Promise.resolve(),
    };
    this.sessions.set(session.id, session);
    return session;
  }

  get(id: string): StoredSession | undefined {
    const session = this.sessions.get(id);
    if (!session) return undefined;
    if (Date.now() > session.expiresAt) {
      this.sessions.delete(id);
      return undefined;
    }
    return session;
  }

  delete(id: string): void {
    this.sessions.delete(id);
  }

  expiresInSeconds(session: StoredSession): number {
    return Math.max(0, Math.ceil((session.expiresAt - Date.now()) / 1000));
  }

  /** Run fn exclusively for this session, in arrival order. */
  async withLock<T>(session: StoredSession, fn: () => Promise<T>): Promise<T> {
    const run = session.lock.then(fn, fn);
    // Keep the chain alive without leaking rejections into the next waiter.
    session.lock = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private sweep(): void {
    const now = Date.now();
    for (const [id, session] of this.sessions) {
      if (now > session.expiresAt) this.sessions.delete(id);
    }
  }
}
