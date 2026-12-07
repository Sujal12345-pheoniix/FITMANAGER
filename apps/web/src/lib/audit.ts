/** Plain-language names for audit actions. Unlisted actions are humanised from their key. */
const ACTION_LABELS: Record<string, string> = {
  'auth.login': 'Signed in',
  'auth.logout': 'Signed out',
  'auth.password_changed': 'Changed password',
  'auth.password_reset': 'Reset password',
  'branch.created': 'Added a branch',
  'branch.updated': 'Updated a branch',
  'staff.invited': 'Invited a team member',
  'staff.invite_resent': 'Resent an invitation',
  'staff.invite_accepted': 'Accepted an invitation',
  'staff.updated': 'Changed a team member',
  'staff.signed_out': 'Signed a team member out everywhere',
  'tenant.settings_updated': 'Changed gym settings',
  'attendance.override': 'Let a member in by override',
  'member.card_reissued': 'Issued a new check-in card',
  'trainer.created': 'Added a trainer',
  'trainer.updated': 'Updated a trainer',
  'trainer.activated': 'Reactivated a trainer',
  'trainer.deactivated': 'Deactivated a trainer',
  'trainer.schedule_updated': 'Changed a trainer’s schedule',
  'trainer.client_assigned': 'Assigned a member to a trainer',
  'trainer.client_unassigned': 'Ended a trainer assignment',
  'trainer.payout_recorded': 'Recorded trainer pay',
  'trainer.payout_voided': 'Voided trainer pay',
  'expense.created': 'Added an expense',
  'expense.updated': 'Changed an expense',
  'expense.voided': 'Voided an expense',
  'expense.attachment_added': 'Attached a bill',
  'expense.attachment_removed': 'Removed a bill',
  'expense_category.created': 'Added an expense category',
  'expense_category.updated': 'Changed an expense category',
};

export function actionLabel(action: string): string {
  const known = ACTION_LABELS[action];
  if (known) return known;
  const text = action.replace(/[._]/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}
