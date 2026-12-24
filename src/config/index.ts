import dotenv from 'dotenv';
dotenv.config();

const required = (key: string): string => {
  const val = process.env[key];
  if (!val) throw new Error(`Missing required environment variable: ${key}`);
  return val;
};

const optional = (key: string, fallback: string): string =>
  process.env[key] ?? fallback;

export const config = {
  env: optional('NODE_ENV', 'development'),
  port: parseInt(optional('PORT', '3000'), 10),
  host: optional('HOST', '0.0.0.0'),

  isDev: optional('NODE_ENV', 'development') === 'development',

  frontendUrl: optional('FRONTEND_URL', 'http://localhost:5173'),
  vouchUrl: optional('VOUCH_URL', 'http://localhost:5174'),
  commandCenterUrl: optional('COMMAND_CENTER_URL', ''),
  apiBaseUrl: optional('API_BASE_URL', 'http://localhost:3000'),

  db: {
    // DATABASE_URL is runtime-managed by Replit when a database is provisioned.
    // Fallback allows the server to boot and serve non-DB routes without crashing.
    url: optional('DATABASE_URL', 'postgresql://localhost:5432/tick3t'),
  },

  redis: {
    url: optional('REDIS_URL', 'redis://localhost:6379'),
  },

  jwt: {
    // JWT_ACCESS_SECRET / JWT_REFRESH_SECRET must be set as Replit Secrets in production.
    // In development, we derive them from SESSION_SECRET (a mandatory Replit Secret) using
    // distinct domain labels so access and refresh keys are always independent.
    // Never commit these values to source control.
    accessSecret: (() => {
      const explicit = process.env.JWT_ACCESS_SECRET;
      if (explicit) return explicit;
      const base = process.env.SESSION_SECRET;
      if (base) return `tick3t.access.v1.${base}`;
      throw new Error('Set JWT_ACCESS_SECRET (or SESSION_SECRET) as a Replit Secret');
    })(),
    refreshSecret: (() => {
      const explicit = process.env.JWT_REFRESH_SECRET;
      if (explicit) return explicit;
      const base = process.env.SESSION_SECRET;
      if (base) return `tick3t.refresh.v1.${base}`;
      throw new Error('Set JWT_REFRESH_SECRET (or SESSION_SECRET) as a Replit Secret');
    })(),
    accessExpires: optional('JWT_ACCESS_EXPIRES', '15m'),
    refreshExpires: optional('JWT_REFRESH_EXPIRES', '30d'),
  },

  google: {
    clientId: optional('GOOGLE_CLIENT_ID', ''),
    clientSecret: optional('GOOGLE_CLIENT_SECRET', ''),
    redirectUri: optional('GOOGLE_REDIRECT_URI', 'http://localhost:3000/auth/google/callback'),
  },

  telegram: {
    botToken: optional('TELEGRAM_BOT_TOKEN', ''),
    botName: optional('TELEGRAM_BOT_NAME', ''),
  },

  email: {
    resendApiKey: optional('RESEND_API_KEY', ''),
    host: optional('SMTP_HOST', 'smtp.gmail.com'),
    port: parseInt(optional('SMTP_PORT', '587'), 10),
    user: optional('SMTP_USER', ''),
    pass: optional('SMTP_PASS', ''),
    from: optional('EMAIL_FROM', 'Tick3t <noreply@tick3t.co>'),
  },

  paynow: {
    integrationId: optional('PAYNOW_INTEGRATION_ID', ''),
    integrationKey: optional('PAYNOW_INTEGRATION_KEY', ''),
    resultUrl: optional('PAYNOW_RESULT_URL', 'http://localhost:3000/payments/paynow/webhook'),
    returnUrl: optional('PAYNOW_RETURN_URL', 'http://localhost:5173/payment/complete'),
  },

  ton: {
    endpoint: optional('TON_ENDPOINT', 'https://toncenter.com/api/v2/jsonRPC'),
    apiKey: optional('TON_API_KEY', ''),
    minterMnemonic: optional('TON_MINTER_MNEMONIC', ''),
    collectionAddress: optional('TON_COLLECTION_ADDRESS', ''),
    network: optional('TON_NETWORK', 'mainnet') as 'mainnet' | 'testnet',
  },

  cloudinary: {
    cloudName: optional('CLOUDINARY_CLOUD_NAME', ''),
    apiKey: optional('CLOUDINARY_API_KEY', ''),
    apiSecret: optional('CLOUDINARY_API_SECRET', ''),
  },

  platform: {
    feePercent: parseFloat(optional('PLATFORM_FEE_PERCENT', '5')),
    organizerUpgradePriceUsd: parseFloat(optional('ORGANIZER_UPGRADE_PRICE_USD', '29')),
  },
} as const;
