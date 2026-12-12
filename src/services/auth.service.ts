import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { createHash, randomBytes } from 'crypto';
import { OAuth2Client } from 'google-auth-library';
import { createHmac } from 'crypto';
import prisma from '../lib/prisma';
import { config } from '../config';
import { dispatchEmail } from '../lib/queue';
import { verifyEmailTemplate, resetPasswordTemplate } from '../lib/email';
import type { JwtPayload } from '../middleware/authenticate';

const googleClient = new OAuth2Client(config.google.clientId);

// ─── Token helpers ────────────────────────────────────────────────────────────

export function signAccessToken(payload: Omit<JwtPayload, 'type'>): string {
  return jwt.sign({ ...payload, type: 'access' }, config.jwt.accessSecret, {
    expiresIn: config.jwt.accessExpires as any,
  });
}

export function signRefreshToken(payload: Omit<JwtPayload, 'type'>): string {
  return jwt.sign({ ...payload, type: 'refresh' }, config.jwt.refreshSecret, {
    jwtid: randomBytes(32).toString('hex'),
    expiresIn: config.jwt.refreshExpires as any,
  });
}

export function verifyRefreshToken(token: string): JwtPayload {
  return jwt.verify(token, config.jwt.refreshSecret) as JwtPayload;
}

async function storeRefreshToken(userId: string, token: string): Promise<void> {
  const hash = createHash('sha256').update(token).digest('hex');
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  await prisma.refreshToken.create({ data: { userId, tokenHash: hash, expiresAt } });
}

// ─── Register ────────────────────────────────────────────────────────────────

export async function registerUser(input: {
  email: string;
  password: string;
  displayName: string;
  role: 'user' | 'organizer';
  businessName?: string;
}) {
  const existing = await prisma.user.findUnique({ where: { email: input.email } });
  if (existing) throw Object.assign(new Error('Email already in use'), { statusCode: 409 });

  const passwordHash = await bcrypt.hash(input.password, 12);
  const user = await prisma.user.create({
    data: {
      email: input.email,
      passwordHash,
      profile: { create: { displayName: input.displayName } },
      role: { create: { role: input.role } },
      ...(input.role === 'organizer' && {
        organizerProfile: {
          create: {
            businessName: input.businessName,
            contactEmail: input.email,
          },
        },
      }),
    },
    include: { role: true, profile: true },
  });

  const tokenBase = { sub: user.id, email: user.email, role: user.role?.role ?? 'user' };
  const accessToken = signAccessToken(tokenBase);
  const refreshToken = signRefreshToken(tokenBase);
  await storeRefreshToken(user.id, refreshToken);

  sendVerificationEmail(user.id, user.email, input.displayName).catch((error) => {
    console.error('[Auth] Could not queue registration verification email', error);
  });

  return { user: sanitizeUser(user), accessToken, refreshToken };
}

function emailVerificationKey() {
  return createHmac('sha256', config.jwt.accessSecret).update('tick3t.email-verification.v1').digest();
}

function sendVerificationEmail(userId: string, email: string, displayName: string) {
  const token = jwt.sign({ email }, emailVerificationKey(), {
    algorithm: 'HS256',
    expiresIn: '24h',
    subject: userId,
  });
  const link = new URL('/verify-email', config.frontendUrl);
  link.hash = new URLSearchParams({ token }).toString();
  return dispatchEmail({ to: email, ...verifyEmailTemplate(displayName, link.toString()) });
}

export async function requestEmailVerification(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { email: true, emailVerifiedAt: true, profile: { select: { displayName: true } } },
  });
  if (!user || user.emailVerifiedAt) return;
  const queued = await sendVerificationEmail(userId, user.email, user.profile?.displayName ?? 'there');
  if (!queued) throw Object.assign(new Error('Email delivery is unavailable'), { statusCode: 503 });
}

export async function verifyEmail(token: string) {
  const invalid = () => Object.assign(new Error('Invalid or expired verification link'), { statusCode: 400 });
  let payload: string | jwt.JwtPayload;
  try {
    payload = jwt.verify(token, emailVerificationKey(), { algorithms: ['HS256'] });
  } catch {
    throw invalid();
  }
  if (typeof payload === 'string' || !payload.sub || typeof payload.email !== 'string') throw invalid();

  const account = { id: payload.sub, email: payload.email };
  const result = await prisma.user.updateMany({
    where: { ...account, emailVerifiedAt: null },
    data: { emailVerifiedAt: new Date() },
  });
  if (result.count === 0 && !(await prisma.user.findFirst({ where: account, select: { id: true } }))) {
    throw invalid();
  }
}

// ─── Login ───────────────────────────────────────────────────────────────────

export async function loginUser(email: string, password: string) {
  const user = await prisma.user.findUnique({
    where: { email },
    include: { role: true, profile: true },
  });
  if (!user || !user.passwordHash) {
    throw Object.assign(new Error('Invalid credentials'), { statusCode: 401 });
  }

  const valid = await bcrypt.compare(password, user.passwordHash);
  if (!valid) throw Object.assign(new Error('Invalid credentials'), { statusCode: 401 });

  const tokenBase = { sub: user.id, email: user.email, role: user.role?.role ?? 'user' };
  const accessToken = signAccessToken(tokenBase);
  const refreshToken = signRefreshToken(tokenBase);
  await storeRefreshToken(user.id, refreshToken);

  return { user: sanitizeUser(user), accessToken, refreshToken };
}

// ─── Google OAuth ────────────────────────────────────────────────────────────

export function getGoogleAuthUrl(state: string): string {
  const params = new URLSearchParams({
    client_id: config.google.clientId,
    redirect_uri: config.google.redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    access_type: 'offline',
    prompt: 'select_account',
    state, // CSRF protection — validated before exchanging the code
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
}

export async function handleGoogleCallback(code: string) {
  // Exchange code for tokens
  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: config.google.clientId,
      client_secret: config.google.clientSecret,
      redirect_uri: config.google.redirectUri,
      grant_type: 'authorization_code',
    }),
  });
  const tokens = await tokenRes.json() as any;

  // Verify ID token
  const ticket = await googleClient.verifyIdToken({
    idToken: tokens.id_token,
    audience: config.google.clientId,
  });
  const payload = ticket.getPayload();
  if (!payload?.email || !payload.email_verified) throw new Error('Google auth failed');

  const { sub: googleId, email, name } = payload;

  let user = await prisma.user.findFirst({
    where: { OR: [{ googleId }, { email }] },
    include: { role: true, profile: true },
  });

  if (!user) {
    user = await prisma.user.create({
      data: {
        email,
        googleId,
        emailVerifiedAt: new Date(),
        profile: { create: { displayName: name ?? email.split('@')[0] } },
        role: { create: { role: 'user' } },
      },
      include: { role: true, profile: true },
    });
  } else if (!user.googleId) {
    user = await prisma.user.update({
      where: { id: user.id },
      data: { googleId },
      include: { role: true, profile: true },
    });
  }

  const tokenBase = { sub: user.id, email: user.email, role: user.role?.role ?? 'user' };
  const accessToken = signAccessToken(tokenBase);
  const refreshToken = signRefreshToken(tokenBase);
  await storeRefreshToken(user.id, refreshToken);

  return { user: sanitizeUser(user), accessToken, refreshToken };
}

// ─── Telegram OAuth ───────────────────────────────────────────────────────────

export async function handleTelegramLogin(data: Record<string, string>) {
  if (!config.telegram.botToken) throw Object.assign(new Error('Telegram login unavailable'), { statusCode: 503 });
  // Verify Telegram hash
  const { hash, ...fields } = data;
  const checkString = Object.keys(fields)
    .sort()
    .map((k) => `${k}=${fields[k]}`)
    .join('\n');

  const secretKey = createHash('sha256').update(config.telegram.botToken).digest();
  const expectedHash = createHmac('sha256', secretKey).update(checkString).digest('hex');

  if (hash !== expectedHash) throw Object.assign(new Error('Invalid Telegram auth'), { statusCode: 401 });

  const authDate = parseInt(fields.auth_date, 10);
  if (!Number.isFinite(authDate) || authDate > Date.now() / 1000 + 60 || Date.now() / 1000 - authDate > 86400) {
    throw Object.assign(new Error('Telegram auth expired'), { statusCode: 401 });
  }

  const telegramId = fields.id;
  let user = await prisma.user.findFirst({
    where: { telegramId },
    include: { role: true, profile: true },
  });

  if (!user) {
    const name = [fields.first_name, fields.last_name].filter(Boolean).join(' ');
    user = await prisma.user.create({
      data: {
        email: `tg_${telegramId}@telegram.tick3t`,
        telegramId,
        emailVerifiedAt: new Date(),
        profile: { create: { displayName: name || fields.username || 'Telegram User' } },
        role: { create: { role: 'user' } },
      },
      include: { role: true, profile: true },
    });
  }

  const tokenBase = { sub: user.id, email: user.email, role: user.role?.role ?? 'user' };
  const accessToken = signAccessToken(tokenBase);
  const refreshToken = signRefreshToken(tokenBase);
  await storeRefreshToken(user.id, refreshToken);

  return { user: sanitizeUser(user), accessToken, refreshToken };
}

// ─── Refresh token ────────────────────────────────────────────────────────────

export async function refreshAccessToken(token: string) {
  let payload: JwtPayload;
  try {
    payload = verifyRefreshToken(token);
  } catch {
    throw Object.assign(new Error('Invalid refresh token'), { statusCode: 401 });
  }

  const hash = createHash('sha256').update(token).digest('hex');
  const stored = await prisma.refreshToken.findUnique({ where: { tokenHash: hash } });
  if (!stored || stored.revokedAt || stored.expiresAt < new Date()) {
    throw Object.assign(new Error('Refresh token expired or revoked'), { statusCode: 401 });
  }

  // Rotate: revoke old, issue new
  const claimed = await prisma.refreshToken.updateMany({ where: { id: stored.id, revokedAt: null, expiresAt: { gt: new Date() } }, data: { revokedAt: new Date() } });
  if (claimed.count !== 1) throw Object.assign(new Error('Refresh token expired or revoked'), { statusCode: 401 });

  const user = await prisma.user.findUnique({
    where: { id: payload.sub },
    include: { role: true },
  });
  if (!user) throw Object.assign(new Error('User not found'), { statusCode: 401 });

  const tokenBase = { sub: user.id, email: user.email, role: user.role?.role ?? 'user' };
  const newAccess = signAccessToken(tokenBase);
  const newRefresh = signRefreshToken(tokenBase);
  await storeRefreshToken(user.id, newRefresh);

  return { accessToken: newAccess, refreshToken: newRefresh };
}

// ─── Logout ───────────────────────────────────────────────────────────────────

export async function logoutUser(refreshToken: string) {
  const hash = createHash('sha256').update(refreshToken).digest('hex');
  await prisma.refreshToken.updateMany({
    where: { tokenHash: hash },
    data: { revokedAt: new Date() },
  });
}

// ─── Password Reset ───────────────────────────────────────────────────────────

export async function requestPasswordReset(email: string) {
  const user = await prisma.user.findUnique({
    where: { email },
    include: { profile: true },
  });
  if (!user) return; // silent — don't reveal existence

  const token = randomBytes(32).toString('hex');
  const hash = createHash('sha256').update(token).digest('hex');
  await prisma.passwordResetToken.create({
    data: {
      userId: user.id,
      tokenHash: hash,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    },
  });

  const link = `${config.frontendUrl}/reset-password?token=${token}`;
  const tpl = resetPasswordTemplate(user.profile?.displayName ?? 'there', link);
  dispatchEmail({ to: email, ...tpl }).catch(() => {});
}

export async function resetPassword(token: string, newPassword: string) {
  const hash = createHash('sha256').update(token).digest('hex');
  const record = await prisma.passwordResetToken.findUnique({ where: { tokenHash: hash } });
  if (!record || record.usedAt || record.expiresAt < new Date()) {
    throw Object.assign(new Error('Invalid or expired reset token'), { statusCode: 400 });
  }

  const passwordHash = await bcrypt.hash(newPassword, 12);
  await prisma.$transaction([
    prisma.user.update({ where: { id: record.userId }, data: { passwordHash } }),
    prisma.passwordResetToken.update({ where: { id: record.id }, data: { usedAt: new Date() } }),
    prisma.refreshToken.updateMany({ where: { userId: record.userId }, data: { revokedAt: new Date() } }),
  ]);
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function sanitizeUser(user: any) {
  const { passwordHash, ...safe } = user;
  return safe;
}
