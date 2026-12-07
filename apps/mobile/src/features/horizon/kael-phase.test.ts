import { expressionForPhase, findKaelPhaseEntry, kaelPhaseLabels, kaelPhases } from './kael-phase';

test('approval waits for the user while booked and completed are distinct confirmed states', () => {
  expect(findKaelPhaseEntry('approval').short).toBe('Đang chờ cậu xác nhận');
  expect(findKaelPhaseEntry('booked').short).toBe('Đã xác nhận lịch hẹn');
  expect(findKaelPhaseEntry('completed').short).toBe('Dịch vụ đã hoàn tất');
  expect(findKaelPhaseEntry('approval').tone).not.toBe(findKaelPhaseEntry('booked').tone);
});

test('labels cover every phase, and without an active booking Kael shows the base figure', () => {
  for (const phase of kaelPhases) expect(kaelPhaseLabels[phase]).toBe(findKaelPhaseEntry(phase).short);
  expect(expressionForPhase('quotes')).toBe('alert');
  expect(expressionForPhase(null)).toBeNull();
});
