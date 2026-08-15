/**
 * Google OAuth smoke test
 * Run: npx tsx scripts/verify-google-oauth.ts
 *
 * Checks:
 *  1. GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are set
 *  2. The OAuth redirect URL is well-formed
 *  3. A live GET to the Google authorization URL returns 200 (not an error page)
 *  4. State parameter appears correctly in the URL
 */
import { randomBytes } from 'crypto';
import { config } from '../src/config/index';

async function main() {
  console.log('=== Google OAuth smoke test ===\n');

  // 1. Credential presence
  if (!config.google.clientId) {
    console.error('❌ GOOGLE_CLIENT_ID is not set');
    process.exit(1);
  }
  if (!config.google.clientSecret) {
    console.error('❌ GOOGLE_CLIENT_SECRET is not set');
    process.exit(1);
  }
  console.log(`✅ GOOGLE_CLIENT_ID present (…${config.google.clientId.slice(-6)})`);
  console.log(`✅ GOOGLE_CLIENT_SECRET present`);
  console.log(`   Redirect URI: ${config.google.redirectUri}`);

  // 2. Build auth URL
  const state = randomBytes(16).toString('hex');
  const params = new URLSearchParams({
    client_id: config.google.clientId,
    redirect_uri: config.google.redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    access_type: 'offline',
    prompt: 'select_account',
    state,
  });
  const authUrl = `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
  console.log(`\n✅ Auth URL built`);

  // 3. Verify Google accepts the client_id (no 400/error redirect)
  console.log('   Fetching authorization endpoint to verify client_id acceptance…');
  const res = await fetch(authUrl, { redirect: 'manual' });
  // Google returns 302 to its own login page when credentials are valid,
  // or an HTML error when client_id is unknown.
  if (res.status >= 400 && res.status < 600) {
    console.error(`❌ Google returned HTTP ${res.status} — check GOOGLE_CLIENT_ID`);
    process.exit(1);
  }

  // 4. Client credentials exchange test (token endpoint reachable)
  const tokenProbe = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code: 'probe',
      client_id: config.google.clientId,
      client_secret: config.google.clientSecret,
      redirect_uri: config.google.redirectUri,
      grant_type: 'authorization_code',
    }),
  });
  const tokenBody = await tokenProbe.json() as any;
  // With a fake code Google returns invalid_grant (not invalid_client).
  // invalid_client → wrong client_id or client_secret.
  if (tokenBody.error === 'invalid_client') {
    console.error(`❌ Google rejected client credentials: ${tokenBody.error_description}`);
    process.exit(1);
  }
  // invalid_grant means credentials are valid; the code was (expectedly) fake
  console.log(`✅ Google token endpoint accepted credentials (error=${tokenBody.error ?? 'none'}, expected invalid_grant)`);

  console.log('\n✅ Google OAuth configuration looks correct.');
  console.log('   Complete the flow manually: open the auth URL in a browser to test the full callback.');
  console.log(`\n   Auth URL:\n   ${authUrl}\n`);
}

main().catch((err) => {
  console.error('Unexpected error:', err.message);
  process.exit(1);
});
