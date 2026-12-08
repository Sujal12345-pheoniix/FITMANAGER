/**
 * Queries for the member app (/me) and the staff requests queue (/requests).
 */
import type {
  AppNotificationListDto,
  MemberCardCodeDto,
  MemberHomeDto,
  MemberProfileDto,
  MemberTrainingDto,
  MemberVisitsDto,
  PortalMembershipDto,
  PortalPaymentDto,
  PortalPlanDto,
  ReceiptDto,
  RenewalRequestDto,
  RenewalRequestStatus,
  RequestsSummaryDto,
  SupportStatus,
  SupportTicketDetailDto,
  SupportTicketDto,
} from '@fitmanager/shared';
import { useQuery, type QueryClient } from '@tanstack/react-query';
import { api } from './api';

export const pk = {
  home: ['me', 'home'] as const,
  card: ['me', 'card'] as const,
  memberships: ['me', 'memberships'] as const,
  payments: ['me', 'payments'] as const,
  receipt: (id: string) => ['me', 'receipt', id] as const,
  visits: ['me', 'visits'] as const,
  training: ['me', 'training'] as const,
  plans: ['me', 'plans'] as const,
  renewals: ['me', 'renewals'] as const,
  support: ['me', 'support'] as const,
  ticket: (id: string) => ['me', 'support', id] as const,
  notifications: ['me', 'notifications'] as const,
  profile: ['me', 'profile'] as const,
};

/** Anything a member action can change. */
export function invalidateMe(qc: QueryClient) {
  return qc.invalidateQueries({ queryKey: ['me'] });
}

export const useMemberHome = () =>
  useQuery({ queryKey: pk.home, queryFn: () => api.get<MemberHomeDto>('/me/home'), refetchOnWindowFocus: true });

/** A fresh code shortly before the current one rotates. */
export function useCardCode() {
  return useQuery({
    queryKey: pk.card,
    queryFn: () => api.get<MemberCardCodeDto>('/me/card-code'),
    refetchInterval: (q) => {
      const at = q.state.data?.refreshAt;
      return at ? Math.max(1_000, new Date(at).getTime() - Date.now() + 500) : 30_000;
    },
    refetchIntervalInBackground: false,
    staleTime: 0,
    gcTime: 0,
  });
}

export const useMyMemberships = () =>
  useQuery({ queryKey: pk.memberships, queryFn: () => api.get<PortalMembershipDto[]>('/me/memberships') });
export const useMyPayments = () => useQuery({ queryKey: pk.payments, queryFn: () => api.get<PortalPaymentDto[]>('/me/payments') });
export const useMyReceipt = (id: string) =>
  useQuery({ queryKey: pk.receipt(id), queryFn: () => api.get<ReceiptDto>(`/me/payments/${id}/receipt`) });
export const useMyVisits = () => useQuery({ queryKey: pk.visits, queryFn: () => api.get<MemberVisitsDto>('/me/visits') });
export const useMyTraining = () => useQuery({ queryKey: pk.training, queryFn: () => api.get<MemberTrainingDto>('/me/training') });
export const useMyPlans = () => useQuery({ queryKey: pk.plans, queryFn: () => api.get<PortalPlanDto[]>('/me/plans') });
export const useMyRenewals = () =>
  useQuery({ queryKey: pk.renewals, queryFn: () => api.get<RenewalRequestDto[]>('/me/renewal-requests') });
export const useMySupport = () => useQuery({ queryKey: pk.support, queryFn: () => api.get<SupportTicketDto[]>('/me/support') });
export const useMyTicket = (id: string) =>
  useQuery({ queryKey: pk.ticket(id), queryFn: () => api.get<SupportTicketDetailDto>(`/me/support/${id}`), refetchInterval: 30_000 });
export const useMyNotifications = () =>
  useQuery({ queryKey: pk.notifications, queryFn: () => api.get<AppNotificationListDto>('/me/notifications'), refetchInterval: 60_000 });
export const useMyProfile = () => useQuery({ queryKey: pk.profile, queryFn: () => api.get<MemberProfileDto>('/me/profile') });

// ------------------------------------------------------------------------------ staff queue

export const rk = {
  summary: ['requests', 'summary'] as const,
  renewals: (status: RenewalRequestStatus) => ['requests', 'renewals', status] as const,
  support: (status: SupportStatus | 'ALL') => ['requests', 'support', status] as const,
  ticket: (id: string) => ['requests', 'ticket', id] as const,
};

export function invalidateRequests(qc: QueryClient) {
  return qc.invalidateQueries({ queryKey: ['requests'] });
}

export const useRequestsSummary = (enabled: boolean) =>
  useQuery({
    queryKey: rk.summary,
    queryFn: () => api.get<RequestsSummaryDto>('/requests/summary'),
    enabled,
    refetchInterval: 60_000,
  });
export const useRenewalQueue = (status: RenewalRequestStatus, enabled = true) =>
  useQuery({
    queryKey: rk.renewals(status),
    queryFn: () => api.get<RenewalRequestDto[]>(`/requests/renewals?status=${status}`),
    enabled,
  });
export const useSupportQueue = (status: SupportStatus | 'ALL', enabled = true) =>
  useQuery({
    queryKey: rk.support(status),
    queryFn: () => api.get<SupportTicketDto[]>(`/requests/support${status === 'ALL' ? '' : `?status=${status}`}`),
    enabled,
  });
export const useStaffTicket = (id: string | null) =>
  useQuery({
    queryKey: rk.ticket(id ?? ''),
    queryFn: () => api.get<SupportTicketDetailDto>(`/requests/support/${id}`),
    enabled: !!id,
  });
