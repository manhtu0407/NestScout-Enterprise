import { horizonLayout } from '@/theme/layout';

import { notificationArt } from './notification-art';
import { glyphMotions, hapticForTone, lookFor } from './notification-look';

const label = 'Yêu cầu “Sửa vòi nước”';

test('each stage kind the database reports, or for earlier rows the notice wording, gets its own motion and picture', () => {
  const kinds = (['job_en_route', 'job_arrived', 'job_working', 'job_paused'] as const).map(kind => lookFor(kind, 'b'));
  expect(kinds.map(look => look.motion)).toEqual(['slide', 'drop', 'tap', 'settle']);
  expect(kinds.map(look => look.art)).toEqual(['enRoute', 'arrived', 'working', 'paused']);
  expect(kinds[3]).toMatchObject({ tone: 'attention' });
  const stages = ['có thợ đang trên đường tới.', 'có thợ đã đến nơi.', 'đang được thực hiện.', 'đang tạm dừng.'].map(ending => lookFor('job_progress', `${label} ${ending}`));
  expect(stages).toEqual(kinds);
});

test('an unrecognised stage keeps the generic progress look and a notice of unknown kind falls back to Kael saying hello', () => {
  expect(lookFor('job_progress', `${label} có cập nhật mới.`)).toMatchObject({ tone: 'info', motion: 'spin', art: 'working' });
  expect(lookFor(undefined, 'b')).toMatchObject({ art: 'hello', tone: 'info' });
});

test('a change decision takes its picture and tone from the outcome', () => {
  expect(lookFor('change_decided', 'Việc “A” đã được bên kia đồng ý đề nghị thay đổi.')).toMatchObject({ art: 'scheduleAgreed', tone: 'success', motion: 'pop' });
  expect(lookFor('change_decided', 'Việc “A” đã bị bên kia từ chối đề nghị thay đổi.')).toMatchObject({ art: 'scheduleDeclined', tone: 'attention', motion: 'shake' });
  expect(lookFor('change_decided', 'Việc “A” có kết quả mới.')).toMatchObject({ art: 'schedule', tone: 'info', motion: 'settle' });
});

test('completions read as success while disputes and incidents read as critical', () => {
  const completions = (['job_assigned', 'job_completed', 'work_approved', 'scope_approved'] as const).map(kind => lookFor(kind, 'b'));
  expect(completions.map(look => look.art)).toEqual(['assigned', 'completed', 'completed', 'completed']);
  expect(completions.every(look => look.motion === 'pop' && look.tone === 'success')).toBe(true);
  const incidents = (['work_disputed', 'job_escalated', 'escalation_received'] as const).map(kind => lookFor(kind, 'b'));
  expect(incidents.every(look => look.art === 'alert' && look.motion === 'shake' && look.tone === 'critical')).toBe(true);
});

test('the notices cover every Kael picture and none is left unused', () => {
  const kinds = ['quote_received', 'job_assigned', 'job_progress', 'job_en_route', 'job_arrived', 'job_working', 'job_paused', 'work_submitted', 'job_completed', 'scope_proposed', 'dispatch_exhausted', 'job_released', 'escalation_received', 'escalation_resolved', 'job_offered', 'work_approved', 'revision_requested', 'work_disputed', 'scope_approved', 'scope_rejected', 'resume_agreed', 'review_received', 'job_auto_accepted', 'job_withdrawn', 'job_escalated', 'change_requested', 'change_decided', 'signature_requested', 'debt_notice', 'refund_update', 'conduct_notice'] as const;
  const shown = [...kinds, undefined].map(kind => lookFor(kind, 'b').art);
  const decided = ['đã được bên kia đồng ý đề nghị thay đổi.', 'đã bị bên kia từ chối đề nghị thay đổi.'].map(ending => lookFor('change_decided', ending).art);
  expect([...new Set([...shown, ...decided])].sort()).toEqual(Object.keys(notificationArt).sort());
});

test('haptics follow the tone of the news', () => {
  expect(hapticForTone).toEqual({ info: 'light', delight: 'light', success: 'success', attention: 'warning', critical: 'warning' });
});

test('every motion springs from a configured spring', () => {
  for (const motion of Object.values(glyphMotions)) expect(horizonLayout.notificationGlyph.springs[motion.spring]).toBeDefined();
});
