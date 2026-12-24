import nodemailer from 'nodemailer';
import { config } from '../config';

const transporter = nodemailer.createTransport({
  host: config.email.host,
  port: config.email.port,
  secure: config.email.port === 465,
  ...(config.email.user || config.email.pass
    ? { auth: { user: config.email.user, pass: config.email.pass } }
    : {}),
});

export async function sendEmail(opts: {
  to: string;
  subject: string;
  html: string;
  text?: string;
}) {
  if (config.email.resendApiKey) {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.email.resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ from: config.email.from, ...opts }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`Resend email delivery failed with HTTP ${response.status}`);
    return;
  }

  await transporter.sendMail({
    from: config.email.from,
    to: opts.to,
    subject: opts.subject,
    html: opts.html,
    text: opts.text,
  });
}

// ─── Email Templates ──────────────────────────────────────────────────────────

export function verifyEmailTemplate(name: string, link: string) {
  return {
    subject: 'Verify your Tick3t email',
    html: `
      <h2>Welcome to Tick3t, ${escapeHtml(name)}!</h2>
      <p>Click the button below to verify your email address.</p>
      <a href="${link}" style="background:#7c3aed;color:#fff;padding:12px 24px;border-radius:8px;text-decoration:none;display:inline-block;">
        Verify Email
      </a>
      <p>This link expires in 24 hours.</p>
    `,
  };
}

function escapeHtml(value: string) {
  const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return value.replace(/[&<>"']/g, character => entities[character]);
}

export function resetPasswordTemplate(name: string, link: string) {
  return {
    subject: 'Reset your Tick3t password',
    html: `
      <h2>Hi ${name},</h2>
      <p>We received a request to reset your password.</p>
      <a href="${link}" style="background:#7c3aed;color:#fff;padding:12px 24px;border-radius:8px;text-decoration:none;display:inline-block;">
        Reset Password
      </a>
      <p>This link expires in 1 hour. If you didn't request this, ignore this email.</p>
    `,
  };
}

export function ticketPurchasedTemplate(opts: {
  name: string;
  eventTitle: string;
  ticketCount: number;
  qrCodeDataUrl?: string;
}) {
  return {
    subject: `Your tickets for ${opts.eventTitle} are confirmed!`,
    html: `
      <h2>You're going to ${opts.eventTitle}!</h2>
      <p>Hi ${opts.name}, your purchase of ${opts.ticketCount} ticket(s) is confirmed.</p>
      <p>Your QR code(s) are available in your Tick3t vault.</p>
      ${opts.qrCodeDataUrl ? `<img src="${opts.qrCodeDataUrl}" alt="QR Code" width="200"/>` : ''}
      <p>Open the Tick3t app and go to <strong>My Vault</strong> to view your tickets.</p>
    `,
  };
}

export function offerReceivedTemplate(sellerName: string, offerAmount: string, eventTitle: string) {
  return {
    subject: `New offer on your ${eventTitle} ticket`,
    html: `
      <h2>You received an offer!</h2>
      <p>Hi ${sellerName}, someone offered <strong>${offerAmount} USD</strong> for your ${eventTitle} ticket.</p>
      <p>Log in to Tick3t to accept or reject the offer.</p>
    `,
  };
}

export function vouchInviteTemplate(staffName: string, eventName: string, eventCode: string) {
  return {
    subject: `You've been added to the validation team for ${eventName}`,
    html: `
      <h2>You're on the team for ${eventName}!</h2>
      <p>Hi ${staffName}, you've been added as a ticket validator.</p>
      <p>Open the Vouch app and enter event code: <strong style="font-size:24px;letter-spacing:4px;">${eventCode}</strong></p>
      <p>Download Vouch from the App Store or Play Store.</p>
    `,
  };
}


export function giftReceivedTemplate(opts: { currency: string; amountMinor: number; message?: string | null }) {
  const escape = (value: string) => value.replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch] ?? ch));
  const amount = opts.currency + ' ' + (opts.amountMinor / 100).toFixed(2);
  const url = new URL('/marketplace/gift-cards-vouchers', config.frontendUrl).toString();
  return {
    subject: 'Someone sent you a Tick3t gift card!',
    html: '<h2>Give an experience. Receive a memory.</h2><p>You received a Tick3t gift card worth <strong>' + escape(amount) + '</strong>.</p>' +
      (opts.message ? '<p>' + escape(opts.message) + '</p>' : '') +
      '<p>Sign in or create an account with this email address, verify your email, then open My gift cards to claim your gift.</p><p><a href="' + escape(url) + '">Open Tick3t gifting</a></p>',
    text: 'You received a Tick3t gift card worth ' + amount + '.\n' + (opts.message ?? '') + '\nVerify your account email and open My gift cards: ' + url,
  };
}
