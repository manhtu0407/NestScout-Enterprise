import type { Language } from '@/lib/preferences';

import { onboardingSteps, type OnboardingContext, type OnboardingRole, type OnboardingTargetId } from './onboarding-steps';

const everything: ReadonlySet<OnboardingTargetId> = new Set(['composer', 'autonomy', 'menu']);

function context(overrides: Partial<OnboardingContext> = {}): OnboardingContext {
  return { language: 'vi', consentNeeded: false, profileIncomplete: false, available: everything, ...overrides };
}

const roles: readonly OnboardingRole[] = ['client', 'worker'];
const languages: readonly Language[] = ['vi', 'en'];

describe('onboarding steps copy', () => {
  test.each(roles.flatMap(role => languages.map(language => [role, language] as const)))('the %s %s tour never promises that Kael accepts jobs, pays or guarantees an outcome', (role, language) => {
    const text = onboardingSteps(role, context({ language, consentNeeded: true, profileIncomplete: true })).map(step => `${step.title} ${step.body} ${step.note ?? ''}`).join(' ');
    expect(text).not.toMatch(/tự nhận|nhận việc phù hợp|accept jobs that fit|accepts jobs for you|automatically accept|đảm bảo|guarantee/i);
  });
});

describe('onboarding steps', () => {
  test.each(roles)('the %s tour walks welcome, composer, autonomy, then the sidebar', role => {
    const steps = onboardingSteps(role, context());
    expect(steps.map(step => step.id)).toEqual(['welcome', 'composer', 'autonomy', 'menu']);
    expect(steps.map(step => step.target)).toEqual([null, 'composer', 'autonomy', 'menu']);
    expect(steps.map(step => step.primary.action)).toEqual(['next', 'next', 'next', 'finish']);
  });

  test('a step is dropped when the control it points at is not on screen', () => {
    const steps = onboardingSteps('client', context({ available: new Set<OnboardingTargetId>(['composer', 'menu']) }));
    expect(steps.map(step => step.id)).toEqual(['welcome', 'composer', 'menu']);
  });

  test('the last remaining step always finishes the tour, even when only the welcome step remains', () => {
    const steps = onboardingSteps('client', context({ available: new Set<OnboardingTargetId>(['composer']) }));
    expect(steps.map(step => step.id)).toEqual(['welcome', 'composer']);
    expect(steps.at(-1)?.primary.action).toBe('finish');
    expect(steps.filter(step => step.primary.action === 'finish')).toHaveLength(1);
    const alone = onboardingSteps('client', context({ available: new Set() }));
    expect(alone).toHaveLength(1);
    expect(alone[0]?.primary.action).toBe('finish');
  });

  test('a missing AI sharing consent adds a note to the composer step and a Privacy link to the sidebar step, and only then', () => {
    const steps = onboardingSteps('client', context({ consentNeeded: true }));
    expect(steps.find(step => step.id === 'composer')?.note).toEqual(expect.stringContaining('Quyền riêng tư'));
    expect(steps.find(step => step.id === 'menu')?.links.map(link => link.action)).toEqual(['openMenu', 'openHelp', 'openPrivacy']);
    const consented = onboardingSteps('client', context());
    expect(consented.some(step => step.note !== undefined)).toBe(false);
    expect(consented.find(step => step.id === 'menu')?.links.map(link => link.action)).toEqual(['openMenu', 'openHelp']);
  });

  test('an incomplete worker profile changes the sidebar step and offers the profile', () => {
    const plain = onboardingSteps('worker', context()).find(step => step.id === 'menu');
    const incomplete = onboardingSteps('worker', context({ profileIncomplete: true })).find(step => step.id === 'menu');
    expect(incomplete?.body).not.toBe(plain?.body);
    expect(incomplete?.links.map(link => link.action)).toEqual(['openMenu', 'openHelp', 'openProfile']);
  });

  test('a client never sees worker profile prompts', () => {
    const menu = onboardingSteps('client', context({ profileIncomplete: true })).find(step => step.id === 'menu');
    expect(menu?.links.map(link => link.action)).toEqual(['openMenu', 'openHelp']);
  });
});
