import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

import { emailCopy, emailMessages, authMessages, phoneMessages, signInCopy } from '@/features/access/auth/auth-messages';
import { WorkflowError, type KaelFailureCode, type WorkflowFailure } from '@/features/shared';
import { contextualGuides, guideChrome, journeyGuides } from '@/features/onboarding/onboarding-guides';
import { onboardingChrome, onboardingSteps } from '@/features/onboarding/onboarding-steps';
import { kaelFailureMessage } from '@/features/horizon/kael-failure-copy';
import { sampleNotifications, helpTopics, sidebarGroups, workerSidebarGroups } from '@/features/horizon/content';
import { sessionFailureMessages } from '@/features/horizon/session-actions';
import { settingsStrings } from '@/features/horizon/settings-strings';
import { intakeMessages } from '@/features/horizon/use-service-intake';
import { workflowMessage } from '@/features/horizon/workflow-messages';
import { privacyVi } from '@/features/horizon/privacy-vi';

const languages = ['vi', 'en'] as const;
const kaelFailureCodes: readonly KaelFailureCode[] = [
  'unauthenticated', 'invalid_request', 'rate_limited', 'busy', 'provider_unavailable', 'provider_error',
  'incomplete_output', 'budget_exhausted', 'approval_invalid', 'consent_required', 'cancelled', 'internal',
];
const forbiddenTerms = /\b(?:Anthropic|DeepSeek|Perplexity|OpenAI|Supabase|Expo|TestFlight|provider|payload|endpoint|JSON|API|token|model|prompt|LLM|backend|webhook|RPC|JWT|HTTP|SDK|SQL|REST|Bearer|sidebar)\b|nhà cung cấp (?:mô hình )?AI|mô hình AI|thanh bên/i;
const forbiddenModeLabels = /\b(?:Ask\s*(?:\/|or|and)\s*Auto|Auto\s*(?:\/|or|and)\s*Ask|Ask\s*:|Auto\s*:)/i;
const uiTextAttributes = new Set([
  'accessibilityHint', 'accessibilityLabel', 'body', 'cancelLabel', 'confirmLabel', 'description', 'detail', 'emptyMessage', 'errorMessage',
  'helperText', 'hint', 'label', 'loadingText', 'message', 'note', 'placeholder', 'summary', 'subtitle', 'title',
]);
const messageCalls = new Set(['onInvalid', 'run', 'setComposerError', 'setDataNotice', 'setError', 'setFailure', 'setNotice']);
const developerDiagnosticFiles = new Set(['developer-pilot-panel.tsx']);
const sourceRoot = path.resolve(__dirname, '..');

function filesIn(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(directory, entry.name);
    return entry.isDirectory() ? filesIn(file) : [file];
  });
}

function copyValues(value: unknown, key = ''): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(item => copyValues(item));
  if (typeof value !== 'object' || value === null) {
    if (typeof value === 'function') {
      if (key === 'profileLabel') return [value('Lan') as string];
      if (key === 'deleteRequestedOn') return [value('14/11/2026') as string];
      if (key === 'resendIn') return [value(30) as string];
      if (key === 'codeSent') return [value('••• 678') as string];
      if (key === 'password_too_short') return [value(8) as string];
      if (key === 'stepOf') return [value(1, 3) as string];
    }
    return [];
  }
  return Object.entries(value).flatMap(([childKey, child]) => copyValues(child, childKey));
}

function expressionCopy(expression: ts.Expression): string[] {
  if (ts.isStringLiteral(expression) || ts.isNoSubstitutionTemplateLiteral(expression)) return [expression.text];
  if (ts.isTemplateExpression(expression)) return [expression.head.text, ...expression.templateSpans.map(span => span.literal.text)];
  return [];
}

function renderedCopy(file: string): string[] {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const values: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isJsxText(node)) {
      const value = node.getText(source).trim();
      if (value !== '') values.push(value);
    }
    if (ts.isJsxAttribute(node) && uiTextAttributes.has(node.name.getText(source)) && node.initializer) {
      if (ts.isStringLiteral(node.initializer)) values.push(node.initializer.text);
      if (ts.isJsxExpression(node.initializer) && node.initializer.expression) values.push(...expressionCopy(node.initializer.expression));
    }
    if (ts.isPropertyAssignment(node) && uiTextAttributes.has(node.name.getText(source))) values.push(...expressionCopy(node.initializer));
    if (ts.isJsxExpression(node) && node.expression && ts.isStringLiteral(node.expression)) values.push(node.expression.text);
    if (ts.isCallExpression(node)) {
      const name = ts.isIdentifier(node.expression) ? node.expression.text : ts.isPropertyAccessExpression(node.expression) ? node.expression.name.text : '';
      if (messageCalls.has(name)) {
        for (const argument of node.arguments) values.push(...expressionCopy(argument));
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return values;
}

function screenCopy(): string[] {
  const roots = [path.join(sourceRoot, 'app'), path.join(sourceRoot, 'features')];
  return roots.flatMap(root => filesIn(root)
    .filter(file => file.endsWith('.tsx') && !file.includes('.test.') && !developerDiagnosticFiles.has(path.basename(file)))
    .flatMap(file => renderedCopy(file)));
}

function copyDataSources(): string[] {
  const names = ['dispatch-copy.ts', 'horizon-preview-demo.ts', 'kael-phase.ts', 'kael-progress.ts', 'request-views.ts', 'service-catalog.ts', 'service-intake.ts', 'session-views.ts', 'use-worker-data.ts', 'worker-jobs.ts', 'worker-payout.ts', 'worker-profile.ts', 'worker-views.ts'];
  return names.flatMap(name => {
    const file = path.join(sourceRoot, 'features', 'horizon', name);
    const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const values: string[] = [];
    const visit = (node: ts.Node) => {
      if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) values.push(node.text);
      if (ts.isTemplateExpression(node)) values.push(node.head.text, ...node.templateSpans.map(span => span.literal.text));
      ts.forEachChild(node, visit);
    };
    visit(source);
    return values;
  });
}

function notificationMigrationCopy(): string[] {
  const migrationRoot = path.resolve(__dirname, '../../../../supabase/migrations');
  return filesIn(migrationRoot).filter(file => file.endsWith('.sql')).flatMap(file => {
    const statements = readFileSync(file, 'utf8').match(/insert\s+into\s+public\.notifications\b[\s\S]*?;/gi) ?? [];
    return statements.flatMap(statement => [...statement.matchAll(/'((?:''|[^'])*)'/g)].map(match => match[1]!.replaceAll("''", "'")));
  });
}

function ordinaryCopy(): string[] {
  const onboarding = languages.flatMap(language => (['client', 'worker'] as const).flatMap(role => onboardingSteps(role, {
    language,
    consentNeeded: true,
    profileIncomplete: true,
    available: new Set(['composer', 'autonomy', 'menu']),
  }).flatMap(step => [step.title, step.body, ...(step.note ? [step.note] : []), step.primary.label, ...step.links.map(link => link.label)])));
  const guides = languages.flatMap(language => [
    ...Object.values(guideChrome(language)).filter((value): value is string => typeof value === 'string'),
    guideChrome(language).stepOf(1, 3),
    guideChrome(language).dialog('x'),
    ...[...Object.values(contextualGuides), ...Object.values(journeyGuides)].flatMap(guide => [
      guide.title[language],
      guide.summary[language],
      ...guide.steps.flatMap(step => [step.copy[language].title, step.copy[language].body, ...(step.copy[language].note ? [step.copy[language].note] : []), ...(step.action ? [step.action.label[language]] : [])]),
    ]),
  ]);
  const workflowFailures: WorkflowFailure[] = ['forbidden', 'stale', 'expired', 'unavailable', 'capacity', 'early', 'invalid', 'rejected', 'unknown'];
  return [
    ...languages.flatMap(language => {
      const settings = settingsStrings(language);
      return [
        ...copyValues(settings),
        settings.profileLabel('Lan'),
        settings.deleteRequestedOn('14/11/2026'),
        onboardingChrome(language).stepOf(1, 3),
      ];
    }),
    ...copyValues(authMessages),
    ...copyValues(emailCopy),
    ...copyValues(emailMessages),
    ...copyValues(phoneMessages),
    ...copyValues(signInCopy),
    ...onboarding,
    ...guides,
    ...copyValues(sampleNotifications),
    ...copyValues(helpTopics),
    ...copyValues(sidebarGroups),
    ...copyValues(workerSidebarGroups),
    ...copyValues(sessionFailureMessages),
    ...copyValues(intakeMessages),
    ...kaelFailureCodes.flatMap(code => languages.map(language => kaelFailureMessage(code, language))),
    ...workflowFailures.map(failure => workflowMessage(new WorkflowError(failure))),
  ];
}

test('ordinary Vietnamese and English UI copy avoids internal technology names and terms', () => {
  const values = [...ordinaryCopy(), ...screenCopy(), ...copyDataSources(), ...notificationMigrationCopy()];
  const offenders = values.filter(value => forbiddenTerms.test(value));
  expect(offenders).toEqual([]);
  expect(values.filter(value => forbiddenModeLabels.test(value))).toEqual([]);
});

test('Kael home screen uses natural Vietnamese copy', () => {
  const values = screenCopy();
  expect(values).toContain('Hôm nay bạn cần\nKael giúp gì?');
  expect(values).toContain('Bạn cần hỗ trợ việc gì trong nhà?');
  expect(values.filter(value => /What would you\s+like to get done|What's on your home today/i.test(value))).toEqual([]);
});

test('the regression matcher catches vendor names, technical terms and internal mode labels', () => {
  expect(forbiddenTerms.test('Anthropic provider')).toBe(true);
  expect(forbiddenTerms.test('The API endpoint is unavailable')).toBe(true);
  expect(forbiddenModeLabels.test('Choose Ask or Auto')).toBe(true);
});

test('Kael consent copy explains the data, recipient, choice, and consequence', () => {
  const vi = settingsStrings('vi');
  const en = settingsStrings('en');
  expect(vi.consentBody.join(' ')).toMatch(/tin nhắn.*thông tin yêu cầu hoặc công việc.*dịch vụ AI bên ngoài/i);
  expect(vi.consentBody.join(' ')).toMatch(/tắt chia sẻ.*Kael sẽ không thể trả lời.*Chính sách quyền riêng tư/i);
  expect(vi.consentNeeded).toMatch(/Tin nhắn chưa được gửi/i);
  expect(en.consentBody.join(' ')).toMatch(/your message.*related request or job details.*external AI service/i);
  expect(en.consentBody.join(' ')).toMatch(/turn sharing off.*Kael cannot reply.*Privacy Policy/i);
  expect(en.consentNeeded).toMatch(/Your message was not sent/i);
});

test('Kael internal errors ask people to check the result before trying again', () => {
  expect(kaelFailureMessage('internal', 'vi')).toMatch(/chưa xác nhận được kết quả.*kiểm tra yêu cầu, báo giá hoặc công việc.*trước khi thử lại/i);
  expect(kaelFailureMessage('internal', 'en')).toMatch(/could not confirm the result.*check the related request, quote, or job before trying again/i);
});

test('the Privacy Policy retains the AI service disclosure and publication gap', () => {
  const section = privacyVi.sections.find(item => item.heading.startsWith('6.'));
  expect(section).toBeDefined();
  const disclosure = section!.paragraphs.join(' ');
  expect(disclosure).toContain('Anthropic');
  expect(disclosure).toContain('DeepSeek');
  expect(disclosure).toContain('Perplexity');
  expect(disclosure).toMatch(/loại dữ liệu.*mục đích.*địa điểm xử lý/i);
  expect(disclosure).toContain('Chờ xác minh');
});
