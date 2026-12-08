import {
  CHANNEL_LABELS,
  type ImportJobDto,
  type MessagingSettingsDto,
  type NotificationChannel,
  type NotificationDetailDto,
  type NotificationListDto,
  type NotificationStatus,
  type RuleDto,
  type TemplateDto,
} from '@fitmanager/shared';
import { keepPreviousData, useQuery, type QueryClient } from '@tanstack/react-query';
import { api, qs } from './api';
import type { QueryParams } from './billing-queries';
import type { Tone } from './format';

export const mk = {
  settings: ['messaging', 'settings'] as const,
  templates: ['messaging', 'templates'] as const,
  rules: ['messaging', 'rules'] as const,
  notifications: (p: QueryParams) => ['messaging', 'notifications', p] as const,
  notification: (id: string) => ['messaging', 'notification', id] as const,
  imports: ['member-imports'] as const,
  import: (id: string) => ['member-imports', id] as const,
};

export function invalidateMessaging(qc: QueryClient) {
  return qc.invalidateQueries({ queryKey: ['messaging'] });
}

export function useMessagingSettings(enabled = true) {
  return useQuery({ queryKey: mk.settings, queryFn: () => api.get<MessagingSettingsDto>('/messaging/settings'), enabled });
}

export function useTemplates(enabled = true) {
  return useQuery({ queryKey: mk.templates, queryFn: () => api.get<TemplateDto[]>('/messaging/templates'), enabled });
}

export function useRules(enabled = true) {
  return useQuery({ queryKey: mk.rules, queryFn: () => api.get<RuleDto[]>('/messaging/rules'), enabled });
}

export function useNotifications(params: QueryParams, enabled = true) {
  return useQuery({
    queryKey: mk.notifications(params),
    queryFn: () => api.get<NotificationListDto>(`/messaging/notifications${qs(params)}`),
    placeholderData: keepPreviousData,
    enabled,
    // Messages move from Pending to Sent within seconds while the worker runs. Rows on this page
    // poll quickly; waiting messages elsewhere (other pages, or the summary counts) more slowly.
    refetchInterval: (q) => {
      const data = q.state.data;
      if (!data) return false;
      if (data.items.some((n) => n.status === 'PENDING' || n.status === 'QUEUED')) return 4000;
      return (data.summary.PENDING ?? 0) + (data.summary.QUEUED ?? 0) > 0 ? 15000 : false;
    },
  });
}

export function useNotification(id: string | null) {
  return useQuery({
    queryKey: mk.notification(id ?? ''),
    queryFn: () => api.get<NotificationDetailDto>(`/messaging/notifications/${id}`),
    enabled: !!id,
  });
}

export function useImports(enabled = true) {
  return useQuery({
    queryKey: mk.imports,
    queryFn: () => api.get<ImportJobDto[]>('/member-imports'),
    enabled,
    refetchInterval: (q) => (q.state.data?.some((j) => j.status === 'QUEUED' || j.status === 'RUNNING') ? 2000 : false),
  });
}

export const CHANNEL_LABEL: Record<NotificationChannel, string> = CHANNEL_LABELS;

export const NOTIFICATION_STATUS: Record<NotificationStatus, { label: string; tone: Tone; help: string }> = {
  PENDING: { label: 'Waiting', tone: 'neutral', help: 'In the outbox, waiting for the background worker' },
  QUEUED: { label: 'Sending', tone: 'info', help: 'Being sent, or waiting to retry after a temporary error' },
  SENT: { label: 'Sent', tone: 'success', help: 'Accepted by the provider. Not yet confirmed as delivered.' },
  DELIVERED: { label: 'Delivered', tone: 'success', help: 'The provider confirmed delivery' },
  READ: { label: 'Read', tone: 'success', help: 'The member opened it' },
  FAILED: { label: 'Failed', tone: 'danger', help: 'Could not be sent' },
  SKIPPED: { label: 'Not sent', tone: 'warning', help: 'Not sent, for the reason shown' },
  SIMULATED: { label: 'Simulated', tone: 'info', help: 'Development simulator: recorded, but nothing was delivered' },
};

export const CATEGORY_LABEL = { TRANSACTIONAL: 'Service', REMINDER: 'Reminder', MARKETING: 'Promotion' } as const;
