import { parseReleaseHistory, releaseHistory } from './release-notes';

test('the shipped history parses and starts from the current baseline', () => {
  expect(releaseHistory[0]).toEqual(expect.objectContaining({ version: expect.stringMatching(/^\d+\.\d+\.\d+$/) }));
  expect(parseReleaseHistory({ releases: [{ version: '1.0.0', date: 'x', notes: [{ kind: 'feature', text: 'A' }, { kind: 'other', text: 'B' }, { kind: 'fix', text: '' }] }, { version: 2 }] }))
    .toEqual([{ version: '1.0.0', date: 'x', notes: [{ kind: 'feature', text: 'A' }] }]);
  expect(parseReleaseHistory(null)).toEqual([]);
});
