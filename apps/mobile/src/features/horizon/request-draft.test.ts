import type { KaelApproval, KaelTask } from '@/features/shared';
import { openRequestDraft } from './request-draft';

const task = (overrides: Partial<KaelTask> = {}): KaelTask => ({ id: 't1', title: 'Sửa vòi nước', kind: 'service_request', status: 'waiting_for_input', version: 1, summary: 'Bản nháp còn thiếu: location, preferred_time', ...overrides });
const approval: KaelApproval = { id: 'a1', task_id: 't1', tool: 'service_request_submit', summary: '', details: {}, fingerprint: '', kind: 'confirm', expires_at: null };

test('an open draft lists exactly the fields Kael reported missing', () => {
  expect(openRequestDraft([task()], [])).toEqual({ taskId: 't1', title: 'Sửa vòi nước', missing: ['location', 'preferred_time'] });
  expect(openRequestDraft([task({ status: 'running', summary: 'Bản nháp đã đủ thông tin, chưa gửi' })], [])?.missing).toEqual([]);
});

test('no draft is claimed for a free-form note, a finished task or a request already waiting for confirmation', () => {
  expect(openRequestDraft([task({ summary: 'Khách muốn sửa sớm' })], [])).toBeNull();
  expect(openRequestDraft([task({ summary: 'Bản nháp còn thiếu: budget' })], [])).toBeNull();
  expect(openRequestDraft([task({ status: 'completed' })], [])).toBeNull();
  expect(openRequestDraft([task()], [approval])).toBeNull();
});
