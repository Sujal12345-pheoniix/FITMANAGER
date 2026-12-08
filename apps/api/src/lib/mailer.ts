/**
 * Transactional email. Without SMTP_URL nothing is sent and the caller is told so; this module
 * never reports a delivery that did not happen.
 */
import nodemailer, { type Transporter } from 'nodemailer';
import { config, isTest } from '../core/config';
import { logger } from '../core/logger';

let transporter: Transporter | null | undefined;

function getTransport(): Transporter | null {
  if (transporter !== undefined) return transporter;
  transporter = config.SMTP_URL && !isTest ? nodemailer.createTransport(config.SMTP_URL) : null;
  return transporter;
}

export interface MailResult {
  sent: boolean;
  reason?: 'NOT_CONFIGURED' | 'SEND_FAILED';
}

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export async function sendMail(mail: Mail): Promise<MailResult> {
  const t = getTransport();
  if (!t) return { sent: false, reason: 'NOT_CONFIGURED' };
  try {
    await t.sendMail({ from: config.EMAIL_FROM, ...mail });
    return { sent: true };
  } catch (err) {
    logger.error({ err, subject: mail.subject }, 'email send failed');
    return { sent: false, reason: 'SEND_FAILED' };
  }
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** The gym-facing wrapper for template messages: no FitManager branding, the gym's own words. */
export function messageLayout(title: string, bodyHtml: string): string {
  return `<!doctype html><html><body style="margin:0;background:#f4f5f7;font-family:Segoe UI,Arial,sans-serif;color:#1f2328">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="520" cellpadding="0" cellspacing="0" style="background:#fff;border-radius:12px;padding:32px">
<tr><td style="font-size:18px;font-weight:600">${escapeHtml(title)}</td></tr>
<tr><td style="padding-top:12px;font-size:15px;line-height:1.6">${bodyHtml}</td></tr>
</table></td></tr></table></body></html>`;
}

function layout(title: string, bodyHtml: string): string {
  return `<!doctype html><html><body style="margin:0;background:#f4f5f7;font-family:Segoe UI,Arial,sans-serif;color:#1f2328">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="520" cellpadding="0" cellspacing="0" style="background:#fff;border-radius:12px;padding:32px">
<tr><td style="font-size:14px;font-weight:600;color:#059669;letter-spacing:.04em">FITMANAGER</td></tr>
<tr><td style="padding-top:16px;font-size:20px;font-weight:600">${escapeHtml(title)}</td></tr>
<tr><td style="padding-top:12px;font-size:15px;line-height:1.6">${bodyHtml}</td></tr>
</table></td></tr></table></body></html>`;
}

function button(url: string, label: string): string {
  return `<p style="padding:12px 0"><a href="${escapeHtml(url)}" style="background:#059669;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:600;display:inline-block">${escapeHtml(label)}</a></p>
<p style="font-size:13px;color:#57606a">Or paste this link into your browser:<br>${escapeHtml(url)}</p>`;
}

export function inviteMail(p: { to: string; name: string; gymName: string; role: string; url: string }): Mail {
  const role = p.role.charAt(0) + p.role.slice(1).toLowerCase();
  return {
    to: p.to,
    subject: `You're invited to ${p.gymName} on FitManager`,
    text: `Hi ${p.name},\n\nYou've been invited to join ${p.gymName} on FitManager as ${role}.\n\nSet your password here (valid for 7 days):\n${p.url}\n`,
    html: layout(
      `Join ${p.gymName}`,
      `<p>Hi ${escapeHtml(p.name)},</p><p>You've been invited to join <b>${escapeHtml(p.gymName)}</b> on FitManager as <b>${escapeHtml(role)}</b>.</p>${button(p.url, 'Accept invitation')}<p style="font-size:13px;color:#57606a">This link is valid for 7 days.</p>`,
    ),
  };
}

export function memberAppInviteMail(p: { to: string; name: string; gymName: string; url: string }): Mail {
  return {
    to: p.to,
    subject: `Your ${p.gymName} member app`,
    text: `Hi ${p.name},\n\n${p.gymName} has set up the FitManager member app for you: your membership and days left, your check-in code, payments and receipts, visits, and requests to the desk.\n\nChoose a password here (valid for 7 days):\n${p.url}\n`,
    html: layout(
      `Your ${p.gymName} member app`,
      `<p>Hi ${escapeHtml(p.name)},</p><p><b>${escapeHtml(p.gymName)}</b> has set up the member app for you: your membership and days left, your check-in code, payments and receipts, visits, and requests to the desk.</p>${button(p.url, 'Set up my account')}<p style="font-size:13px;color:#57606a">This link is valid for 7 days. You can add the app to your phone's home screen after signing in.</p>`,
    ),
  };
}

export function passwordResetMail(p: { to: string; name: string; url: string }): Mail {
  return {
    to: p.to,
    subject: 'Reset your FitManager password',
    text: `Hi ${p.name},\n\nUse this link to reset your password (valid for 1 hour):\n${p.url}\n\nIf you didn't ask for this, you can ignore this email.\n`,
    html: layout(
      'Reset your password',
      `<p>Hi ${escapeHtml(p.name)},</p><p>Use the button below to choose a new password. The link is valid for 1 hour.</p>${button(p.url, 'Reset password')}<p style="font-size:13px;color:#57606a">If you didn't ask for this, you can ignore this email.</p>`,
    ),
  };
}
