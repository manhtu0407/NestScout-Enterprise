import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, renameSync, realpathSync, truncateSync } from 'node:fs';
import { crc32, deflateRawSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { root } from './tool-path.mjs';
import { gitEnvironment } from './git-environment.mjs';
import { verifySuiteGitIsolation } from './git-isolation-fixture.mjs';
import { git, repositoryFiles, blobByteLimit } from './repository-files.mjs';
const claudeSettings = JSON.parse(readFileSync(path.join(root, '.claude/settings.json'), 'utf8'));
const settingsText = overrides => JSON.stringify({ ...claudeSettings, ...overrides }) + '\n';
import { checkPath, checkAttribution, checkHygiene, sourceComments, hasCommentGrammar } from './check-hygiene.mjs';
import { inspectArtifact, artifactLimits } from './inspect-artifact.mjs';
import { scanStaged } from './scan-staged.mjs';
import { checkBranch, checkMessage, checkMetadata, checkPullRequest, checkCommitRange, checkPush, checkRemote, metadataRange } from './check-metadata.mjs';
import { validateOriginUrls, validateRepositoryIdentity } from './verify-repository.mjs';

verifySuiteGitIsolation();

test('repository identity requires the public repository and authorized admin account', () => {
  const repo = { id: 1432052547, full_name: 'manhtu0407/NestScout-Enterprise', private: false, default_branch: 'main', permissions: { admin: true } };
  const user = { login: 'manhtu0407' };
  assert.doesNotThrow(() => validateRepositoryIdentity(repo, user));
  for (const change of [{ id: 1 }, { full_name: 'other/repo' }, { private: true }, { default_branch: 'other' }]) {
    assert.throws(() => validateRepositoryIdentity({ ...repo, ...change }, user), /identity, visibility, or default branch/);
  }
  assert.throws(() => validateRepositoryIdentity(repo, { login: 'other' }), /Unexpected account/);
  assert.throws(() => validateRepositoryIdentity({ ...repo, permissions: { admin: false } }, user), /missing admin permission/);
  assert.throws(() => validateRepositoryIdentity({ ...repo, permissions: undefined }, user), /missing admin permission/);
  assert.doesNotThrow(() => validateOriginUrls(['https://github.com/manhtu0407/NestScout-Enterprise.git', 'git@github.com:manhtu0407/NestScout-Enterprise.git']));
  assert.throws(() => validateOriginUrls(['https://github.com/manhtu0407/NestScout-Enterprise.git', 'https://github.com/other/repo.git']), /Unexpected origin URL/);
});

const languagePolicy = JSON.parse(readFileSync(path.join(root, 'scripts/language-policy.json'), 'utf8'));
const nativeManifestNames = Object.entries(languagePolicy.manifests)
  .filter(([, language]) => ['rust', 'python', 'go'].includes(language))
  .map(([name]) => name).sort();

const directory = mkdtempSync(path.join(tmpdir(), 'nestscout-hygiene-'));
after(() => {
  assert.equal(path.dirname(realpathSync(directory)), realpathSync(tmpdir()));
  rmSync(directory, { recursive: true });
});
function fixture() {
  const repository = mkdtempSync(path.join(directory, 'repository-'));
  const run = args => git(repository, args);
  const write = (file, text) => {
    mkdirSync(path.dirname(path.join(repository, file)), { recursive: true });
    writeFileSync(path.join(repository, file), text);
  };
  run(['init', '--quiet', '--initial-branch=main']);
  run(['config', 'user.name', 'Fixture']);
  run(['config', 'user.email', 'fixture@example.invalid']);
  write('.gitignore', '.cache/\ncoverage/\nnode_modules/\n*.log\n');
  write('package.json', '{}\n');
  write('.codex/config.toml', '[mcp_servers.fixture]\ncommand = "node"\n');
  write('.claude/settings.json', settingsText({}));
  write('scripts/example.mjs', 'export const valid = true;\n');
  run(['add', '.']);
  run(['commit', '--quiet', '-m', 'chore: establish fixture']);
  run(['update-ref', 'refs/remotes/origin/main', 'HEAD']);
  run(['switch', '--quiet', '-c', 'codex/hygiene-fixture']);
  return { repository, run, write };
}

function pdfFixture({ info = '/Title (Interface contract) /Author (Example Contributor)', extra = [], trailer = '' } = {}) {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [] /Count 0 >>', `<< ${info} >>`, ...extra];
  let text = '%PDF-1.4\n';
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(text, 'latin1'));
    text += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = Buffer.byteLength(text, 'latin1');
  text += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) text += `${String(offset).padStart(10, '0')} 00000 n \n`;
  text += `trailer\n<< /Size ${offsets.length} /Root 1 0 R /Info 3 0 R ${trailer} >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(text, 'latin1');
}

function zipFixture(entries, comment = '') {
  const localParts = [], centralParts = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name), localName = Buffer.from(entry.localName ?? entry.name);
    const bytes = Buffer.from(entry.body ?? ''), method = entry.method ?? 8, flags = entry.flags ?? 0x800;
    const payload = entry.payload ?? (method === 8 ? deflateRawSync(bytes) : bytes);
    const size = entry.size ?? bytes.length, crc = entry.crc ?? crc32(bytes);
    const local = Buffer.alloc(30), central = Buffer.alloc(46);
    const extra = entry.extra ?? Buffer.alloc(0);
    local.writeUInt32LE(0x04034b50); local.writeUInt16LE(20, 4); local.writeUInt16LE(flags, 6); local.writeUInt16LE(method, 8);
    if (!(flags & 8)) { local.writeUInt32LE(crc, 14); local.writeUInt32LE(payload.length, 18); local.writeUInt32LE(size, 22); }
    local.writeUInt16LE(localName.length, 26); local.writeUInt16LE(extra.length, 28);
    const descriptor = flags & 8 ? Buffer.alloc(16) : Buffer.alloc(0);
    if (flags & 8) { descriptor.writeUInt32LE(0x08074b50); descriptor.writeUInt32LE(crc, 4); descriptor.writeUInt32LE(payload.length, 8); descriptor.writeUInt32LE(size, 12); }
    central.writeUInt32LE(0x02014b50); central.writeUInt16LE(0x0314, 4); central.writeUInt16LE(20, 6);
    central.writeUInt16LE(flags, 8); central.writeUInt16LE(method, 10); central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(payload.length, 20); central.writeUInt32LE(size, 24); central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(extra.length, 30); central.writeUInt32LE(((entry.mode ?? 0x8000) << 16) >>> 0, 38); central.writeUInt32LE(offset, 42);
    localParts.push(local, localName, extra, payload, descriptor); centralParts.push(central, name, extra);
    offset += local.length + localName.length + extra.length + payload.length + descriptor.length;
  }
  const central = Buffer.concat(centralParts), end = Buffer.alloc(22), note = Buffer.from(comment);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(central.length, 12); end.writeUInt32LE(offset, 16); end.writeUInt16LE(note.length, 20);
  return Buffer.concat([...localParts, central, end, note]);
}

function checkArtifact(file, content) {
  for (const record of inspectArtifact(file, content)) checkAttribution(record.metadata ? record.text : sourceComments(record.file, record.text), record.file);
}

test('existing naming categories and exact required/generated/legal filenames pass', () => {
  for (const file of ['AGENTS.md', 'README.md', 'ROOM.md', 'ARCHITECTURE.md', 'LICENSE', 'AUTHORS', 'CONTRIBUTORS.md',
    '.github/PULL_REQUEST_TEMPLATE.md', '.github/ISSUE_TEMPLATE/feature.yml', '.github/workflows/ci.yml',
    'scripts/check-tools.mjs', 'scripts/check-hygiene.test.mjs', 'scripts/supabase-mcp.integration.test.mjs',
    'scripts/tools.json', 'docs/architecture.md', 'docs/tool-library/index.md', 'docs/release-governance.md',
    'supabase/database.types.ts', 'supabase/config.toml', 'supabase/supabase.lock',
    'supabase/migrations/20261025090000_add_example.sql', 'supabase/tests/database/security.test.sql',
    'supabase/functions/send-sms-hook/index.ts', 'supabase/functions/send-sms-hook/webhook.ts',
    'services/kael-core/README.md', 'apps/admin/LICENSE', '.cursor/mcp.json', '.claude-plugin/marketplace.json', '.agents/skills/example/SKILL.md', '.claude/skills/example/SKILL.md',
    '.agents/skills/example/references/adoption-review.md', '.claude/skills/example/references/adoption-review.md']) {
    assert.doesNotThrow(() => checkPath(file), file);
  }
});

test('hygiene recognizes native-language names and comment grammars independently of admission', () => {
  const backendPaths = languagePolicy.kaelBackend.paths;
  const sourceFiles = [
    'src/agent_core.rs', 'src/__init__.py', 'src/__main__.py', 'src/agent_core.py', 'src/agent_core.pyi', 'src/agent_core.pyw',
    'src/agent_core.go', 'src/agent_core_test.go', 'internal/planner.go',
  ];
  const manifests = [
    'Cargo.toml', 'Cargo.lock', 'rust-toolchain', 'rust-toolchain.toml', 'requirements.txt', 'pyproject.toml',
    'Pipfile', 'poetry.lock', 'uv.lock', '.python-version', 'go.mod', 'go.sum',
  ];
  assert.deepEqual([...manifests].sort(), nativeManifestNames);
  for (const backendPath of backendPaths) {
    for (const relative of sourceFiles) assert.doesNotThrow(() => checkPath(`${backendPath}${relative}`), `${backendPath}${relative}`);
    for (const manifest of manifests) {
      assert.doesNotThrow(() => checkPath(`${backendPath}${manifest}`), `${backendPath}${manifest}`);
      assert.equal(hasCommentGrammar(`${backendPath}${manifest}`), true, `${backendPath}${manifest}`);
    }
  }
  for (const file of [
    'services/other/src/agent_core.rs', 'services/other/pyproject.toml', 'supabase/functions/send-sms-hook/handler.go',
    'supabase/functions/send-sms-hook/go.mod', 'apps/mobile/src/features/access/requirements.txt',
    'services/kael-core/src/AgentCore.rs', 'services/kael-core/src/agent-core.rs',
    'services/kael-core/src/agent_core.js', 'supabase/functions/kael/internal/BadName.py',
  ]) assert.throws(() => checkPath(file), /No approved naming convention|Disposable document\/source name/, file);
});

test('exactly one container recipe is approved and every other Dockerfile path fails', () => {
  assert.doesNotThrow(() => checkPath('services/kael-core/durable/Dockerfile'));
  assert.equal(hasCommentGrammar('services/kael-core/durable/Dockerfile'), true);
  for (const file of ['Dockerfile', 'services/kael-core/Dockerfile', 'services/kael-core/durable/src/Dockerfile',
    'services/kael-core/durable/dockerfile', 'services/kael-core/durable/Dockerfile.prod', 'services/kael-core/durable/Dockerfile.dev',
    'services/other/Dockerfile', 'apps/mobile/Dockerfile', 'scripts/Dockerfile', 'supabase/Dockerfile',
    'services/kael-core/durable/.dockerignore', 'services/kael-core/durable/docker-compose.yml']) {
    assert.throws(() => checkPath(file), /No approved naming convention/, file);
  }
});

test('unknown architecture, case variants, scratch names, archives and unsafe paths fail', () => {
  for (const file of ['room.md', 'architecture.md', 'Room.md', 'Architecture.md', 'Scripts/tool.mjs', 'scripts/CheckTools.mjs', 'scripts/check_tools.mjs', 'docs/New Guide.md',
    '.github/workflows/CI.yml', 'supabase/migrations/001_example.sql', 'scripts/example.js', 'src/App.tsx',
    'docs/REPORT.md', 'docs/plan-feature.md', 'docs/notes.md', 'report.zip', 'docs/design.PDF',
    'docs/setup-evidence.md', 'docs/qa-run-results.md', 'docs/feature-acceptance.md', 'docs/tool-library/new-tool.md', 'docs/nested/README.md', 'module/README.md', 'apps/mobile/README.md', 'supabase/NOTICE', 'services/finance/AUTHORS', 'apps/admin/CONTRIBUTORS.md', 'docs/guide.txt', 'docs/audit-2026-12.html',
    'scripts/../example.mjs', '/scripts/example.mjs', 'scripts\\example.mjs', 'docs/bad\nname.md',
    'node_modules/example/index.js', 'dist/index.mjs', '.claude/settings.local.json', '.claude-plugin/plugin.json', '.claude-plugin/marketplace.JSON', '.cursor/rules/competing.mdc', '.cursor/MCP.json']) {
    assert.throws(() => checkPath(file), undefined, file);
  }
  for (const root of ['.agents', '.claude']) {
    for (const resource of ['references/Guide.md', 'references/guide.txt', 'references/nested/guide.md',
      'references/.env', 'references/AGENTS.md', 'references/CLAUDE.md', 'references/report.md', 'references/acceptance-results.md', 'references/run-log.md', 'references/results.md', 'references/summary.md', 'references/verdict.md', 'references/pass-record.md',
      'references/../guide.md', 'scripts/run.mjs', 'scripts/run.test.mjs', 'assets/template.md', 'assets/tool.exe']) {
      assert.throws(() => checkPath(`${root}/skills/example/${resource}`), undefined, resource);
    }
  }
});
test('approved Expo application, Kael boundary and empty process paths pass', () => {
  for (const file of ['apps/mobile/package.json', 'apps/mobile/app.json', 'apps/mobile/eas.json', 'apps/mobile/tsconfig.json',
    'apps/mobile/eslint.config.mjs', 'apps/mobile/.env.example',
    'apps/mobile/src/app/_layout.tsx', 'apps/mobile/src/app/index.tsx', 'apps/mobile/src/app/(guest)/explore.tsx',
    'apps/mobile/src/app/(auth)/phone.tsx', 'apps/mobile/src/lib/config.ts', 'apps/mobile/src/lib/config.test.ts',
    'apps/mobile/src/theme/palette.ts', 'apps/mobile/src/features/access/index.ts',
    'apps/mobile/src/features/access/state/access-provider.tsx', 'apps/mobile/src/features/access/state/access-provider.test.tsx',
    'apps/mobile/src/testing/navigation.test.tsx', 'services/kael-core/README.md', 'services/kael-core/src/runtime.ts',
    'services/kael-core/src/model-gateway.ts', 'supabase/functions/kael/index.ts', 'docs/processes/.gitkeep']) {
    assert.doesNotThrow(() => checkPath(file), file);
  }
});
test('unapproved application, native, service and process paths still fail', () => {
  for (const file of ['apps/mobile/src/app/navigation.test.tsx', 'apps/mobile/src/app/helper.ts', 'apps/mobile/src/app/Explore.tsx',
    'apps/mobile/src/app/(guest)/Explore.tsx', 'apps/mobile/src/App.tsx', 'apps/mobile/src/features/Access/index.ts',
    'apps/mobile/src/features/access/Foo.tsx', 'apps/mobile/src/features/access/report.ts', 'apps/mobile/src/features/(group)/x.ts',
    'apps/mobile/src/(guest)/_layout.tsx', 'apps/mobile/src/lib/script.js', 'apps/mobile/src/lib/types.d.ts',
    'apps/mobile/assets/icon.png', 'apps/mobile/babel.config.js', 'apps/mobile/metro.config.js', 'apps/mobile/package-lock.json', 'apps/mobile/eas.local.json',
    'apps/mobile/.env', 'apps/mobile/.env.local', 'apps/mobile/ios/Podfile', 'apps/mobile/android/build.gradle',
    'apps/api/index.ts', 'packages/shared/index.ts', 'services/kael-core/server.ts', 'services/kael-core/package.json',
    'services/kael-core/agent.mjs', 'services/kael-core/src/Runtime.ts', 'services/kael-core/src/nested/runtime.ts',
    'services/kael-core/src/runtime.js', 'services/kael-core/src/runtime.test.ts', 'services/kael-core/src/runtime.d.ts', 'services/kael-core/src/package.json',
    'services/kael-core/tsconfig.json', 'services/other/src/runtime.ts', 'services/kael-core/src/notes.ts', 'process.bpmn', 'docs/order.bpmn',
    'supabase/functions/SendSms/index.ts', 'supabase/functions/send-sms-hook/Index.ts', 'supabase/functions/send-sms-hook/nested/index.ts',
    'supabase/functions/send-sms-hook/index.js', 'supabase/functions/index.ts', 'supabase/functions/send-sms-hook/deno.json']) {
    assert.throws(() => checkPath(file), /No approved naming convention|Disposable document\/source name/, file);
  }
  for (const file of ['docs/processes/order.bpmn', 'docs/processes/README.md', 'docs/processes/flow.md',
    'docs/processes/booking/.gitkeep', 'docs/processes/.gitkeep.md']) {
    assert.throws(() => checkPath(file), /docs\/processes must contain only an empty \.gitkeep/, file);
  }
});

test('the Admin workspace owns its Next application and TypeScript client paths', () => {
  for (const file of ['apps/admin/next.config.ts', 'apps/admin/src/app/page.tsx', 'apps/admin/src/components/tallie/dashboard.css',
    'apps/admin/src/lib/environment.test.ts']) assert.doesNotThrow(() => checkPath(file));
  for (const file of ['apps/admin/package-lock.json', 'apps/admin/src/app/page.js', 'apps/admin/src/lib/client.js',
    'apps/admin/src/server/database.ts', 'apps/admin/src/lib/Client.ts']) assert.throws(() => checkPath(file));
});
test('the process folder marker must be empty in working files and staged blobs', () => {
  const { repository, write, run } = fixture();
  write('docs/processes/.gitkeep', '');
  assert.doesNotThrow(() => checkHygiene(repository));
  run(['add', '--', 'docs/processes/.gitkeep']);
  assert.doesNotThrow(() => checkHygiene(repository));
  write('docs/processes/.gitkeep', '\n');
  assert.throws(() => checkHygiene(repository), /exactly 0 bytes: working/);
  run(['add', '--', 'docs/processes/.gitkeep']);
  write('docs/processes/.gitkeep', '');
  assert.throws(() => checkHygiene(repository), /exactly 0 bytes: index/);
  run(['rm', '--cached', '--force', '--', 'docs/processes/.gitkeep']);
  write('docs/processes/order.bpmn', '<definitions/>\n');
  assert.throws(() => checkHygiene(repository), /docs\/processes must contain only/);
});
test('application source comments receive the same attribution checks', () => {
  const { repository, write } = fixture();
  write('apps/mobile/src/lib/example.ts', 'export const text = "Generated with Claude Code";\n// Keep the key public-only.\n');
  assert.doesNotThrow(() => checkHygiene(repository));
  write('apps/mobile/src/lib/example.ts', '// Generated with Claude Code\nexport const value = 1;\n');
  assert.throws(() => checkHygiene(repository), /Unapproved AI attribution/);
});

test('only the owner-approved logo path accepts the byte-preserved source image', () => {
  const { repository, write, run } = fixture();
  const file = 'docs/assets/nestscout-horizon-logo-light.png';
  write(file, readFileSync(path.join(root, file)));
  assert.doesNotThrow(() => checkHygiene(repository));
  run(['add', '--', file]);
  assert.doesNotThrow(() => checkHygiene(repository));
  for (const name of ['docs/assets/other.png', 'docs/assets/NestScout-horizon-logo-light.png',
    'docs/assets/nestscout-horizon-logo-light.jpg', 'docs/assets/nestscout-horizon-logo-light.png.exe']) {
    assert.throws(() => checkPath(name), /No approved naming convention/);
  }
});

test('logo tampering is rejected in working files and staged blobs even after deletion', () => {
  const { repository, write, run } = fixture();
  const file = 'docs/assets/nestscout-horizon-logo-light.png';
  const valid = readFileSync(path.join(root, file));
  write(file, valid);
  run(['add', '--', file]);
  const changed = Buffer.from(valid);
  changed[changed.length - 1] ^= 1;
  write(file, changed);
  assert.throws(() => checkHygiene(repository), /logo checksum mismatch: working/);
  run(['add', '--', file]);
  write(file, valid);
  assert.throws(() => checkHygiene(repository), /logo checksum mismatch: index/);
  rmSync(path.join(repository, file));
  assert.throws(() => checkHygiene(repository), /logo checksum mismatch: index/);
  run(['rm', '--cached', '--', file]);
  assert.doesNotThrow(() => checkHygiene(repository));
});

test('real technical comments, factual people, API contracts and provenance pass', () => {
  for (const text of ['// Keep the lock until the asynchronous callback settles.',
    '/* The caller must approve this SQL before execution. */', '/** @returns {Promise<void>} */',
    '// Copyright 2026 Example Corporation. All rights reserved.',
    'Co-Authored-By: Claude Shannon <claude@example.invalid>', 'Signed-off-by: Example Contributor <person@example.invalid>',
    'Use Claude Code with attribution disabled.', 'The OpenAI source defines the configuration key.',
    'Do not add AI signatures or fabricated roles.', 'A test verifies that generated attribution is rejected.']) {
    assert.doesNotThrow(() => checkAttribution(text, 'fixture'), text);
  }
});
for (const signature of ['// Generated with Claude Code', '/* Written by Codex */', '# POWERED BY CHATGPT',
  '<!-- Generated with [Claude Code](https://claude.com/claude-code) -->',
  '🤖 Generated with [Claude Code](https://claude.com/claude-code)',
  'Co-Authored-By: Claude <noreply@anthropic.com>', 'co-authored-by: CODEX <noreply@openai.com>',
  'Signed-off-by: Claude Opus 4.6 <noreply@anthropic.com>', 'Claude-Session: https://claude.ai/example',
  'Codex: Founder', 'Claude Code is the Co-Founder', 'Owner: AI assistant', 'Maintainer: Codex',
  'As an AI assistant, I implemented this.', 'G\u200benerated with C\u200blAude Code', 'Ｇｅｎｅｒａｔｅｄ with Codex']) {
  test(`reject explicit attribution signature ${JSON.stringify(signature)}`, () => {
    assert.throws(() => checkAttribution(signature, 'fixture'), /Unapproved AI attribution/);
  });
}
test('working, staged, renamed and committed source comments are checked without scanning string fixtures', () => {
  const { repository, write, run } = fixture();
  write('scripts/example.mjs', 'const fixture = "Generated with Claude Code";\n// Preserve a lock across awaits.\n');
  run(['add', '.']);
  assert.doesNotThrow(() => checkHygiene(repository));
  write('scripts/example.mjs', 'export const valid = true; // Generated with Codex\n');
  assert.throws(() => checkHygiene(repository), /Unapproved AI attribution/);
  run(['add', '.']);
  write('scripts/example.mjs', 'export const valid = true;\n');
  assert.throws(() => checkHygiene(repository), /Unapproved AI attribution/);
  run(['mv', 'scripts/example.mjs', 'scripts/renamed.mjs']);
  assert.throws(() => checkHygiene(repository), /Unapproved AI attribution/);
  run(['commit', '--quiet', '-m', 'test: retain invalid staged fixture']);
  rmSync(path.join(repository, 'scripts/renamed.mjs'));
  assert.throws(() => checkHygiene(repository), /Unapproved AI attribution/);
  run(['rm', '--cached', 'scripts/renamed.mjs']);
  assert.doesNotThrow(() => checkHygiene(repository));
});
test('untracked documents, comment blocks and post-code comments are checked', () => {
  const { repository, write } = fixture();
  for (const content of ['/*\n * Generated with Claude Code\n */\nexport const x = 1;\n',
    'const x = 1; /* Generated with Codex */\n', '// Generated with Claude Code\n',
    'export function f() { /* Written by Codex */ return 1; }\n']) {
    write('scripts/probe.mjs', content);
    assert.throws(() => checkHygiene(repository), /Unapproved AI attribution/);
  }
  rmSync(path.join(repository, 'scripts/probe.mjs'));
  write('docs/operations.md', '# Probe\n\nGenerated with Claude Code\n');
  assert.throws(() => checkHygiene(repository), /Unapproved AI attribution/);
});
test('ignored narrative files and archives are rejected while ignored data and tool caches pass', () => {
  const { repository, write } = fixture();
  write('.gitignore', '.cache/\nnotes-out/\nout/\ndist/\n.expo/\ngraphify-out/\napps/mobile/ios/\n.claude/worktrees/\n*.log\n');
  for (const file of ['.cache/data.json', '.cache/tools/example/README.md', '.cache/tools/example/LICENSE.txt', 'build.log', 'out/index.html', 'out/index.txt', 'out/404.html',
    'apps/mobile/.expo/README.md', 'graphify-out/GRAPH_REPORT.md', 'apps/mobile/ios/Pods/Example/README.md', '.claude/worktrees/other/docs/report.md']) {
    write(file, '{}\n');
    assert.doesNotThrow(() => checkHygiene(repository), file);
  }
  for (const file of ['.cache/run-summary.md', '.cache/evidence/acceptance-result.txt', 'notes-out/pass-record.html', 'notes-out/handoff.txt', '.cache/results.html', '.cache/run-log.txt', '.cache/bundle.tgz', 'dist/acceptance.md', 'out/findings.md', 'out/audit-2026.html', '.cache/evidence/bundle.zip', 'out/summary.pdf']) {
    write(file, 'PASS\n');
    assert.throws(() => checkHygiene(repository), undefined, file);
    rmSync(path.join(repository, file));
  }
});
test('forced staging cannot add ignored paths or hide bad filenames by deleting their working copy', () => {
  const { repository, run, write } = fixture();
  for (const file of ['.cache/hidden.json', 'coverage/hidden.json', 'node_modules/example/index.mjs', 'docs/REPORT.md']) {
    write(file, '{}\n');
    run(['add', '--force', '--', file]);
    rmSync(path.join(repository, file));
    assert.throws(() => checkHygiene(repository));
    run(['rm', '--cached', '--', file]);
  }
  assert.doesNotThrow(() => checkHygiene(repository));
});
test('case-only working rename, index symlinks and unresolved entries fail', () => {
  const { repository, run } = fixture();
  const source = path.join(repository, 'scripts/example.mjs');
  renameSync(source, `${source}.tmp`);
  renameSync(`${source}.tmp`, path.join(repository, 'scripts/Example.mjs'));
  assert.throws(() => checkHygiene(repository), /case|naming convention/i);
  renameSync(path.join(repository, 'scripts/Example.mjs'), source);
  const blob = run(['rev-parse', ':scripts/example.mjs']).trim();
  run(['update-index', '--cacheinfo', `120000,${blob},scripts/example.mjs`]);
  assert.throws(() => checkHygiene(repository), /regular resolved index/);
  run(['update-index', '--cacheinfo', `100644,${blob},scripts/example.mjs`]);
  run(['update-index', '--force-remove', 'scripts/example.mjs']);
  git(repository, ['update-index', '--index-info'], { input: `100644 ${blob} 1\tscripts/example.mjs\n100644 ${blob} 2\tscripts/example.mjs\n` });
  assert.throws(() => checkHygiene(repository), /regular resolved index/);
});
test('attribution configuration must exist and be disabled in both index and working tree', () => {
  for (const [file, invalid] of [['.codex/config.toml', 'commit_attribution = "Codex"\n'],
    ['.claude/settings.json', settingsText({ attribution: { commit: '', pr: 'promotional text', sessionUrl: false } })],
    ['.claude/settings.json', settingsText({ attribution: { commit: '', pr: '', sessionUrl: true } })]]) {
    const { repository, run, write } = fixture();
    const valid = readFileSync(path.join(repository, file));
    write(file, invalid);
    assert.throws(() => checkHygiene(repository), /attribution/);
    run(['add', file]);
    write(file, valid);
    assert.throws(() => checkHygiene(repository), /attribution/);
    run(['add', file]);
    assert.doesNotThrow(() => checkHygiene(repository));
    run(['rm', '--cached', file]);
    assert.throws(() => checkHygiene(repository), /Missing index attribution/);
  }
});
test('permanent artifacts require matching index and working manifests, hash and provenance', () => {
  const { repository, run, write } = fixture();
  const content = pdfFixture();
  const item = { path: 'docs/artifacts/interface-contract.pdf', purpose: 'Reviewable interface contract', source: 'Owner supplied specification', sha256: createHash('sha256').update(content).digest('hex') };
  write(item.path, content);
  assert.throws(() => checkHygiene(repository), /Unregistered permanent artifact/);
  write('package.json', JSON.stringify({ repositoryHygiene: { artifacts: [item] } }));
  assert.doesNotThrow(() => checkHygiene(repository));
  run(['add', '.']);
  assert.doesNotThrow(() => checkHygiene(repository));
  write(item.path, 'modified\n');
  assert.throws(() => checkHygiene(repository), /mismatched working artifact/);
  write(item.path, content);
  write('package.json', JSON.stringify({ repositoryHygiene: { artifacts: [{ ...item, purpose: '' }] } }));
  assert.throws(() => checkHygiene(repository), /purpose and source/);
  write('package.json', JSON.stringify({ repositoryHygiene: { artifacts: [item, item] } }));
  assert.throws(() => checkHygiene(repository), /unique path/);
  write('package.json', JSON.stringify({ repositoryHygiene: { artifacts: [item] } }));
  write(item.path, 'staged corruption\n');
  run(['add', item.path]);
  write(item.path, content);
  assert.throws(() => checkHygiene(repository), /mismatched index artifact/);
});
test('registered ZIPs, supported legacy empty Codex setting and useful comments pass', () => {
  const { repository, run, write } = fixture();
  const content = Buffer.from([0x50, 0x4b, 0x05, 0x06, ...new Array(18).fill(0)]);
  const item = { path: 'docs/artifacts/reference-input.zip', purpose: 'Durable reference input', source: 'Owner supplied fixture', sha256: createHash('sha256').update(content).digest('hex') };
  write(item.path, content);
  write('package.json', JSON.stringify({ repositoryHygiene: { artifacts: [item] } }));
  write('.codex/config.toml', 'commit_attribution = ""\n[mcp_servers.fixture]\ncommand = "node"\n');
  write('scripts/example.mjs', '/** @returns {boolean} Whether the caller holds the lock. */\nexport const valid = true;\n// Preserve the lock across awaits to avoid a race.\n');
  run(['add', '.']);
  assert.doesNotThrow(() => checkHygiene(repository));
  write('.claude/settings.json', settingsText({ attribution: false }));
  run(['add', '.claude/settings.json']);
  assert.doesNotThrow(() => checkHygiene(repository));
});
test('Claude Code must run the shared commit and push hooks for every shell tool, and a weakened command is rejected', () => {
  const { PreToolUse } = claudeSettings.hooks;
  const packageScripts = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).scripts;
  assert.deepEqual(PreToolUse.map(group => group.matcher), ['Bash', 'PowerShell']);
  for (const hook of PreToolUse.flatMap(group => group.hooks)) {
    for (const [, name] of hook.command.matchAll(/npm run ([\w:-]+)/g)) assert.ok(packageScripts[name], `${name} is not a package script`);
    for (const [, name] of hook.command.matchAll(/sh (\.githooks\/[\w-]+)/g)) assert.ok(existsSync(path.join(root, name)), `${name} is missing`);
    assert.doesNotMatch(hook.command, /--pre-push/, 'the Git pre-push hook needs remote arguments and ref lines that Claude Code does not supply');
    if (hook.if.endsWith('(git push *)')) assert.match(hook.command, /test -z "\$\(git status --porcelain\)"/, 'the push gate must treat untracked files as a dirty tree');
  }
  const weakened = (tool, condition, change) => ({ hooks: { PreToolUse: PreToolUse.map(group => (group.matcher !== tool ? group
    : { ...group, hooks: group.hooks.map(hook => (hook.if === condition ? { ...hook, ...change } : hook)) })) } });
  for (const [overrides, expected] of [[{ hooks: {} }, /shared gate before Bash\(git commit/],
    [weakened('Bash', 'Bash(git push *)', { command: 'npm run check || true' }), /shared gate before Bash\(git push/],
    [weakened('Bash', 'Bash(git push *)', { timeout: 30 }), /shared gate before Bash\(git push/],
    [weakened('Bash', 'Bash(git commit *)', { command: 'true' }), /shared gate before Bash\(git commit/],
    [weakened('PowerShell', 'PowerShell(git push *)', { command: 'true' }), /shared gate before PowerShell\(git push/],
    [weakened('PowerShell', 'PowerShell(git commit *)', { timeout: 1 }), /shared gate before PowerShell\(git commit/],
    [{ hooks: { PreToolUse: PreToolUse.filter(group => group.matcher === 'Bash') } }, /shared gate before PowerShell\(git commit/],
    [{ disableAllHooks: false }, /disableAllHooks/], [{ disableAllHooks: true }, /disableAllHooks/]]) {
    const { repository, run, write } = fixture();
    write('.claude/settings.json', settingsText(overrides));
    run(['add', '.claude/settings.json']);
    assert.throws(() => checkHygiene(repository), expected);
  }
});
test('invalid UTF-8, NUL content and malformed JavaScript fail transparently', () => {
  const { repository, write } = fixture();
  for (const content of [Buffer.from([0xff]), Buffer.from('export const a = "\0";'), 'export const = ;\n']) {
    write('scripts/example.mjs', content);
    assert.throws(() => checkHygiene(repository));
  }
});
test('TypeScript AST comments cover inline, type-only, multiline, declaration and JSX contexts', () => {
  for (const file of ['input.ts', 'input.mts', 'input.cts', 'input.d.ts', 'input.d.mts', 'input.d.cts', 'input.tsx']) {
    for (const text of ['type Value = string; // Generated with Codex\n',
      'type Value = { x: string /* Generated with Claude Code */ };\n',
      'type Value = {\n /*\n * Maintainer: Codex\n */\n x: string;\n};\n',
      'declare function f(value: /* Written by Codex */ string): void;\n']) {
      assert.throws(() => checkAttribution(sourceComments(file, text), file), /Unapproved AI attribution/, `${file}: ${text}`);
    }
    const valid = 'type Value = "Generated with Codex";\n' +
      'declare const value: { field: string /* Retain the old field for wire compatibility. */ };\n' +
      '/** @returns A lock token; release it after the asynchronous callback settles. */\n' +
      'declare function acquire(): string;\n';
    assert.doesNotThrow(() => checkAttribution(sourceComments(file, valid), file));
  }
  for (const text of ['const x: string = `literal // Generated with Codex`;\n',
    'const x = /[/*]Generated with Codex/;\n', 'const x = `prefix ${1 /* Keep ordering across retries. */} // Generated with Codex`;\n',
    'const view = <span>// Generated with Codex</span>;\n']) {
    assert.doesNotThrow(() => checkAttribution(sourceComments('input.tsx', text), 'fixture'));
  }
  assert.throws(() => sourceComments('input.ts', 'type Value = { broken: ; };'), /Invalid TypeScript/);
});
test('TypeScript staged comments cannot hide behind clean working files or renames', () => {
  const { repository, run, write } = fixture();
  write('supabase/database.types.ts', 'export type Value = string; // Generated with Codex\n');
  run(['add', '.']);
  write('supabase/database.types.ts', 'export type Value = string; // Preserve the wire contract.\n');
  assert.throws(() => checkHygiene(repository), /Unapproved AI attribution/);
  run(['add', '.']);
  assert.doesNotThrow(() => checkHygiene(repository));
  write('supabase/database.types.ts', 'export type Value = { x: string /* Generated with Codex */ };\n');
  assert.throws(() => checkHygiene(repository), /Unapproved AI attribution/);
});
test('PDF metadata accepts factual authors, escaped strings, Unicode and indirect text without rewriting bytes', () => {
  const unicode = Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from('Hợp đồng', 'utf16le').swap16()]).toString('hex');
  for (const content of [pdfFixture(), pdfFixture({ info: `/Title <${unicode}> /Author (Claude Shannon)` }),
    pdfFixture({ info: '/Title 4 0 R /Author (Example \\(Contributor\\)) /Creator (Codex) /Producer (Claude Code)', extra: ['(Interface contract)'] }),
    pdfFixture({ extra: [`<< /Length ${Buffer.byteLength('/Author (Codex) in text')} >>\nstream\n/Author (Codex) in text\nendstream`] })]) {
    const original = Buffer.from(content);
    assert.doesNotThrow(() => checkArtifact('input.pdf', content));
    assert.deepEqual(content, original);
  }
});
test('PDF Title/Author signatures cannot hide in escapes, hex, references, alternate case or author lists', () => {
  const unicode = Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from('Codex', 'utf16le').swap16()]).toString('hex');
  for (const options of [{ info: '/Title (Generated with Codex)' }, { info: '/Author (Claude Code)' },
    { info: '/A#75thor (Co\\144ex)' }, { info: `/Author <${unicode}>` },
    { info: '/Title 4 0 R', extra: ['(Generated with Claude Code)'] },
    { info: '/author (Example Contributor; Codex)' }, { info: '/Author (Claude   Code)' }]) {
    assert.throws(() => checkArtifact('input.pdf', pdfFixture(options)), /Unapproved AI attribution/);
  }
});
test('PDF unsupported metadata features and malformed structures fail closed', () => {
  for (const content of [Buffer.from('%PDF-1.7\nfixture\n'), pdfFixture({ trailer: '/Encrypt 4 0 R' }),
    pdfFixture({ extra: ['<< /Type /Metadata /Subtype /XML /Length 0 >>\nstream\n\nendstream'] }),
    pdfFixture({ extra: ['<< /Type /ObjStm >>'] }), pdfFixture({ info: '/Author 4 0 R', extra: ['4 0 R'] }),
    pdfFixture({ info: '/Author (A) /Author (B)' }), pdfFixture({ info: '/Author <81>' }),
    pdfFixture({ trailer: '/Prev 0' }), pdfFixture({ extra: ['<< /Length 4 0 R >>\nstream\ntext\nendstream'] })]) {
    assert.throws(() => checkArtifact('input.pdf', content), /Artifact inspection blocked/);
  }
  const broken = pdfFixture().toString('latin1').replace(/(xref\n0 4\n0000000000 65535 f \n)\d{10}/, (_, prefix) => `${prefix}0000000001`);
  assert.throws(() => checkArtifact('input.pdf', Buffer.from(broken, 'latin1')), /Artifact inspection blocked/);
});
test('ZIP stored/deflated/data-descriptor entries inspect comments and contents while preserving legitimate strings', () => {
  for (const entry of [{ name: 'reference.md', body: '# Reference\n\nPreserve the wire contract.\n', method: 0 },
    { name: 'module/input.ts', body: 'export type Value = "Generated with Codex"; /* Keep wire compatibility. */\n' },
    { name: 'input.mjs', body: 'const fixture = "Generated with Codex";\n', flags: 0x808 },
    { name: 'contract.pdf', body: pdfFixture() }]) {
    const content = zipFixture([entry]);
    const original = Buffer.from(content);
    assert.doesNotThrow(() => checkArtifact('input.zip', content));
    assert.deepEqual(content, original);
  }
  assert.doesNotThrow(() => checkArtifact('input.zip', zipFixture([{ name: 'module/', mode: 0x4000 }, { name: 'module/input.txt', body: 'Reference\n', extra: Buffer.from([0x55, 0x54, 5, 0, 1, 0, 0, 0, 0]) }])));
  assert.doesNotThrow(() => checkArtifact('input.zip', zipFixture([{ name: 'LICENSE', body: 'Copyright 2026 Example Corporation.\n' },
    { name: 'coverage.test.mjs', body: 'export const value = true;\n' }, { name: 'src/coverage/index.ts', body: 'export type Value = string;\n' }])));
  for (const content of [zipFixture([{ name: 'reference.md', body: 'Generated with Codex\n' }]),
    zipFixture([{ name: 'input.ts', body: 'export type Value = string; // Generated with Codex\n' }]),
    zipFixture([{ name: 'contract.pdf', body: pdfFixture({ info: '/Author (Codex)' }) }]),
    zipFixture([], 'Generated with Claude Code')]) assert.throws(() => checkArtifact('input.zip', content), /Unapproved AI attribution/);
});
test('ZIP traversal, aliases, local header mismatches, symlinks, encryption, CRC and expansion failures reject', () => {
  for (const name of ['../outside.txt', '/outside.txt', 'C:/outside.txt', 'a\\b.txt', 'a/../b.txt', '.git/config.txt',
    'a/NUL.txt', 'a./b.txt', 'a//b.txt', 'a\0b.txt']) assert.throws(() => checkArtifact('input.zip', zipFixture([{ name }])));
  for (const entries of [[{ name: 'A.txt' }, { name: 'a.txt' }], [{ name: 'a.txt' }, { name: 'a.txt/b.txt' }],
    [{ name: 'a.txt/b.txt' }, { name: 'a.txt' }], [{ name: 'a.txt', localName: '../b.txt' }],
    [{ name: 'a.txt', mode: 0xa000 }], [{ name: 'a.txt', mode: 0x4000 }], [{ name: 'a.txt', flags: 0x801 }], [{ name: 'a.txt', method: 99 }],
    [{ name: 'a.txt', body: 'x', crc: 0 }], [{ name: 'a.txt', body: 'x', size: 2 }],
    [{ name: 'a.txt', size: artifactLimits.entryBytes + 1 }], [{ name: 'a.zip', body: zipFixture([]) }],
    [{ name: 'image.png', body: Buffer.from([137, 80, 78, 71]) }], [{ name: 'a.txt', body: Buffer.from([255]) }],
    [{ name: 'a.txt', extra: Buffer.from([0x75, 0x70, 0, 0]) }],
    [{ name: 'a.txt', body: 'x', payload: Buffer.concat([deflateRawSync(Buffer.from('x')), Buffer.from('hidden')]) }]]) {
    assert.throws(() => checkArtifact('input.zip', zipFixture(entries)), /Artifact inspection blocked/);
  }
  assert.throws(() => checkArtifact('input.zip', zipFixture([{ name: 'misleading.txt', body: pdfFixture({ info: '/Author (Codex)' }) }])), /misleading extension/);
  assert.throws(() => inspectArtifact('input.zip', zipFixture(new Array(artifactLimits.entries + 1).fill({ name: 'a.txt' }))), /Artifact inspection blocked/);
  const expansion = zipFixture(Array.from({ length: 5 }, (_, index) => ({ name: `${index}.txt`, body: Buffer.alloc(artifactLimits.entryBytes, 65) })));
  assert.throws(() => inspectArtifact('input.zip', expansion), /expansion limit/);
});
test('PDF/ZIP staged metadata and contents are validated independently of restored working artifacts', () => {
  for (const [file, good, bad] of [['docs/artifacts/input.pdf', pdfFixture(), pdfFixture({ info: '/Author (Codex)' })],
    ['docs/artifacts/input.zip', zipFixture([{ name: 'input.txt', body: 'Technical reference\n' }]), zipFixture([{ name: 'input.txt', body: 'Generated with Codex\n' }])]]) {
    const { repository, run, write } = fixture();
    const manifest = bytes => JSON.stringify({ repositoryHygiene: { artifacts: [{ path: file, purpose: 'Durable reference input', source: 'Owner fixture', sha256: createHash('sha256').update(bytes).digest('hex') }] } });
    write(file, bad); write('package.json', manifest(bad)); run(['add', '.']);
    write(file, good); write('package.json', manifest(good));
    assert.throws(() => checkHygiene(repository), /Unapproved AI attribution/);
    run(['add', '.']); assert.doesNotThrow(() => checkHygiene(repository));
    write(file, bad); write('package.json', manifest(bad));
    assert.throws(() => checkHygiene(repository), /Unapproved AI attribution/);
  }
});
test('PDF/ZIP signatures cannot be renamed into ordinary repository documentation', () => {
  const { repository, write } = fixture();
  write('docs/operations.md', pdfFixture());
  assert.throws(() => checkHygiene(repository), /requires its registered artifact extension/);
  write('docs/operations.md', zipFixture([]));
  assert.throws(() => checkHygiene(repository), /requires its registered artifact extension/);
});
test('Git batch reads preserve duplicate/binary blobs and reject oversized staged and working files', () => {
  const { repository, run, write } = fixture();
  const content = Buffer.from([10, 0, 255, 13, 10]);
  write('scripts/first.json', content); write('scripts/second.json', content); run(['add', '.']);
  for (const file of ['scripts/first.json', 'scripts/second.json']) {
    const record = repositoryFiles(repository).find(item => item.file === file && item.state === 'index');
    assert.deepEqual(record.content, content);
  }
  truncateSync(path.join(repository, 'scripts/first.json'), blobByteLimit + 1);
  assert.throws(() => repositoryFiles(repository), /exceeds 32 MiB/);
  run(['add', 'scripts/first.json']); write('scripts/first.json', content);
  assert.throws(() => repositoryFiles(repository), /exceeds 32 MiB/);
});
test('the staged secret scanner rejects compressed ZIP contents with a clean working archive and redacted output', () => {
  const { repository, run, write } = fixture();
  const token = ['gh', 'p_', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'].join('');
  assert.match(token, /^ghp_[A-Za-z0-9]{36}$/);
  const file = 'docs/artifacts/input.zip';
  write(file, zipFixture([{ name: 'reference.txt', body: `token=${token}\n` }]));
  run(['add', '.']);
  write(file, zipFixture([{ name: 'reference.txt', body: 'Technical reference\n' }]));
  assert.throws(() => scanStaged(repository, 'pipe'), error => error.status === 1 && !(String(error.stdout) + String(error.stderr)).includes(token));
});
test('Git batch inspection rejects aggregate index and working snapshots above 128 MiB', () => {
  const { repository, run, write } = fixture();
  for (let index = 0; index < 5; index++) {
    const file = `scripts/large-${index}.json`;
    write(file, Buffer.from([index]));
    truncateSync(path.join(repository, file), 28 * 1024 * 1024);
  }
  assert.throws(() => repositoryFiles(repository), /working snapshot exceeds 128 MiB/);
  run(['add', '.']);
  for (let index = 0; index < 5; index++) write(`scripts/large-${index}.json`, '{}\n');
  assert.throws(() => repositoryFiles(repository), /index snapshot exceeds 128 MiB/);
});
test('branch rules accept declared conventions and isolate the authenticated automation exception', () => {
  for (const branch of ['feat/12-add-guard', 'fix/1-index', 'docs/2-guide', 'chore/3-tools', 'codex/hygiene', 'claude/hygiene']) assert.doesNotThrow(() => checkBranch(branch));
  assert.doesNotThrow(() => checkBranch('main', { allowMain: true }));
  for (const branch of ['', 'main', 'Codex/hygiene', 'codex/Bad_Name', 'feat/no-issue', 'dependabot/github_actions/actions/checkout-7.0.1']) assert.throws(() => checkBranch(branch));
  assert.doesNotThrow(() => checkBranch('dependabot/github_actions/actions/checkout-7.0.1', { automation: true }));
});
test('commit messages retain human trailers, reverts, merges and technical discussion', () => {
  for (const message of ['fix: validate staged content\n\nCo-Authored-By: Example Contributor <person@example.invalid>\nSigned-off-by: Person <person@example.invalid>',
    'docs: explain Claude Code attribution settings', 'ci(checks): validate metadata', 'feat!: change contract',
    `Revert "chore: add a guard"\n\nThis reverts commit ${'a'.repeat(40)}.`]) assert.doesNotThrow(() => checkMessage(message));
  assert.doesNotThrow(() => checkMessage("Merge branch 'main' into codex/hygiene", { merge: true }));
  assert.doesNotThrow(() => checkMessage('Bump actions/checkout from 6 to 7', { automation: true }));
  for (const message of ['update stuff', 'chore: good\n\nCo-authored-by: Codex <noreply@openai.com>',
    'chore: good [skip ci]', 'chore: good [CI SKIP]', 'chore: good\n\nskip-checks: true',
    'chore: good\n\nMaintainer: Claude Code', 'chore: good\n\nCo-Authored-By:\n Codex <noreply@openai.com>',
    'chore: hidden\u200btext', 'chore: Generated with Codex CLI', 'Bump actions/checkout from 6 to 7',
    "Merge branch 'main' into codex/hygiene"]) assert.throws(() => checkMessage(message));
});

test('a Release-Note that app users should not read is refused in commits and PR bodies', () => {
  const written = 'feat: add stickers\n\nRelease-Note: Thêm sticker Kael';
  const leaked = 'fix: gate release evidence\n\nRelease-Note: Siết kiểm tra Intl trên Hermes';
  assert.doesNotThrow(() => checkMessage(written));
  assert.doesNotThrow(() => checkMessage('chore: tidy\n\nRelease-Note: none'));
  assert.throws(() => checkMessage(leaked), /Start a Release-Note with/);
  const event = pullRequest();
  event.pull_request.body += '\n\nRelease-Note: Cải thiện backend';
  assert.throws(() => checkPullRequest(event), /cannot say "backend"/);
  const bot = dependabotPullRequest('Release-Note: upstream changelog\n\nCloses #12');
  assert.doesNotThrow(() => checkPullRequest(bot));
});

function pullRequest(base = 'a'.repeat(40), head = 'b'.repeat(40)) {
  const repo = { id: 1432052547, full_name: 'manhtu0407/NestScout-Enterprise' };
  return { repository: repo, pull_request: { title: 'chore: enforce hygiene', body: 'Closes #12\n\nChecks pass.',
    user: { login: 'example', type: 'User' }, base: { repo, ref: 'main', sha: base },
    head: { repo, ref: 'codex/hygiene', sha: head }, merged: false, merge_commit_sha: null } };
}
test('PR metadata rejects signatures, wrong targets, missing Issues and spoofed bot exemptions', () => {
  assert.doesNotThrow(() => checkPullRequest(pullRequest()));
  for (const mutate of [event => { event.repository.id = 1; }, event => { event.pull_request.base.ref = 'other'; },
    event => { event.pull_request.title = 'update'; }, event => { event.pull_request.body = 'Closes #<!-- issue -->'; },
    event => { event.pull_request.body += '\nGenerated with Claude Code'; },
    event => { event.pull_request.head.ref = 'Codex/Bad'; }, event => { event.pull_request.head.sha = 'invalid'; },
    event => { event.pull_request.head.ref = 'dependabot/github_actions/actions/checkout-7.0.1'; }]) {
    const event = pullRequest();
    mutate(event);
    assert.throws(() => checkPullRequest(event));
  }
  const bot = pullRequest();
  bot.pull_request.user = { login: 'dependabot[bot]', type: 'Bot' };
  bot.pull_request.head.ref = 'dependabot/github_actions/actions/checkout-7.0.1';
  bot.pull_request.title = 'Bump actions/checkout from 6 to 7';
  bot.pull_request.body = 'Dependency update';
  assert.doesNotThrow(() => checkPullRequest(bot));
  bot.pull_request.head.repo = { id: 1 };
  assert.throws(() => checkPullRequest(bot));
});
function dependabotPullRequest(body = 'Sourced from [react](https://example.invalid).\n\n[//]: # (dependabot-automerge-start)') {
  const event = pullRequest();
  event.pull_request.user = { login: 'dependabot[bot]', type: 'Bot' };
  event.pull_request.head.ref = 'dependabot/npm_and_yarn/react-dom-19.3.1';
  event.pull_request.title = 'chore(deps): bump react-dom from 19.3.0 to 19.3.1';
  event.pull_request.body = body;
  return event;
}
test('verified Dependabot PR bodies accept anti-mention U+200B only directly after @', () => {
  const body = 'Release notes by <code>@​unstubbable</code> and <code>@​eps1lon</code>.\n\nCloses #12';
  assert.doesNotThrow(() => checkPullRequest(dependabotPullRequest(body)));
  assert.doesNotThrow(() => checkPullRequest(dependabotPullRequest(`${body}\n\nSee @​dependabot.`)));
});
test('U+200B anti-mention relaxation rejects forged identities, malformed metadata and prohibited characters', () => {
  const body = 'Release notes by @​unstubbable.';
  const human = pullRequest();
  human.pull_request.body = `Closes #12\n\nThanks @​person.`;
  assert.throws(() => checkPullRequest(human), /Invisible\/control characters/);
  const forgedType = dependabotPullRequest(body);
  forgedType.pull_request.user.type = 'User';
  assert.throws(() => checkPullRequest(forgedType));
  const forgedFork = dependabotPullRequest(body);
  forgedFork.pull_request.head.repo = { id: 1 };
  assert.throws(() => checkPullRequest(forgedFork));
  const forgedBranch = dependabotPullRequest(body);
  forgedBranch.pull_request.head.ref = 'codex/dependency-bump';
  assert.throws(() => checkPullRequest(forgedBranch));
  for (const malformed of ['Release notes​ by @​unstubbable.', 'Release notes by @​​unstubbable.',
    'Release notes by @​unstubbable.‮', 'Release notes by @​unstubbable.\n\nGenerated with Claude Code']) {
    assert.throws(() => checkPullRequest(dependabotPullRequest(malformed)));
  }
  const titled = dependabotPullRequest(body);
  titled.pull_request.title = 'chore(deps): bump react-dom​ from 19.3.0 to 19.3.1';
  assert.throws(() => checkPullRequest(titled));
});
test('all new commits are inspected, including a hidden intermediate signature', () => {
  const { repository, run } = fixture();
  run(['commit', '--quiet', '--allow-empty', '-m', 'chore: invalid intermediate', '-m', 'Co-Authored-By: Codex <noreply@openai.com>']);
  run(['commit', '--quiet', '--allow-empty', '-m', 'chore: clean tip']);
  assert.throws(() => checkCommitRange(repository, 'origin/main', 'HEAD'), /Unapproved AI attribution/);
  assert.throws(() => checkMetadata(repository, {}), /Unapproved AI attribution/);
});
test('exact historical Dependabot author metadata permits dependency titles without exempting signatures', () => {
  const { repository, run } = fixture();
  const author = 'dependabot[bot] <49699333+dependabot[bot]@users.noreply.github.com>';
  run(['commit', '--quiet', '--allow-empty', '--author', author, '-m', 'Bump actions/checkout from 6 to 7']);
  assert.doesNotThrow(() => checkCommitRange(repository, 'origin/main', 'HEAD'));
  run(['commit', '--quiet', '--allow-empty', '--author', author, '-m', 'Bump actions/checkout from 7 to 8', '-m', 'Generated with Claude Code']);
  assert.throws(() => checkCommitRange(repository, 'origin/main', 'HEAD'), /Unapproved AI attribution/);
});
test('a squash already on main is left to the release job, not refused for its combined notes', () => {
  const { repository, run } = fixture();
  const base = run(['rev-parse', 'HEAD']).trim();
  const notes = ['ảnh', 'mã', 'sticker', 'ghim'].map(item => `Release-Note: Thêm ${item}`).join('\n');
  run(['commit', '--quiet', '--allow-empty', '-m', 'feat: squashed branch', '-m', notes]);
  const head = run(['rev-parse', 'HEAD']).trim();
  assert.throws(() => checkMetadata(repository, {}), /at most 3 Release-Note/);
  const file = path.join(directory, 'published-event.json');
  writeFileSync(file, JSON.stringify({ repository: pullRequest(base, head).repository, ref: 'refs/heads/main', before: base, after: head }));
  assert.doesNotThrow(() => checkMetadata(repository, { GITHUB_EVENT_PATH: file, GITHUB_EVENT_NAME: 'push' }));
});

test('real Git event ranges, metadata edits, wrong revisions and pre-push ref targets are validated', () => {
  const { repository, run, write } = fixture();
  const base = run(['rev-parse', 'HEAD']).trim();
  run(['commit', '--quiet', '--allow-empty', '-m', 'chore: valid candidate']);
  const head = run(['rev-parse', 'HEAD']).trim();
  assert.doesNotThrow(() => checkMetadata(repository, {}));
  const file = path.join(directory, 'event.json');
  const event = pullRequest(base, head);
  writeFileSync(file, JSON.stringify(event));
  const environment = { GITHUB_EVENT_PATH: file, GITHUB_EVENT_NAME: 'pull_request' };
  assert.doesNotThrow(() => checkMetadata(repository, environment));
  event.pull_request.body += '\nCo-Authored-By: Claude <noreply@anthropic.com>';
  writeFileSync(file, JSON.stringify(event));
  assert.throws(() => checkMetadata(repository, environment), /Unapproved AI attribution/);
  writeFileSync(file, JSON.stringify({ repository: event.repository, ref: 'refs/heads/main', before: base, after: head }));
  assert.doesNotThrow(() => checkMetadata(repository, { ...environment, GITHUB_EVENT_NAME: 'push' }));
  writeFileSync(file, JSON.stringify({ repository: event.repository, ref: 'refs/heads/main', before: base, after: 'a'.repeat(40) }));
  assert.throws(() => checkMetadata(repository, { ...environment, GITHUB_EVENT_NAME: 'push' }));
  const ref = 'refs/heads/codex/hygiene-fixture';
  assert.doesNotThrow(() => checkPush(repository, `${ref} ${head} ${ref} ${'0'.repeat(40)}\n`));
  for (const line of [`${ref} ${head} refs/heads/main ${base}`, `${ref} ${base} ${ref} ${base}`,
    `refs/heads/other ${head} refs/heads/other ${base}`, `${ref} ${head} refs/heads/Codex/bad ${base}`]) assert.throws(() => checkPush(repository, line));
  write('scripts/example.mjs', 'export const valid = true;\n');
});
test('actual optional commit-msg hook accepts human metadata and rejects an AI trailer', () => {
  const message = path.join(directory, 'commit-message');
  for (const [text, expected] of [['chore: verify hook\n', 0], ['Run local cleanup regression within integration suite\n', 1], ['chore: verify hook\n\nCo-Authored-By: Codex <noreply@openai.com>\n', 1]]) {
    writeFileSync(message, text);
    const result = spawnSync('git', ['-c', 'core.hooksPath=.githooks', 'hook', 'run', 'commit-msg', '--', message], { cwd: root, env: gitEnvironment(), encoding: 'utf8' });
    assert.equal(result.status, expected, result.stderr);
  }
});

const acceptedRemote = ['origin', 'https://github.com/manhtu0407/NestScout-Enterprise.git'];
function pushFixture() {
  const context = fixture();
  context.run(['commit', '--quiet', '--allow-empty', '-m', 'chore: valid candidate']);
  const head = context.run(['rev-parse', 'HEAD']).trim();
  const ref = 'refs/heads/codex/hygiene-fixture';
  return { ...context, head, line: `${ref} ${head} ${ref} ${'0'.repeat(40)}\n` };
}

test('pre-push accepts only the origin remote of this repository, by name and exact URL', () => {
  const { repository, line } = pushFixture();
  for (const url of ['https://github.com/manhtu0407/NestScout-Enterprise.git', 'https://github.com/manhtu0407/NestScout-Enterprise',
    'git@github.com:manhtu0407/NestScout-Enterprise.git']) {
    assert.doesNotThrow(() => checkPush(repository, line, ['origin', url]), url);
  }
  for (const remote of [['upstream', acceptedRemote[1]], ['origin', 'https://github.com/other/NestScout-Enterprise.git'],
    ['origin', 'https://github.com/manhtu0407/NestScout-Enterprise-fork.git'], ['origin', `${acceptedRemote[1]}/`],
    ['origin', 'http://github.com/manhtu0407/NestScout-Enterprise.git'], [acceptedRemote[1], acceptedRemote[1]], ['origin'], []]) {
    assert.throws(() => checkPush(repository, line, remote), /Push target must be the origin remote/, JSON.stringify(remote));
  }
  assert.throws(() => checkRemote(), /Push target must be the origin remote/);
});

test('pre-push refuses staged or unstaged tracked changes that local checks would not describe, but not untracked files', () => {
  const { repository, run, write, line } = pushFixture();
  write('scripts/untracked.mjs', 'export const untracked = true;\n');
  assert.doesNotThrow(() => checkPush(repository, line, acceptedRemote));
  write('scripts/example.mjs', 'export const valid = false;\n');
  assert.throws(() => checkPush(repository, line, acceptedRemote), /Tracked changes exist/);
  run(['add', '--', 'scripts/example.mjs']);
  assert.throws(() => checkPush(repository, line, acceptedRemote), /Tracked changes exist/);
  write('scripts/example.mjs', 'export const valid = true;\n');
  run(['add', '--', 'scripts/example.mjs']);
  assert.doesNotThrow(() => checkPush(repository, line, acceptedRemote));
});

test('metadata ranges expose the exact local and hosted revisions that the quality gates inspect', () => {
  const { repository, run } = fixture();
  assert.deepEqual(metadataRange(repository, {}), { base: 'refs/remotes/origin/main', head: 'HEAD' });
  const base = run(['rev-parse', 'HEAD']).trim();
  run(['commit', '--quiet', '--allow-empty', '-m', 'chore: valid candidate']);
  const head = run(['rev-parse', 'HEAD']).trim();
  const file = path.join(directory, 'range-event.json');
  const event = pullRequest(base, head);
  writeFileSync(file, JSON.stringify(event));
  assert.deepEqual(metadataRange(repository, { GITHUB_EVENT_PATH: file, GITHUB_EVENT_NAME: 'pull_request' }), { base, head, mergeCommit: null, merged: false, automation: false });
  writeFileSync(file, JSON.stringify({ repository: event.repository, ref: 'refs/heads/main', before: base, after: head }));
  assert.deepEqual(metadataRange(repository, { GITHUB_EVENT_PATH: file, GITHUB_EVENT_NAME: 'push' }), { base: base, head });
  assert.throws(() => metadataRange(repository, { GITHUB_EVENT_PATH: file, GITHUB_EVENT_NAME: 'schedule' }), /Unsupported metadata event/);
  run(['update-ref', '-d', 'refs/remotes/origin/main']);
  assert.throws(() => metadataRange(repository, {}));
});

test('metadata accepts squash ancestry only for a verified merged PR with an identical tree', () => {
  const { repository, run, write } = fixture();
  const base = run(['rev-parse', 'HEAD']).trim();
  write('scripts/squash-fixture.mjs', 'export const value = true;\n');
  run(['add', 'scripts/squash-fixture.mjs']);
  run(['commit', '--quiet', '-m', 'chore: valid candidate']);
  const head = run(['rev-parse', 'HEAD']).trim();
  const merge = run(['commit-tree', `${head}^{tree}`, '-p', base, '-m', 'chore: squash candidate']).trim();
  run(['update-ref', 'HEAD', merge]);
  const event = pullRequest(base, head);
  event.pull_request.merged = true;
  event.pull_request.merge_commit_sha = merge;
  const file = path.join(directory, 'squash-event.json');
  writeFileSync(file, JSON.stringify(event));
  assert.deepEqual(metadataRange(repository, { GITHUB_EVENT_PATH: file, GITHUB_EVENT_NAME: 'pull_request' }), {
    base, head, mergeCommit: merge, merged: true, automation: false,
  });
  event.pull_request.merge_commit_sha = null;
  writeFileSync(file, JSON.stringify(event));
  assert.throws(() => metadataRange(repository, { GITHUB_EVENT_PATH: file, GITHUB_EVENT_NAME: 'pull_request' }), /Missing merged PR commit SHA/);
  event.pull_request.merge_commit_sha = base;
  writeFileSync(file, JSON.stringify(event));
  assert.throws(() => metadataRange(repository, { GITHUB_EVENT_PATH: file, GITHUB_EVENT_NAME: 'pull_request' }), /tree does not match/);
  event.pull_request.merged = false;
  event.pull_request.merge_commit_sha = null;
  writeFileSync(file, JSON.stringify(event));
  assert.throws(() => metadataRange(repository, { GITHUB_EVENT_PATH: file, GITHUB_EVENT_NAME: 'pull_request' }));
});

test('mobile assets require semantic names and approved feature locations', () => {
  for (const file of ['apps/mobile/assets/horizon/kael-orb.png', 'apps/mobile/assets/welcome/background.jpg', 'apps/mobile/assets/horizon/intro-transition.json', 'apps/mobile/assets/sidebar/icon.webp', 'apps/mobile/assets/horizon/3d-preview.png', 'apps/mobile/assets/horizon/kael-researching.mp4', 'apps/mobile/assets/horizon/kael-model.glb']) {
    assert.doesNotThrow(() => checkPath(file), file);
  }
  for (const file of ['apps/mobile/assets/horizon/orb-v7.png', 'apps/mobile/assets/horizon/orb@2x.png', 'apps/mobile/assets/horizon/orb-final.png', 'apps/mobile/assets/horizon/new-orb.png', 'apps/mobile/assets/horizon/orb-20261029.png', 'apps/mobile/assets/horizon/orb.svg', 'apps/mobile/assets/horizon/kael-model.gltf', 'apps/mobile/assets/horizon/kael-model-v2.glb', 'apps/mobile/assets/kael-model.glb', 'apps/mobile/assets/orb.png', 'apps/mobile/assets/horizon/../orb.png', 'apps/mobile/other/horizon/orb.png']) {
    assert.throws(() => checkPath(file), undefined, file);
  }
});

test('mobile image signatures and asset name collisions are checked in working and staged files', () => {
  const { repository, write, run } = fixture();
  const png = 'apps/mobile/assets/horizon/kael-orb.png';
  const valid = readFileSync(path.join(root, 'docs/assets/nestscout-horizon-logo-light.png'));
  write(png, valid);
  assert.doesNotThrow(() => checkHygiene(repository));
  run(['add', '--', png]);
  write(png, 'not an image');
  assert.throws(() => checkHygiene(repository), /Invalid mobile image content: working/);
  run(['add', '--', png]);
  write(png, valid);
  assert.throws(() => checkHygiene(repository), /Invalid mobile image content: index/);
  run(['add', '--', png]);
  const video = 'apps/mobile/assets/horizon/kael-researching.mp4';
  write(video, Buffer.concat([Buffer.alloc(4), Buffer.from('ftyp')]));
  assert.doesNotThrow(() => checkHygiene(repository));
  write(video, 'not a video');
  assert.throws(() => checkHygiene(repository), /Invalid mobile image content: working/);
  rmSync(path.join(repository, video), { force: true });
  const model = 'apps/mobile/assets/horizon/kael-model.glb';
  const scene = Buffer.from('{"asset":{"version":"2.0"}} ');
  const container = Buffer.alloc(20 + scene.length);
  container.write('glTF', 0, 'latin1');
  container.writeUInt32LE(2, 4);
  container.writeUInt32LE(container.length, 8);
  container.writeUInt32LE(scene.length, 12);
  container.write('JSON', 16, 'latin1');
  scene.copy(container, 20);
  const altered = (offset, value) => {
    const copy = Buffer.from(container);
    copy.writeUInt32LE(value, offset);
    return copy;
  };
  const withoutChunks = altered(8, 12).subarray(0, 12);
  write(model, container);
  assert.doesNotThrow(() => checkHygiene(repository));
  for (const [reason, broken] of Object.entries({
    truncated: container.subarray(0, 30),
    'extra bytes': Buffer.concat([container, Buffer.from('hidden')]),
    'other container version': altered(4, 1),
    'no chunks': withoutChunks,
    'first chunk is not JSON': altered(16, 0x004e4942),
    'empty first chunk': altered(12, 0),
    'first chunk longer than the file': altered(12, scene.length + 4),
    'other signature': altered(0, 0x46464952),
  })) {
    write(model, broken);
    assert.throws(() => checkHygiene(repository), /Invalid mobile image content: working/, reason);
  }
  rmSync(path.join(repository, model), { force: true });
  write('apps/mobile/assets/horizon/kael-orb.jpg', Buffer.from('ffd8ff', 'hex'));
  assert.throws(() => checkHygiene(repository), /Colliding mobile asset name/);
});
