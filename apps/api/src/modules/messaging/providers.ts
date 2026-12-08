/**
 * Channel providers (ADR-10). A provider either returns the provider's message ID (the message
 * was accepted: status SENT) or throws. Delivery, read and failure updates arrive later through
 * provider webhooks where the provider offers them.
 *
 * A channel without credentials has no provider: its messages are SKIPPED with a reason. In
 * development, MESSAGING_SIMULATE=true swaps in a simulator whose messages are marked SIMULATED,
 * so nothing ever reports a delivery that did not happen.
 */
import { randomUUID } from 'node:crypto';
import { CHANNEL_LABELS, NOTIFICATION_CHANNELS, type NotificationChannel } from '@fitmanager/shared';
import nodemailer, { type Transporter } from 'nodemailer';
import { config, isTest } from '../../core/config';
import { escapeHtml, messageLayout } from '../../lib/mailer';
import { pushAvailable, pushToUser } from '../../lib/push';

export interface OutboundMessage {
  channel: NotificationChannel;
  /** Email address, or an international phone number (+919820011122). */
  to: string;
  subject: string;
  body: string;
  params: { name: string; value: string }[];
  providerTemplate: string;
  language: string;
  /** Email: shown as the sender's name (the gym), with replies going to the gym's address. */
  senderName?: string;
  replyTo?: string | null;
  /** APP: the gym and the notification, to reach the member's devices and tag the push. */
  tenantId?: string;
  notificationId?: string;
}

export interface SendResult {
  provider: string;
  providerMessageId: string | null;
  simulated: boolean;
  /** What happened, for the delivery log. Defaults to "Accepted by <provider>". */
  detail?: string;
}

export interface ChannelProvider {
  name: string;
  simulated: boolean;
  send(message: OutboundMessage): Promise<SendResult>;
}

/** The provider rejected the message for good (bad number, template not approved…): do not retry. */
export class PermanentSendError extends Error {
  override name = 'PermanentSendError';
}

/** Network trouble, rate limits, provider outages: worth retrying. */
export class TransientSendError extends Error {
  override name = 'TransientSendError';
}

const TIMEOUT_MS = 15_000;

async function postJson(url: string, headers: Record<string, string>, body: unknown): Promise<{ status: number; json: unknown }> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    throw new TransientSendError(`Could not reach the provider: ${(err as Error).message}`);
  }
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text.slice(0, 300) };
  }
  return { status: res.status, json };
}

function classify(status: number, message: string): never {
  if (status === 429 || status >= 500) throw new TransientSendError(message);
  throw new PermanentSendError(message);
}

// ------------------------------------------------------------------------------------- email

let smtp: Transporter | undefined;

const emailProvider: ChannelProvider = {
  name: 'smtp',
  simulated: false,
  async send(m) {
    smtp ??= nodemailer.createTransport(config.SMTP_URL!);
    const html = messageLayout(
      m.subject,
      m.body
        .split(/\n{2,}/)
        .map((p) => `<p>${escapeHtml(p).replace(/\n/g, '<br>')}</p>`)
        .join(''),
    );
    try {
      // Members see the gym as the sender; the address stays the platform's verified one.
      const address = /<([^>]+)>/.exec(config.EMAIL_FROM)?.[1] ?? config.EMAIL_FROM.trim();
      const from = m.senderName ? { name: m.senderName, address } : config.EMAIL_FROM;
      const info = await smtp.sendMail({ from, to: m.to, subject: m.subject, text: m.body, html, ...(m.replyTo && { replyTo: m.replyTo }) });
      if (info.rejected.length > 0) throw new PermanentSendError(`The mail server rejected ${m.to}`);
      return { provider: 'smtp', providerMessageId: info.messageId ?? null, simulated: false };
    } catch (err) {
      if (err instanceof PermanentSendError) throw err;
      const code = (err as { responseCode?: number }).responseCode;
      // 5xx SMTP replies are permanent (unknown mailbox, policy); the rest may pass on retry.
      if (code && code >= 500) throw new PermanentSendError((err as Error).message);
      throw new TransientSendError((err as Error).message);
    }
  },
};

// ------------------------------------------------------------------------------------- WhatsApp

interface MetaResponse {
  messages?: { id: string }[];
  error?: { message?: string; code?: number; error_data?: { details?: string } };
}

const whatsappProvider: ChannelProvider = {
  name: 'meta',
  simulated: false,
  async send(m) {
    if (!m.providerTemplate) throw new PermanentSendError('No approved WhatsApp template is linked');
    const url = `https://graph.facebook.com/${config.WHATSAPP_API_VERSION}/${config.WHATSAPP_PHONE_NUMBER_ID}/messages`;
    const { status, json } = await postJson(
      url,
      { authorization: `Bearer ${config.WHATSAPP_TOKEN}` },
      {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: m.to.replace(/^\+/, ''),
        type: 'template',
        template: {
          name: m.providerTemplate,
          language: { code: m.language },
          components: m.params.length
            ? [{ type: 'body', parameters: m.params.map((p) => ({ type: 'text', text: p.value })) }]
            : [],
        },
      },
    );
    const body = json as MetaResponse;
    const id = body?.messages?.[0]?.id;
    if (status >= 200 && status < 300 && id) return { provider: 'meta', providerMessageId: id, simulated: false };
    const reason = body?.error?.error_data?.details ?? body?.error?.message ?? `HTTP ${status}`;
    return classify(status, `WhatsApp: ${reason}`);
  },
};

// ------------------------------------------------------------------------------------- SMS (MSG91)

interface Msg91Response {
  type?: string;
  message?: string;
}

/**
 * MSG91 Flow API. The DLT-approved template is configured in MSG91; its variables must be
 * named like FitManager's (##first_name##, ##end_date##…), because values are sent by name.
 */
const smsProvider: ChannelProvider = {
  name: 'msg91',
  simulated: false,
  async send(m) {
    if (!m.providerTemplate) throw new PermanentSendError('No DLT template ID is linked');
    const recipient: Record<string, string> = { mobiles: m.to.replace(/^\+/, '') };
    for (const p of m.params) recipient[p.name] = p.value;
    const { status, json } = await postJson(
      'https://control.msg91.com/api/v5/flow',
      { authkey: config.MSG91_AUTH_KEY! },
      { template_id: m.providerTemplate, short_url: '0', recipients: [recipient] },
    );
    const body = json as Msg91Response;
    if (status >= 200 && status < 300 && body?.type === 'success') {
      return { provider: 'msg91', providerMessageId: body.message ?? null, simulated: false };
    }
    return classify(status >= 300 ? status : 400, `SMS: ${body?.message ?? `HTTP ${status}`}`);
  },
};

// ------------------------------------------------------------------------------------- member app

/**
 * The message row is the member's inbox item, so it is in the app as soon as it is "sent".
 * Pushing it to the member's phones is best effort: the log says how many devices took it.
 */
const appProvider: ChannelProvider = {
  name: 'app',
  simulated: false,
  async send(m) {
    if (!m.tenantId) throw new PermanentSendError('App message without a gym');
    const push = await pushToUser(m.tenantId, m.to, {
      title: m.subject,
      body: m.body,
      url: '/me/notifications',
      tag: m.notificationId ?? 'fitmanager',
    });
    const devices =
      push.devices === 0
        ? 'not pushed: no device has allowed notifications'
        : `pushed to ${push.sent} of ${push.devices} device${push.devices === 1 ? '' : 's'}`;
    return {
      provider: 'app',
      providerMessageId: null,
      simulated: false,
      detail: `In the member's app inbox; ${pushAvailable() ? devices : 'push is not set up on this server'}`,
    };
  },
};

// ------------------------------------------------------------------------------------- simulator

function simulator(channel: NotificationChannel): ChannelProvider {
  return {
    name: 'simulated',
    simulated: true,
    async send() {
      return { provider: 'simulated', providerMessageId: `sim_${channel.toLowerCase()}_${randomUUID()}`, simulated: true };
    },
  };
}

// ------------------------------------------------------------------------------------- registry

function realProvider(channel: NotificationChannel): ChannelProvider | null {
  switch (channel) {
    case 'EMAIL':
      return config.SMTP_URL && !isTest ? emailProvider : null;
    case 'WHATSAPP':
      return config.WHATSAPP_TOKEN && config.WHATSAPP_PHONE_NUMBER_ID ? whatsappProvider : null;
    case 'SMS':
      return config.MSG91_AUTH_KEY ? smsProvider : null;
    case 'APP':
      return appProvider;
  }
}

let overrides: Partial<Record<NotificationChannel, ChannelProvider | null>> = {};

/** Tests only: replace a channel's provider. */
export function setProviderForTest(channel: NotificationChannel, provider: ChannelProvider | null | undefined) {
  if (!isTest) throw new Error('setProviderForTest is for tests only');
  if (provider === undefined) delete overrides[channel];
  else overrides[channel] = provider;
}

export function resetProvidersForTest() {
  overrides = {};
}

/** The provider for a channel, or null when the channel is not set up. */
export function providerFor(channel: NotificationChannel): ChannelProvider | null {
  if (channel in overrides) return overrides[channel] ?? null;
  return realProvider(channel) ?? (config.MESSAGING_SIMULATE ? simulator(channel) : null);
}

export const CHANNEL_LABEL = CHANNEL_LABELS;

export function channelStatus() {
  return NOTIFICATION_CHANNELS.map((channel) => {
    const p = providerFor(channel);
    return {
      channel,
      configured: p !== null && !p.simulated,
      simulated: p?.simulated ?? false,
      provider: p?.name ?? null,
    };
  });
}
