import {
  contextualGuides,
  guideActionTargets,
  guideChrome,
  journeyGuideIds,
  journeyGuides,
  sectionGuide,
  welcomeGuides,
  type GuideActionKind,
  type GuideDefinition,
} from './onboarding-guides';
import { guideKey, isGuideKey } from './onboarding-record';

const everyGuide: readonly GuideDefinition[] = [...Object.values(contextualGuides), ...Object.values(journeyGuides)];
const languages = ['vi', 'en'] as const;
const forbiddenClaims = [/tự động nhận/i, /auto-accept/i, /đã thanh toán/i, /we will pay/i, /được đảm bảo/i, /guaranteed/i];

describe('guide catalog identity', () => {
  test('every guide has a valid, unique persistence key', () => {
    const keys = [...everyGuide.map(guide => guideKey(guide.ref)), guideKey(welcomeGuides.client), guideKey(welcomeGuides.worker)];
    for (const key of keys) expect(isGuideKey(key)).toBe(true);
    expect(new Set(keys).size).toBe(keys.length);
  });

  test('welcome tours are per role and may inherit the pre-role completion record', () => {
    expect(welcomeGuides.client).toMatchObject({ role: 'client', id: 'welcome', version: 1, inheritsLegacy: true, skipsExisting: true });
    expect(welcomeGuides.worker).toMatchObject({ role: 'worker', id: 'welcome', version: 1, inheritsLegacy: true, skipsExisting: true });
  });

  test('contextual and journey guides never inherit the legacy record and never skip on history', () => {
    for (const guide of everyGuide) {
      expect(guide.ref.inheritsLegacy).toBe(false);
      expect(guide.ref.skipsExisting).toBe(false);
      expect(guide.ref.version).toBeGreaterThanOrEqual(1);
    }
  });

  test('the journey list names exactly the three independent guides', () => {
    expect([...journeyGuideIds]).toEqual(['client', 'worker', 'kael']);
    expect(journeyGuides.client.ref.role).toBe('client');
    expect(journeyGuides.worker.ref.role).toBe('worker');
    expect(journeyGuides.kael.ref.role).toBe('client');
    expect(new Set(journeyGuideIds.map(id => guideKey(journeyGuides[id].ref))).size).toBe(3);
  });
});

describe('guide catalog copy', () => {
  test.each(everyGuide.map(guide => [guideKey(guide.ref), guide] as const))('%s is complete in both languages', (_key, guide) => {
    expect(guide.steps.length).toBeGreaterThan(0);
    expect(new Set(guide.steps.map(step => step.id)).size).toBe(guide.steps.length);
    for (const language of languages) {
      expect(guide.title[language].trim()).not.toBe('');
      expect(guide.summary[language].trim()).not.toBe('');
      for (const step of guide.steps) {
        expect(step.copy[language].title.trim()).not.toBe('');
        expect(step.copy[language].body.trim()).not.toBe('');
        if (step.action !== undefined) expect(step.action.label[language].trim()).not.toBe('');
      }
    }
  });

  test('no step promises payment, automatic acceptance or a guaranteed outcome', () => {
    for (const guide of everyGuide) {
      for (const step of guide.steps) {
        for (const language of languages) {
          const text = `${step.copy[language].title} ${step.copy[language].body} ${step.copy[language].note ?? ''}`;
          for (const claim of forbiddenClaims) expect(text).not.toMatch(claim);
        }
      }
    }
  });

  test('chrome labels exist in both languages and format positions', () => {
    for (const language of languages) {
      const chrome = guideChrome(language);
      for (const label of [chrome.later, chrome.back, chrome.next, chrome.done, chrome.close, chrome.upcoming]) expect(label.trim()).not.toBe('');
      expect(chrome.stepOf(2, 7)).toBe('2/7');
      expect(chrome.dialog('Title')).toContain('Title');
    }
    expect(guideChrome('vi').next).not.toBe(guideChrome('en').next);
  });
});

describe('upcoming versus active functionality', () => {
  const statusOf = (guide: GuideDefinition, id: string) => guide.steps.find(step => step.id === id)?.status;

  test('payment-dependent customer steps are marked upcoming', () => {
    expect(statusOf(journeyGuides.client, 'deposit')).toBe('upcoming');
    expect(statusOf(journeyGuides.client, 'quotes')).toBe('active');
    expect(statusOf(journeyGuides.client, 'track')).toBe('active');
    expect(statusOf(journeyGuides.client, 'accept')).toBe('active');
  });

  test('payment-dependent service pro steps are marked upcoming and the job flow stays active', () => {
    for (const id of ['hold', 'earnings', 'payout']) expect(statusOf(journeyGuides.worker, id)).toBe('upcoming');
    for (const id of ['profile', 'areas', 'online', 'offers', 'progress', 'submit']) expect(statusOf(journeyGuides.worker, id)).toBe('active');
  });

  test('the Kael guide flags what is not available yet and keeps the control steps active', () => {
    expect(statusOf(journeyGuides.kael, 'limits')).toBe('upcoming');
    for (const id of ['what', 'consent', 'confirm', 'autonomy', 'memory', 'attention']) expect(statusOf(journeyGuides.kael, id)).toBe('active');
  });

  test('upcoming deposit and payout copy says that nothing is charged or paid yet', () => {
    const deposit = journeyGuides.client.steps.find(step => step.id === 'deposit');
    const payout = journeyGuides.worker.steps.find(step => step.id === 'earnings');
    expect(deposit?.copy.en.body).toMatch(/does not take any payment/i);
    expect(payout?.copy.en.body).toMatch(/not connected/i);
  });
});

describe('guide actions', () => {
  test('every action kind resolves to a section id', () => {
    for (const guide of everyGuide) {
      for (const step of guide.steps) if (step.action !== undefined) expect(guideActionTargets[step.action.kind]).toEqual(expect.any(String));
    }
  });

  test('actions only open screens and never carry a submit, accept or pay target', () => {
    const kinds = Object.keys(guideActionTargets) as GuideActionKind[];
    for (const kind of kinds) expect(guideActionTargets[kind]).not.toMatch(/submit|accept-|confirm|send|^pay/i);
  });

  test('customer guides only point to customer screens and service pro guides to service pro screens', () => {
    const workerTargets = new Set(['worker-profile', 'worker-areas', 'worker-offers', 'worker-holding', 'worker-assigned', 'worker-earnings', 'worker-payout']);
    for (const guide of [journeyGuides.client, ...Object.values(contextualGuides).filter(item => item.ref.role === 'client')]) {
      for (const step of guide.steps) if (step.action !== undefined) expect(workerTargets.has(guideActionTargets[step.action.kind])).toBe(false);
    }
    for (const guide of [journeyGuides.worker, ...Object.values(contextualGuides).filter(item => item.ref.role === 'worker')]) {
      for (const step of guide.steps) {
        if (step.action === undefined) continue;
        expect(workerTargets.has(guideActionTargets[step.action.kind])).toBe(true);
      }
    }
  });
});

describe('section to guide mapping', () => {
  test.each([
    ['client', 'requests', contextualGuides.requests],
    ['client', 'quotes', contextualGuides.quotes],
    ['client', 'saved', contextualGuides.saved],
    ['client', 'notifications', contextualGuides.notifications],
    ['worker', 'worker-profile', contextualGuides.readiness],
    ['worker', 'worker-areas', contextualGuides.readiness],
    ['worker', 'worker-offers', contextualGuides.offers],
    ['worker', 'worker-holding', contextualGuides.offers],
    ['worker', 'worker-assigned', contextualGuides.jobs],
    ['worker', 'worker-active', contextualGuides.jobs],
    ['worker', 'worker-review', contextualGuides.jobs],
    ['worker', 'worker-earnings', contextualGuides.earnings],
    ['worker', 'worker-payout', contextualGuides.earnings],
  ] as const)('%s section %s shows its guide', (role, sectionId, expected) => {
    expect(sectionGuide(role, sectionId)).toBe(expected);
  });

  test.each([
    ['client', 'help'],
    ['client', 'settings'],
    ['client', 'worker-profile'],
    ['worker', 'requests'],
    ['worker', 'quotes'],
    ['worker', 'help'],
    ['client', ''],
  ] as const)('%s section %j has no guide', (role, sectionId) => {
    expect(sectionGuide(role, sectionId)).toBeNull();
  });

  test('a section never resolves to a guide of the other role', () => {
    const sections = ['requests', 'quotes', 'saved', 'notifications', 'worker-profile', 'worker-areas', 'worker-offers', 'worker-holding', 'worker-assigned', 'worker-earnings', 'worker-payout'];
    for (const section of sections) {
      expect(sectionGuide('client', section)?.ref.role ?? 'client').toBe('client');
      expect(sectionGuide('worker', section)?.ref.role ?? 'worker').toBe('worker');
    }
  });
});
