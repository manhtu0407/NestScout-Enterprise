import { communityMockAllowed } from './community-mock';

describe('community mock gate', () => {
  it('turns on only for a web development build on the hosted canary target', () => {
    expect(communityMockAllowed({ development: true, platform: 'web', target: 'hosted-canary' })).toBe(true);
  });

  it('never turns on in a production build', () => {
    expect(communityMockAllowed({ development: false, platform: 'web', target: 'hosted-canary' })).toBe(false);
  });

  it('never turns on natively or for another target', () => {
    expect(communityMockAllowed({ development: true, platform: 'ios', target: 'hosted-canary' })).toBe(false);
    expect(communityMockAllowed({ development: true, platform: 'web', target: 'local' })).toBe(false);
    expect(communityMockAllowed({ development: true, platform: 'web', target: undefined })).toBe(false);
  });
});
