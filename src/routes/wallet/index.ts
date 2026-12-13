import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { downloadAppleWalletPass } from '../../services/apple-wallet.service';

const submit = `const token = window.location.hash.slice(1);
window.history.replaceState(null, '', window.location.pathname);
if (/^[A-Za-z0-9_.-]{1,2048}$/.test(token) && token) {
  document.querySelector('[name="token"]').value = token;
  document.querySelector('form').submit();
} else {
  document.querySelector('p').textContent = 'Open your ticket in Tick3t to add it to Apple Wallet.';
}`;
const scriptHash = createHash('sha256').update(submit).digest('base64');

export default async function walletRoutes(app: FastifyInstance) {
  app.addHook('onRequest', async (_request, reply) => {
    reply.header('Cache-Control', 'private, no-store').header('Referrer-Policy', 'no-referrer');
  });

  app.get('/apple', async (_request, reply) => reply
    .header('Content-Security-Policy', `default-src 'none'; script-src 'sha256-${scriptHash}'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`)
    .type('text/html; charset=utf-8')
    .send(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Tick3t Apple Wallet</title><p>Preparing your Apple Wallet pass…</p><form action="/wallet/apple/pass" method="post"><input type="hidden" name="token"></form><script>${submit}</script></html>`));

  app.post('/apple/pass', { config: { rateLimit: { max: 8, timeWindow: '1 minute' } } }, async (request, reply) => {
    const { token } = z.object({ token: z.string().min(1).max(2048) }).strict().parse(request.body);
    const pass = await downloadAppleWalletPass(token);
    return reply.type('application/vnd.apple.pkpass')
      .header('Content-Disposition', 'attachment; filename="tick3t.pkpass"').send(pass);
  });
}
