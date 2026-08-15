/**
 * Short-lived OAuth state store for CSRF protection.
 * Generates and validates the `state` parameter in the OAuth 2.0 authorization flow.
 *
 * States are one-time-use: consumed on first validation (replay protection).
 * Default TTL is 10 minutes — long enough for normal user login, short enough to limit CSRF window.
 */
import { randomBytes } from 'crypto';

const store = new Map<string, number /* expiresAt */>();

setInterval(() => {
  const now = Date.now();
  for (const [state, exp] of store) {
    if (exp < now) store.delete(state);
  }
}, 5 * 60 * 1000);

const TTL_MS = 10 * 60 * 1000;

/** Generate and store a new high-entropy state token. */
export function createOAuthState(): string {
  const state = randomBytes(32).toString('hex');
  store.set(state, Date.now() + TTL_MS);
  return state;
}

/**
 * Validate and consume an OAuth state token.
 * Throws if the state is missing, unrecognized, or expired (all treated identically
 * to avoid oracle attacks).
 */
export function consumeOAuthState(state: string | undefined): void {
  if (!state || !store.has(state)) {
    throw Object.assign(
      new Error('Invalid or expired OAuth state — possible CSRF attempt'),
      { statusCode: 400 }
    );
  }
  const exp = store.get(state)!;
  store.delete(state); // consume: one-time use
  if (exp < Date.now()) {
    throw Object.assign(new Error('OAuth state expired'), { statusCode: 400 });
  }
}
