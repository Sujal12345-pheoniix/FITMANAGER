import type { AuditLogDto, BranchDto, Paginated, StaffDto, TenantDto } from '@fitmanager/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api } from './api';

export const qk = {
  tenant: ['tenant'] as const,
  branches: (includeInactive: boolean) => ['branches', { includeInactive }] as const,
  staff: ['staff'] as const,
  audit: (page: number, q: string) => ['audit', { page, q }] as const,
};

export function useTenant() {
  return useQuery({ queryKey: qk.tenant, queryFn: () => api.get<TenantDto>('/tenant') });
}

export function useBranches(includeInactive = false) {
  return useQuery({
    queryKey: qk.branches(includeInactive),
    queryFn: () =>
      api.get<{ items: BranchDto[] }>(`/branches${includeInactive ? '?includeInactive=true' : ''}`).then((r) => r.items),
  });
}

export function useStaff(enabled = true) {
  return useQuery({
    queryKey: qk.staff,
    queryFn: () => api.get<{ items: StaffDto[] }>('/staff').then((r) => r.items),
    enabled,
  });
}

export function useAuditLogs(page: number, q: string) {
  return useQuery({
    queryKey: qk.audit(page, q),
    queryFn: () =>
      api.get<Paginated<AuditLogDto>>(
        `/audit-logs?page=${page}&pageSize=20${q ? `&q=${encodeURIComponent(q)}` : ''}`,
      ),
    placeholderData: keepPreviousData,
  });
}
