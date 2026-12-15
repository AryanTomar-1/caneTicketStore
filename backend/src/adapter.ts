import type { GrowerRecord } from './types';

/**
 * Boundary between this API and the upstream enquiry site.
 *
 * The farmer always solves the captcha themselves. An adapter may relay the
 * captcha image to the app and submit the farmer-typed answer in the same
 * upstream session. It must never solve, OCR, guess, or outsource the captcha.
 */
export interface UpstreamSession {
  /** Opaque server-side state (mock code today; cookie jar later). Never sent to the app. */
  state: unknown;
  captchaImageDataUri: string;
}

export interface UpstreamAdapter {
  readonly name: 'mock' | 'real';
  createSession(): Promise<UpstreamSession>;
  refreshCaptcha(session: UpstreamSession): Promise<string>;
  /** Submit the farmer's captcha to any upstream step that unlocks lookup. */
  verifyCaptcha(session: UpstreamSession, captchaAnswer: string): Promise<void>;
  lookup(
    session: UpstreamSession,
    ugc: string,
    captchaAnswer?: string,
  ): Promise<GrowerRecord>;
}
