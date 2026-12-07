import type {
  AttendanceListDto,
  AttendanceStatsDto,
  ExpenseCategoryDto,
  ExpenseDto,
  ExpenseListDto,
  MemberAttendanceDto,
  MemberCardDto,
  PresentNowDto,
  StaffDetailDto,
  TrainerAssignmentDto,
  TrainerDetailDto,
  TrainerListItemDto,
  TrainerPayStatementDto,
  TrainingSessionDto,
} from '@fitmanager/shared';
import { keepPreviousData, useQuery, type QueryClient } from '@tanstack/react-query';
import { api, qs } from './api';
import type { QueryParams } from './billing-queries';

export const ok = {
  present: (branchId: string) => ['present', branchId] as const,
  visits: (p: QueryParams) => ['visits', p] as const,
  attendanceStats: (p: QueryParams) => ['attendance-stats', p] as const,
  memberAttendance: (id: string) => ['member-attendance', id] as const,
  memberCard: (id: string) => ['member-card', id] as const,
  trainers: (includeInactive: boolean) => ['trainers', { includeInactive }] as const,
  trainer: (id: string) => ['trainer', id] as const,
  trainerAssignments: (id: string, history: boolean) => ['trainer-assignments', id, { history }] as const,
  memberTrainers: (memberId: string) => ['member-trainers', memberId] as const,
  trainerSessions: (id: string, month: string) => ['trainer-sessions', id, month] as const,
  trainerPay: (id: string, month: string) => ['trainer-pay', id, month] as const,
  expenseCategories: ['expense-categories'] as const,
  expenses: (p: QueryParams) => ['expenses', p] as const,
  expense: (id: string) => ['expense', id] as const,
  staffDetail: (id: string) => ['staff-detail', id] as const,
};

/** After a check-in or check-out: who is inside, the log, stats and the dashboard all move. */
export function invalidateAttendance(qc: QueryClient) {
  return Promise.all(
    ['present', 'visits', 'attendance-stats', 'member-attendance', 'desk-search', 'dashboard'].map((k) => qc.invalidateQueries({ queryKey: [k] })),
  );
}

/** After anything that changes a trainer's clients, sessions or pay. */
export function invalidateTrainers(qc: QueryClient) {
  return Promise.all(
    ['trainers', 'trainer', 'trainer-assignments', 'member-trainers', 'trainer-sessions', 'trainer-pay', 'expenses', 'dashboard'].map((k) =>
      qc.invalidateQueries({ queryKey: [k] }),
    ),
  );
}

export function invalidateExpenses(qc: QueryClient) {
  return Promise.all(['expenses', 'expense', 'expense-categories', 'dashboard', 'trainer-pay'].map((k) => qc.invalidateQueries({ queryKey: [k] })));
}

const branchParam = (branchId: string) => (branchId === 'all' ? undefined : branchId);

export function usePresentNow(branchId: string, enabled = true) {
  return useQuery({
    queryKey: ok.present(branchId),
    queryFn: () => api.get<PresentNowDto>(`/attendance/present${qs({ branchId: branchParam(branchId) })}`),
    refetchInterval: 30_000,
    enabled,
  });
}

export function useVisits(params: QueryParams, enabled = true) {
  return useQuery({
    queryKey: ok.visits(params),
    queryFn: () => api.get<AttendanceListDto>(`/attendance/check-ins${qs(params)}`),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useAttendanceStats(params: QueryParams, enabled = true) {
  return useQuery({
    queryKey: ok.attendanceStats(params),
    queryFn: () => api.get<AttendanceStatsDto>(`/attendance/stats${qs(params)}`),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useMemberAttendance(memberId: string, enabled = true) {
  return useQuery({
    queryKey: ok.memberAttendance(memberId),
    queryFn: () => api.get<MemberAttendanceDto>(`/attendance/members/${memberId}`),
    enabled,
  });
}

export function useMemberCard(memberId: string, enabled: boolean) {
  return useQuery({
    queryKey: ok.memberCard(memberId),
    queryFn: () => api.get<MemberCardDto>(`/attendance/members/${memberId}/card`),
    enabled,
    // The card is a credential: never keep it around after the dialog closes.
    gcTime: 0,
    staleTime: 0,
  });
}

export function useTrainers(includeInactive = false, enabled = true) {
  return useQuery({
    queryKey: ok.trainers(includeInactive),
    queryFn: () => api.get<{ items: TrainerListItemDto[] }>(`/trainers${qs({ includeInactive: includeInactive || undefined })}`).then((r) => r.items),
    enabled,
  });
}

export function useTrainer(id: string) {
  return useQuery({ queryKey: ok.trainer(id), queryFn: () => api.get<TrainerDetailDto>(`/trainers/${id}`) });
}

export function useTrainerAssignments(id: string, history: boolean) {
  return useQuery({
    queryKey: ok.trainerAssignments(id, history),
    queryFn: () => api.get<{ items: TrainerAssignmentDto[] }>(`/trainers/${id}/assignments${qs({ history: history || undefined })}`).then((r) => r.items),
  });
}

export function useMemberTrainers(memberId: string, enabled = true) {
  return useQuery({
    queryKey: ok.memberTrainers(memberId),
    queryFn: () => api.get<{ items: TrainerAssignmentDto[] }>(`/trainers/assignments/member/${memberId}`).then((r) => r.items),
    enabled,
  });
}

export function useTrainerSessions(id: string, month: string) {
  return useQuery({
    queryKey: ok.trainerSessions(id, month),
    queryFn: () => api.get<{ items: TrainingSessionDto[] }>(`/trainers/${id}/sessions?month=${month}`).then((r) => r.items),
    placeholderData: keepPreviousData,
  });
}

export function useTrainerPay(id: string, month: string, enabled: boolean) {
  return useQuery({
    queryKey: ok.trainerPay(id, month),
    queryFn: () => api.get<TrainerPayStatementDto>(`/trainers/${id}/pay?month=${month}`),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useExpenseCategories(enabled = true) {
  return useQuery({
    queryKey: ok.expenseCategories,
    queryFn: () => api.get<{ items: ExpenseCategoryDto[] }>('/expenses/categories').then((r) => r.items),
    enabled,
  });
}

export function useExpenses(params: QueryParams, enabled = true) {
  return useQuery({
    queryKey: ok.expenses(params),
    queryFn: () => api.get<ExpenseListDto>(`/expenses${qs(params)}`),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useExpense(id: string | null) {
  return useQuery({ queryKey: ok.expense(id ?? ''), queryFn: () => api.get<ExpenseDto>(`/expenses/${id}`), enabled: !!id });
}

export function useStaffDetail(id: string) {
  return useQuery({ queryKey: ok.staffDetail(id), queryFn: () => api.get<StaffDetailDto>(`/staff/${id}`) });
}
