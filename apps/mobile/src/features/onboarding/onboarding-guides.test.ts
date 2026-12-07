import { readFileSync } from 'node:fs';
import path from 'node:path';

import {
  contextualGuides,
  guideActionTargets,
  guideChrome,
  journeyGuideIds,
  journeyGuides,
  sectionGuide,
  stepCopy,
  stepStatus,
  defaultCapabilities,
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

  test('welcome tours are per role and gated by the role baseline', () => {
    expect(welcomeGuides.client).toMatchObject({ role: 'client', id: 'welcome', version: 1, gated: true });
    expect(welcomeGuides.worker).toMatchObject({ role: 'worker', id: 'welcome', version: 1, gated: true });
  });

  test('every automatic guide is gated and the replay-only journeys are not', () => {
    for (const guide of Object.values(contextualGuides)) expect(guide.ref.gated).toBe(true);
    for (const guide of Object.values(journeyGuides)) expect(guide.ref.gated).toBe(false);
    for (const guide of everyGuide) expect(guide.ref.version).toBeGreaterThanOrEqual(1);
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
  test('every guide is complete in both languages', () => {
    const incomplete: string[] = [];
    for (const guide of everyGuide) {
      const key = guideKey(guide.ref);
      try {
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
      } catch (error) {
        incomplete.push(`${key}: ${(error as Error).message.split('\n')[0]}`);
      }
    }
    expect(incomplete).toEqual([]);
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
  const find = (guide: GuideDefinition, id: string) => guide.steps.find(step => step.id === id)!;
  const on = { deposit: true, payout: true };

  test('with nothing switched on, the payment-dependent steps are upcoming and the rest are active', () => {
    for (const id of ['deposit']) expect(stepStatus(find(journeyGuides.client, id), defaultCapabilities)).toBe('upcoming');
    for (const id of ['hold', 'earnings']) expect(stepStatus(find(journeyGuides.worker, id), defaultCapabilities)).toBe('active');
    expect(stepStatus(find(journeyGuides.worker, 'payout'), defaultCapabilities)).toBe('unconfirmed');
    for (const guide of everyGuide) {
      for (const step of guide.steps.filter(item => item.capability === undefined)) expect(stepStatus(step, defaultCapabilities)).toBe('active');
    }
  });

  test('the status follows the capability rather than the step', () => {
    expect(stepStatus(find(journeyGuides.client, 'deposit'), on)).toBe('active');
    expect(stepStatus(find(journeyGuides.worker, 'payout'), { ...defaultCapabilities, payout: true })).toBe('active');
    expect(stepStatus(find(journeyGuides.worker, 'payout'), { ...defaultCapabilities, deposit: true })).toBe('unconfirmed');
    expect(stepStatus(find(journeyGuides.worker, 'payout'), { ...defaultCapabilities, payout: false })).toBe('upcoming');
    expect(stepCopy(find(journeyGuides.worker, 'payout'), 'vi', defaultCapabilities)).toEqual(find(journeyGuides.worker, 'payout').copy.vi);
    expect(stepStatus(find(journeyGuides.worker, 'earnings'), defaultCapabilities)).toBe('active');
  });

  test('every gated step carries its own wording for when the capability is on', () => {
    const gated = everyGuide.flatMap(guide => guide.steps.filter(step => step.capability !== undefined));
    expect([...new Set(gated.map(step => `${step.capability}:${step.id}`))].sort()).toEqual(['deposit:deposit', 'payout:payout']);
    for (const step of gated) {
      expect(step.readyCopy).toBeDefined();
      for (const language of languages) {
        expect(stepCopy(step, language, on)).toBe(step.readyCopy![language]);
        expect(stepCopy(step, language, defaultCapabilities)).toBe(step.copy[language]);
        expect(step.readyCopy![language].body).not.toBe(step.copy[language].body);
      }
    }
  });

  test('the deposit wording distinguishes unavailable QR payment from verified payment status', () => {
    const deposit = find(journeyGuides.client, 'deposit');
    const earnings = find(journeyGuides.worker, 'earnings');
    expect(deposit.copy.en.body).toMatch(/QR code is coming soon/i);
    expect(earnings.copy.en.body).toMatch(/does not confirm payment/i);
    expect(deposit.readyCopy!.en.body).not.toMatch(/coming soon|does not take/i);
    expect(earnings.capability).toBeUndefined();
  });

  test('the available wording still makes no payment promise', () => {
    for (const guide of everyGuide) {
      for (const step of guide.steps) {
        if (step.readyCopy === undefined) continue;
        for (const language of languages) for (const claim of forbiddenClaims) expect(step.readyCopy[language].body).not.toMatch(claim);
      }
    }
  });

  test('the Kael limits step is informational and is never labelled upcoming', () => {
    expect(find(journeyGuides.kael, 'limits').capability).toBeUndefined();
    expect(stepStatus(find(journeyGuides.kael, 'limits'), defaultCapabilities)).toBe('active');
  });

  test('the Kael guide does not promise that Kael accepts jobs on its own', () => {
    for (const step of journeyGuides.kael.steps) {
      for (const language of languages) {
        const text = `${step.copy[language].title} ${step.copy[language].body} ${step.copy[language].note ?? ''}`;
        expect(text).not.toMatch(/tự nhận việc|accepts jobs for you|automatically accepts|will accept jobs/i);
      }
    }
  });
});

describe('capability defaults match the gates the app really has', () => {
  const features = path.resolve(__dirname, '..');
  const source = (file: string) => readFileSync(path.join(features, file), 'utf8');

  test('only the known gates are off by default and the per-account gate is unconfirmed', () => {
    expect(defaultCapabilities).toEqual({ deposit: false, payout: null });
    expect(Object.keys(defaultCapabilities).sort()).toEqual(['deposit', 'payout']);
  });

  test('deposit stays upcoming while both deposit screens still render the coming-soon notice', () => {
    expect(source('horizon/requests-screen.tsx')).toContain('<DepositComingSoon audience="customer"');
    expect(source('horizon/worker-jobs-screen.tsx')).toContain('<DepositComingSoon audience="worker"');
  });

  test('earnings directs the worker to the settlement state without asserting a payment outcome', () => {
    expect(source('horizon/worker-earnings-screen.tsx')).toMatch(/title: 'Xác nhận thanh toán'.*state: 'Xem quyết toán', done: false/);
  });

  test('the payout wording never promises a withdrawal the app cannot start yet', () => {
    const payout = journeyGuides.worker.steps.find(step => step.id === 'payout')!;
    expect(source('horizon/worker-earnings-screen.tsx')).toContain('disabled label="Rút về ngân hàng"');
    expect(payout.readyCopy!.vi.body).not.toMatch(/Bạn có thể yêu cầu rút/);
    expect(payout.readyCopy!.en.body).not.toMatch(/You can request a withdrawal/);
    expect(payout.readyCopy!.vi.body).toContain('chưa mở');
    expect(payout.readyCopy!.en.body).toContain('not open');
  });

  test('payout follows the per-account payoutEnabled gate that the earnings screen itself uses', () => {
    expect(source('horizon/worker-earnings-screen.tsx')).toContain('item.payoutEnabled');
        expect(source('horizon/use-guide-capabilities.ts')).toContain('item.payoutEnabled');
    expect(source('horizon/worker-sections.tsx')).not.toContain('WithGuide');
    expect(source('horizon/customer-sections.tsx')).toContain('useGuideCapabilities');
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
  test('every section resolves to its own guide and sections without guides resolve to none', () => {
    const guided = [
      ['client', 'requests', contextualGuides.requests],
      ['client', 'quotes', contextualGuides.quotes],
      ['client', 'saved', contextualGuides.saved],
      ['worker', 'worker-profile', contextualGuides.readiness],
      ['worker', 'worker-areas', contextualGuides.readiness],
      ['worker', 'worker-offers', contextualGuides.offers],
      ['worker', 'worker-holding', contextualGuides.offers],
      ['worker', 'worker-assigned', contextualGuides.jobs],
      ['worker', 'worker-active', contextualGuides.jobs],
      ['worker', 'worker-review', contextualGuides.jobs],
      ['worker', 'worker-earnings', contextualGuides.earnings],
      ['worker', 'worker-payout', contextualGuides.earnings],
    ] as const;
    const unguided = [
      ['client', 'help'],
      ['client', 'settings'],
      ['client', 'notifications'],
      ['client', 'worker-profile'],
      ['worker', 'requests'],
      ['worker', 'quotes'],
      ['worker', 'help'],
      ['client', ''],
    ] as const;
    const wrong = [
      ...guided.filter(([role, sectionId, expected]) => sectionGuide(role, sectionId) !== expected).map(([role, sectionId]) => `${role} ${sectionId} lost its guide`),
      ...unguided.filter(([role, sectionId]) => sectionGuide(role, sectionId) !== null).map(([role, sectionId]) => `${role} ${JSON.stringify(sectionId)} gained a guide`),
    ];
    expect(wrong).toEqual([]);
  });

  test('a section never resolves to a guide of the other role', () => {
    const sections = ['requests', 'quotes', 'saved', 'notifications', 'worker-profile', 'worker-areas', 'worker-offers', 'worker-holding', 'worker-assigned', 'worker-earnings', 'worker-payout'];
    for (const section of sections) {
      expect(sectionGuide('client', section)?.ref.role ?? 'client').toBe('client');
      expect(sectionGuide('worker', section)?.ref.role ?? 'worker').toBe('worker');
    }
  });
});
