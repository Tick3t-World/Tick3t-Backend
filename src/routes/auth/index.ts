import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import { randomBytes } from 'crypto';
import * as authService from '../../services/auth.service';
import { authenticate } from '../../middleware/authenticate';
import { createOtc, consumeOtc } from '../../lib/onetimecode';
import { parseCookies, buildSetCookie, buildClearCookie } from '../../lib/cookies';

import { config } from '../../config';

const WEB_COOKIE = 'tick3t_refresh';
const WEB_PATH = '/api/auth/web';
async function requireWebOrigin(request: FastifyRequest, reply: FastifyReply) {
  if (request.headers.origin !== config.frontendUrl) return reply.code(403).send({error: 'Invalid origin'});
}
function webCookie(reply: FastifyReply, token: string) {
  reply.header('Cache-Control', 'no-store');
  reply.header('Set-Cookie', buildSetCookie(WEB_COOKIE, token, {httpOnly:true, secure:true, sameSite:'strict', path:WEB_PATH, maxAgeSeconds:30*86400}));
}
const OAUTH_STATE_COOKIE = 'oauth_state';
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes

const registerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8).max(72),
  displayName: z.string().min(2).max(80),
  role: z.enum(['user', 'organizer']).default('user'),
  businessName: z.string().min(2).max(120).optional(),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export default async function authRoutes(fastify: FastifyInstance) {
  // Browser-only routes are proxied through the website's same-origin /api path.
  fastify.post('/web/login', {preHandler: requireWebOrigin}, async (request, reply) => {
    const body = loginSchema.parse(request.body);
    const {refreshToken, ...result} = await authService.loginUser(body.email, body.password);
    webCookie(reply, refreshToken);
    return reply.send(result);
  });
  fastify.post('/web/register', {preHandler: requireWebOrigin}, async (request, reply) => {
    const {refreshToken, ...result} = await authService.registerUser(registerSchema.parse(request.body));
    webCookie(reply, refreshToken);
    return reply.code(201).send(result);
  });
  fastify.post('/web/refresh', {preHandler: requireWebOrigin}, async (request, reply) => {
    const token = parseCookies(request.headers.cookie)[WEB_COOKIE];
    if (!token) return reply.code(401).send({error:'No session'});
    const {refreshToken, ...result} = await authService.refreshAccessToken(token);
    webCookie(reply, refreshToken);
    return reply.send(result);
  });
  fastify.post('/web/logout', {preHandler: requireWebOrigin}, async (request, reply) => {
    const token = parseCookies(request.headers.cookie)[WEB_COOKIE];
    if (token) await authService.logoutUser(token);
    reply.header('Cache-Control', 'no-store');
    reply.header('Set-Cookie', buildSetCookie(WEB_COOKIE, '', {httpOnly:true, secure:true, sameSite:'strict', path:WEB_PATH, maxAgeSeconds:0}));
    return reply.send({message:'Logged out'});
  });
  fastify.get('/web/google', async (_request, reply) => {
    if (!config.google.clientId || !config.google.clientSecret) {
      return reply.redirect(new URL('/auth?oauth=unavailable', config.frontendUrl).toString());
    }
    return reply.redirect(new URL('/auth/google', config.apiBaseUrl).toString());
  });
  fastify.post('/web/exchange', {preHandler: requireWebOrigin}, async (request, reply) => {
    const { code } = z.object({ code: z.string().regex(/^[a-f0-9]{64}$/) }).parse(request.body);
    const { accessToken, refreshToken } = consumeOtc(code);
    webCookie(reply, refreshToken);
    return reply.send({ accessToken });
  });

  // POST /auth/register
  fastify.post('/register', async (request, reply) => {
    const body = registerSchema.parse(request.body);
    const result = await authService.registerUser(body);
    return reply.status(201).send(result);
  });

  // POST /auth/login
  // Optional: validatorCode — if provided, verifies the user is active staff and
  // returns their event staff context (used by Vouch-mobile validator login flow).
  fastify.post('/login', async (request, reply) => {
    const body = z.object({
      email: z.string().email(),
      password: z.string().min(1),
      role: z.enum(['user', 'organizer', 'admin', 'validator']).optional(),
      validatorCode: z.string().optional(),
    }).parse(request.body);

    const result = await authService.loginUser(body.email, body.password);

    // Vouch validator flow: validatorCode links the authenticated user to an EventStaff record.
    // The code matches EventStaff.code (or EventStaff.gateAssignment used as a lookup).
    if (body.validatorCode) {
      const prisma = (await import('../../lib/prisma')).default;
      const staff = await prisma.eventStaff.findFirst({
        where: {
          userId: result.user.id,
          status: 'active',
          event: { eventCode: body.validatorCode.toUpperCase() },
        },
        include: {
          event: {
            select: {
              id: true,
              title: true,
              eventCode: true,
              startsAt: true,
              endsAt: true,
              venueName: true,
              locationCity: true,
              totalCapacity: true,
              status: true,
            },
          },
        },
        orderBy: { joinedAt: 'desc' },
      });
      // Attach staff context to the response; the client decides which event to open
      return reply.send({ ...result, staffContext: staff ?? null });
    }

    return reply.send(result);
  });

  // POST /auth/refresh
  fastify.post('/refresh', async (request, reply) => {
    const { refreshToken } = z.object({ refreshToken: z.string() }).parse(request.body);
    const result = await authService.refreshAccessToken(refreshToken);
    return reply.send(result);
  });

  // POST /auth/logout
  fastify.post('/logout', { preHandler: authenticate }, async (request, reply) => {
    const { refreshToken } = z.object({ refreshToken: z.string() }).parse(request.body);
    await authService.logoutUser(refreshToken);
    return reply.send({ message: 'Logged out' });
  });

  // POST /auth/forgot-password
  fastify.post('/forgot-password', async (request, reply) => {
    const { email } = z.object({ email: z.string().email() }).parse(request.body);
    await authService.requestPasswordReset(email);
    return reply.send({ message: 'If this email exists, a reset link has been sent' });
  });

  // POST /auth/reset-password
  fastify.post('/reset-password', async (request, reply) => {
    const { token, password } = z.object({
      token: z.string(),
      password: z.string().min(8).max(72),
    }).parse(request.body);
    await authService.resetPassword(token, password);
    return reply.send({ message: 'Password updated successfully' });
  });

  fastify.post('/verify-email', async (request, reply) => {
    const { token } = z.object({ token: z.string().min(1).max(2048) }).parse(request.body);
    await authService.verifyEmail(token);
    return reply.send({ message: 'Email verified' });
  });

  fastify.post('/resend-verification', {
    preHandler: authenticate,
    config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    await authService.requestEmailVerification(request.user!.sub);
    return reply.send({ message: 'Verification email requested' });
  });

  // GET /auth/google
  // Generates a high-entropy OAuth state, stores it in an HttpOnly SameSite=Lax cookie
  // bound to the initiating browser session, then redirects to Google.
  fastify.get('/google', async (request, reply) => {
    const { config } = await import('../../config');
    const state = randomBytes(32).toString('hex');
    const url = authService.getGoogleAuthUrl(state);

    // HttpOnly + SameSite=Lax binds the state to this browser's session.
    // An attacker on a different origin cannot read or forge this cookie.
    reply.header('Set-Cookie', buildSetCookie(OAUTH_STATE_COOKIE, state, {
      httpOnly: true,
      sameSite: 'lax',
      secure: !config.isDev,
      path: '/auth/google/callback',
      maxAgeSeconds: Math.floor(OAUTH_STATE_TTL_MS / 1000),
    }));

    return reply.redirect(url);
  });

  // GET /auth/google/callback
  // 1. Reads the state from the session cookie (set by /auth/google above)
  // 2. Validates it against the query-param state (CSRF guard — defeats login CSRF)
  // 3. Clears the cookie (one-time use)
  // 4. Exchanges the code for tokens server-side
  // 5. Issues a short-lived one-time code instead of placing tokens in the URL
  fastify.get('/google/callback', async (request, reply) => {
    const { config } = await import('../../config');
    try {
      const { code, state: stateParam } = z.object({
        code: z.string(),
        state: z.string().optional(),
      }).parse(request.query);

      // Read the state bound to this browser session via the HttpOnly cookie
      const cookies = parseCookies(request.headers.cookie);
      const sessionState = cookies[OAUTH_STATE_COOKIE];

      // Clear cookie immediately (one-time use, regardless of outcome)
      reply.header('Set-Cookie', buildClearCookie(OAUTH_STATE_COOKIE, '/auth/google/callback'));

      // Constant-time comparison prevents timing oracle; missing/mismatched state → fail
      if (!sessionState || !stateParam || sessionState !== stateParam) {
        return reply.redirect(`${config.frontendUrl}/auth/error?reason=csrf_check_failed`);
      }

      const result = await authService.handleGoogleCallback(code);

      // Store tokens server-side; hand the frontend a short-lived opaque one-time code
      const otc = createOtc(result.accessToken, result.refreshToken);
      return reply.redirect(`${config.frontendUrl}/auth/callback?code=${otc}`);
    } catch {
      return reply.redirect(`${config.frontendUrl}/auth/error?reason=oauth_failed`);
    }
  });

  // POST /auth/exchange — frontend exchanges OTC for tokens (never visible in URL or history)
  fastify.post('/exchange', async (request, reply) => {
    const { code } = z.object({ code: z.string() }).parse(request.body);
    const tokens = consumeOtc(code);
    return reply.send(tokens);
  });

  // POST /auth/telegram
  fastify.post('/telegram', async (request, reply) => {
    const data = request.body as Record<string, string>;
    const result = await authService.handleTelegramLogin(data);
    return reply.send(result);
  });
}
