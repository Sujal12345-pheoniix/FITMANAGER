import type {
  DashboardDto,
  MemberDetailDto,
  MemberListItemDto,
  Paginated,
  PaymentDto,
  PlanDto,
  ReceiptDto,
  SubscriptionDetailDto,
  SubscriptionDto,
} from '@fitmanager/shared';
import { keepPreviousData, useQuery, type QueryClient } from '@tanstack/react-query';
import { api, qs } from './api';

export type QueryParams = Record<string, string | number | boolean | null | undefined>;

export interface PaymentList extends Paginated<PaymentDto> {
  summary: { count: number; gross: string; refunded: string; net: string };
}

export const bk = {
  plans: (includeInactive: boolean) => ['plans', { includeInactive }] as const,
  members: (p: QueryParams) => ['members', p] as const,
  member: (id: string) => ['member', id] as const,
  subscriptions: (p: QueryParams) => ['subscriptions', p] as const,
  subscription: (id: string) => ['subscription', id] as const,
  payments: (p: QueryParams) => ['payments', p] as const,
  receipt: (id: string) => ['receipt', id] as const,
  dashboard: (p: QueryParams) => ['dashboard', p] as const,
};

/** After any sale, payment or adjustment, everything money- or status-related may change. */
export function invalidateBilling(qc: QueryClient) {
  return Promise.all(
    ['members', 'member', 'subscriptions', 'subscription', 'payments', 'dashboard', 'plans'].map((k) =>
      qc.invalidateQueries({ queryKey: [k] }),
    ),
  );
}

export function usePlans(includeInactive = false, enabled = true) {
  return useQuery({
    queryKey: bk.plans(includeInactive),
    queryFn: () =>
      api.get<{ items: PlanDto[] }>(`/plans${includeInactive ? '?includeInactive=true' : ''}`).then((r) => r.items),
    enabled,
  });
}

export function useMembers(params: QueryParams) {
  return useQuery({
    queryKey: bk.members(params),
    queryFn: () => api.get<Paginated<MemberListItemDto>>(`/members${qs(params)}`),
    placeholderData: keepPreviousData,
  });
}

export function useMember(id: string) {
  return useQuery({ queryKey: bk.member(id), queryFn: () => api.get<MemberDetailDto>(`/members/${id}`) });
}

export function useSubscriptions(params: QueryParams) {
  return useQuery({
    queryKey: bk.subscriptions(params),
    queryFn: () => api.get<Paginated<SubscriptionDto>>(`/subscriptions${qs(params)}`),
    placeholderData: keepPreviousData,
  });
}

export function useSubscription(id: string | null) {
  return useQuery({
    queryKey: bk.subscription(id ?? ''),
    queryFn: () => api.get<SubscriptionDetailDto>(`/subscriptions/${id}`),
    enabled: !!id,
  });
}

export function usePayments(params: QueryParams, enabled = true) {
  return useQuery({
    queryKey: bk.payments(params),
    queryFn: () => api.get<PaymentList>(`/payments${qs(params)}`),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useReceipt(id: string) {
  return useQuery({ queryKey: bk.receipt(id), queryFn: () => api.get<ReceiptDto>(`/payments/${id}/receipt`) });
}

export function useDashboard(params: QueryParams, enabled = true) {
  return useQuery({
    queryKey: bk.dashboard(params),
    queryFn: () => api.get<DashboardDto>(`/dashboard${qs(params)}`),
    placeholderData: keepPreviousData,
    enabled,
  });
}
