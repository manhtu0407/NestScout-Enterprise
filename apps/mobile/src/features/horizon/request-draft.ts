import type { KaelApproval, KaelTask } from '@/features/shared';

export const draftFields = ['description', 'location', 'preferred_time'] as const;
export type DraftField = typeof draftFields[number];

export type RequestDraft = Readonly<{ taskId: string; title: string; missing: readonly DraftField[] }>;

const completeSummary = 'Bản nháp đã đủ thông tin, chưa gửi';
const missingPrefix = 'Bản nháp còn thiếu: ';

function isDraftField(value: string): value is DraftField {
  return (draftFields as readonly string[]).includes(value);
}

function missingFields(summary: string): readonly DraftField[] | null {
  if (summary === completeSummary) return [];
  if (!summary.startsWith(missingPrefix)) return null;
  const names = summary.slice(missingPrefix.length).split(', ');
  return names.every(isDraftField) ? names : null;
}

export function openRequestDraft(tasks: readonly KaelTask[], approvals: readonly KaelApproval[]): RequestDraft | null {
  for (const task of tasks) {
    if (task.kind !== 'service_request' || (task.status !== 'waiting_for_input' && task.status !== 'running')) continue;
    if (approvals.some(approval => approval.task_id === task.id)) continue;
    const missing = missingFields(task.summary);
    if (missing !== null) return { taskId: task.id, title: task.title, missing };
  }
  return null;
}
