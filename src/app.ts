import Fastify from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import multipart from '@fastify/multipart';
import websocket from '@fastify/websocket';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import { config } from './config';
import { createDiscovery } from './services/external-discovery';

// Routes
import authRoutes from './routes/auth';
import userRoutes from './routes/users';
import supportRoutes from './routes/support';
import organizerRoutes from './routes/organizers';
import eventRoutes from './routes/events';
import ticketRoutes from './routes/tickets';
import marketplaceRoutes from './routes/marketplace';
import paymentRoutes from './routes/payments';
import tonRoutes from './routes/ton';
import vouchRoutes from './routes/vouch';
import offlineRoutes from './routes/vouch/offline';
import developerRoutes from './routes/developer';
import adminRoutes from './routes/admin';
import accountRoutes from './routes/account';
import giftRoutes from './routes/gifts';
import merchantRoutes from './routes/merchants';
import vouchWsRoutes from './routes/vouch/websocket';
import walletRoutes from './routes/wallet';

export async function buildApp() {
  // Use pino-pretty for readable dev logs; fall back to plain JSON if not available.
  const hasPinoPretty = config.isDev && (() => {
    try { require.resolve('pino-pretty'); return true; } catch { return false; }
  })();

  const app = Fastify({
    logger: hasPinoPretty
      ? { level: 'debug', transport: { target: 'pino-pretty', options: { colorize: true } } }
      : { level: config.isDev ? 'debug' : 'info' },
  });

  // ─── Plugins ────────────────────────────────────────────────────────────────

  await app.register(cors, {
    // In development allow all origins (Expo Go / Metro / Vite dev servers use dynamic ports).
    // In production restrict to known client origins.
    origin: config.isDev
      ? true
      : [config.frontendUrl, config.vouchUrl, config.commandCenterUrl].filter(origin => {
          try { return new URL(origin).protocol === 'https:'; }
          catch { return false; }
        }),
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-API-Key'],
  });

  await app.register(helmet, {
    contentSecurityPolicy: false, // handled by frontend
  });

  await app.register(rateLimit, {
    max: 200,
    timeWindow: '1 minute',
    skipOnError: true,
  });

  await app.register(multipart, {
    limits: { fileSize: 10 * 1024 * 1024 }, // 10MB
  });

  // Native form-body parser for PayNow webhook callbacks (application/x-www-form-urlencoded)
  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (_req, body, done) => {
    try {
      const parsed = Object.fromEntries(new URLSearchParams(body as string));
      done(null, parsed);
    } catch (err) {
      done(err as Error, undefined);
    }
  });

  await app.register(websocket);

  // ─── Swagger / OpenAPI ───────────────────────────────────────────────────────

  await app.register(swagger, {
    openapi: {
      info: {
        title: 'Tick3t Backend API',
        description: 'Backend for Tick3t marketplace and Vouch ticket validator',
        version: '1.0.0',
      },
      servers: [{ url: config.apiBaseUrl }],
      components: {
        securitySchemes: {
          bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
          apiKey: { type: 'apiKey', in: 'header', name: 'X-API-Key' },
        },
      },
      security: [{ bearerAuth: [] }],
    },
  });

  await app.register(swaggerUi, {
    routePrefix: '/docs',
    uiConfig: { docExpansion: 'list', deepLinking: false },
  });

  // ─── Global Error Handler ────────────────────────────────────────────────────

  app.setErrorHandler(async (error, request, reply) => {
    const statusCode = (error as any).statusCode ?? error.statusCode ?? 500;

    if (error.name === 'ZodError') {
      return reply.status(400).send({
        error: 'Validation error',
        details: (error as any).issues,
      });
    }

    app.log.error({ err: error, url: request.url, method: request.method }, 'Request error');

    return reply.status(statusCode).send({
      error: statusCode < 500 ? error.message : 'Internal server error',
    });
  });

  // ─── Health Check ────────────────────────────────────────────────────────────

  app.get('/health', async () => ({
    status: 'ok',
    timestamp: new Date().toISOString(),
    version: '1.0.0',
  }));

  app.get('/', async () => ({
    name: 'Tick3t Backend API',
    version: '1.0.0',
    docs: '/docs',
  }));

  const discovery = createDiscovery();
  app.get('/discovery/places', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
    return { places: discovery.places };
  });
  app.get<{ Querystring: { place?: string } }>('/discovery/external-events', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    const place = discovery.places.find(p => p.id === request.query.place);
    if (!place) return reply.code(404).send({ error: 'Discovery location unavailable' });
    return discovery.get(place);
  });

  // ─── Routes ──────────────────────────────────────────────────────────────────

  await app.register(authRoutes, { prefix: '/auth' });
  await app.register(userRoutes, { prefix: '/users' });
  await app.register(organizerRoutes, { prefix: '/organizers' });
  await app.register(eventRoutes, { prefix: '/events' });
  await app.register(ticketRoutes, { prefix: '/tickets' });
  await app.register(walletRoutes, { prefix: '/wallet' });
  await app.register(marketplaceRoutes, { prefix: '/marketplace' });
  await app.register(paymentRoutes, { prefix: '/payments' });
  await app.register(tonRoutes, { prefix: '/ton' });
  await app.register(vouchRoutes, { prefix: '/vouch' });
  // Explicit opt-in; absent or false keeps all offline endpoints unmounted.
  if (process.env.VOUCH_OFFLINE_ENABLED === 'true') {
    await app.register(offlineRoutes, { prefix: '/vouch/offline' });
  }
  await app.register(developerRoutes, { prefix: '/developer' });
  await app.register(adminRoutes, { prefix: '/admin' });
  await app.register(supportRoutes, { prefix: '/support' });
  await app.register(accountRoutes, { prefix: '/account' });
  await app.register(giftRoutes, { prefix: '/gifts' });
  await app.register(merchantRoutes, { prefix: '/merchants' });
  await app.register(vouchWsRoutes, { prefix: '/ws' });

  return app;
}
