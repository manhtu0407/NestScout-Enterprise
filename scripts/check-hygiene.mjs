import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseJavaScript } from 'acorn';
import { Parser as YamlParser, Scalar, isScalar, parseAllDocuments, visit as visitYaml } from 'yaml';
import { parse } from 'smol-toml';
import { API } from 'typescript/unstable/sync';
import { createVirtualFileSystem } from 'typescript/unstable/fs';
import { createScanner } from 'typescript/unstable/ast/scanner';
import { SyntaxKind } from 'typescript/unstable/ast';
import { root } from './tool-path.mjs';
import { repositoryFiles, checkHookIndex } from './repository-files.mjs';
import { checkTestArtifacts } from './check-test-artifacts.mjs';
import { inspectArtifact, hasArtifactSignature } from './inspect-artifact.mjs';

const fixedPaths = new Set([
  'AGENTS.md', 'README.md', 'ROOM.md', 'ARCHITECTURE.md', 'CONTRIBUTING.md', 'SECURITY.md',
  'LICENSE', 'LICENSE.md', 'NOTICE', 'AUTHORS', 'CONTRIBUTORS.md',
  '.editorconfig', '.gitattributes', '.gitignore', '.markdownlint-cli2.jsonc', '.mcp.json',
  'package.json', 'package-lock.json', '.env.example',
  'services/finance/Cargo.toml', 'services/finance/Cargo.lock', 'services/finance/src/lib.rs',
  '.codex/config.toml', '.claude/settings.json', '.claude-plugin/marketplace.json', '.cursor/mcp.json', '.github/PULL_REQUEST_TEMPLATE.md',
  '.github/dependabot.yml', '.githooks/pre-commit', '.githooks/commit-msg', '.githooks/pre-push',
  'supabase/.gitignore', 'supabase/config.toml', 'supabase/database.types.ts',
  'supabase/seed.sql', 'supabase/supabase.lock', 'supabase/migrations/.gitkeep',
  'apps/mobile/package.json', 'apps/mobile/app.json', 'apps/mobile/eas.json', 'apps/mobile/tsconfig.json', 'apps/mobile/eslint.config.mjs',
  'apps/mobile/.env.example', 'docs/processes/.gitkeep',
  'apps/admin/.gitignore', 'apps/admin/.postcssrc.json', 'apps/admin/package.json', 'apps/admin/tsconfig.json',
  'apps/admin/next.config.ts', 'apps/admin/LICENSE', 'services/kael-core/README.md',
]);
const word = '[a-z0-9]+(?:-[a-z0-9]+)*';
const segments = `(?:${word}/)*`;
const mobileSource = `apps/mobile/src/${segments}`;
const kaelBackendPaths = ['services/kael-core/', 'supabase/functions/kael/'];
const kaelBackendManifests = new Set([
  'Cargo.toml', 'Cargo.lock', 'rust-toolchain', 'rust-toolchain.toml',
  'requirements.txt', 'pyproject.toml', 'Pipfile', 'poetry.lock', 'uv.lock', '.python-version',
  'go.mod', 'go.sum',
]);
const kaelContainerRecipe = 'services/kael-core/durable/Dockerfile';
const kaelSourceWord = '[a-z0-9]+(?:_[a-z0-9]+)*';
const kaelSourceSegments = `(?:${kaelSourceWord}/)*`;
const kaelSourceName = `(?:${kaelSourceWord}|__init__|__main__)`;
const disposable = /^(?:todo|notes|plan|report|handoff|session-summary|debug|scratch)(?:[-.]|$)/i;
const narrativeName = /(?:^|[-_.])(?:reports?|audits?|acceptance|completion|postmortem|retrospective|handoff|verdict|findings|transcript|pass-record|results?|summary|run-log)(?:[-_.]|$)/i;
const narrativeExtension = /\.(?:md|markdown|txt|rtf|html?|docx?|odt)$/i;
const approvedDocuments = Object.freeze([
  'docs/agent-evaluation.md', 'docs/architecture.md', 'docs/development-guide.md', 'docs/engineering-lessons.md',
  'docs/financial-ecosystem-v1.md', 'docs/foundation-contracts.md', 'docs/kael-intelligence.md', 'docs/mobile-application.md',
  'docs/operations.md', 'docs/release-governance.md', 'docs/service-workflow.md', 'docs/skills-foundation.md',
  'docs/supabase-development.md',
  'docs/tool-library/activation.md', 'docs/tool-library/checks.md', 'docs/tool-library/docker.md', 'docs/tool-library/git.md',
  'docs/tool-library/github.md', 'docs/tool-library/index.md', 'docs/tool-library/k6.md', 'docs/tool-library/node.md',
  'docs/tool-library/optional.md', 'docs/tool-library/playwright.md', 'docs/tool-library/postgresql.md',
  'docs/tool-library/search.md', 'docs/tool-library/supabase.md', 'docs/tool-library/trivy.md', 'docs/tool-library/typescript.md',
]);
const approvedDocumentSet = new Set(approvedDocuments);
const approvedLogo = Object.freeze({
  path: 'docs/assets/nestscout-horizon-logo-light.png',
  sha256: 'b4dbdd2eb0c742e36f61b41f87744f32f709cbdfc4441c93f17a494a87fde446',
});

const mobileAssetPath = /^apps\/mobile\/assets\/[a-z][a-z0-9]*(?:-[a-z0-9]+)*\/[a-z0-9]+(?:-[a-z0-9]+)*\.(?:png|jpg|jpeg|webp|json|mp4|glb)$/;
const prohibitedAssetWords = new Set(['final', 'latest', 'new', 'updated', 'copy', 'backup', 'version']);

const claudeTools = Object.freeze(['Bash', 'PowerShell']);
const claudeGates = Object.freeze([
  ['git commit *', 600, 'cd "$CLAUDE_PROJECT_DIR" && sh .githooks/pre-commit >&2 || exit 2'],
  ['git push *', 1800, 'cd "$CLAUDE_PROJECT_DIR" && npm run identity >&2 && test -z "$(git status --porcelain)" && npm run check >&2 && npm run verify:negative >&2 || exit 2'],
]);
export const generatedFiles = Object.freeze(['supabase/database.types.ts']);

export function checkPath(file, artifacts = []) {
  if (file.includes('\\') || file.split('/').some(part => !part || part === '.' || part === '..') || /[\u0000-\u001f\u007f]/u.test(file)) {
    throw new Error(`Unsafe repository path: ${JSON.stringify(file)}`);
  }
  if (fixedPaths.has(file) || file === approvedLogo.path || file === kaelContainerRecipe) return;
  if (mobileAssetPath.test(file)) {
    const parts = path.posix.basename(file).split('.')[0].split('-');
    if (parts.some(part => prohibitedAssetWords.has(part) || /^(?:v|version)?[0-9]+$/.test(part) || /^[0-9]+(?:x|p)$/.test(part))) throw new Error(`Prohibited mobile asset name: ${JSON.stringify(file)}`);
    return;
  }
  if (/\.(?:pdf|zip)$/i.test(file)) {
    if (!new RegExp(`^docs/artifacts/${word}\\.(?:pdf|zip)$`).test(file) || !artifacts.some(item => item.path === file)) {
      throw new Error(`Unregistered permanent artifact: ${JSON.stringify(file)}`);
    }
    return;
  }
  if (file.startsWith('docs/processes/')) throw new Error(`docs/processes must contain only an empty .gitkeep: ${JSON.stringify(file)}`);
  const name = path.posix.basename(file);
  if (disposable.test(name)) throw new Error(`Disposable document/source name: ${JSON.stringify(file)}`);
  if (narrativeExtension.test(name) && narrativeName.test(name.replace(/\.[^.]+$/, ''))) {
    throw new Error(`Narrative report, audit or acceptance document name: ${JSON.stringify(file)}`);
  }
  if (file.startsWith('docs/') && !approvedDocumentSet.has(file)) {
    throw new Error(`No approved naming convention for path: ${JSON.stringify(file)}; a new document needs the user's instruction naming it and an entry in approvedDocuments`);
  }
  const kaelRoot = kaelBackendPaths.find(backendPath => file.startsWith(backendPath));
  if (kaelRoot) {
    const relative = file.slice(kaelRoot.length);
    if (kaelBackendManifests.has(name)
      || new RegExp(`^${kaelSourceSegments}${kaelSourceName}\\.(?:rs|py|pyi|pyw|go)$`).test(relative)) return;
  }
  if (new RegExp(`^scripts/${segments}${word}(?:(?:\\.integration)?\\.(?:test|spec))?\\.mjs$`).test(file)
    || new RegExp(`^scripts/${segments}${word}\\.json$`).test(file)
    || approvedDocumentSet.has(file)
    || new RegExp(`^\\.github/(?:workflows/|ISSUE_TEMPLATE/)${word}\\.yml$`).test(file)
    || new RegExp(`^supabase/migrations/[0-9]{14}_[a-z0-9]+(?:_[a-z0-9]+)*\\.sql$`).test(file)
    || new RegExp(`^supabase/tests/database/${segments}${word}\\.test\\.sql$`).test(file)
    || new RegExp(`^supabase/functions/${word}/${word}\\.ts$`).test(file)
    || new RegExp(`^services/kael-core/src/${word}\\.ts$`).test(file)
    || new RegExp(`^apps/mobile/src/app/(?:(?:${word}|\\(${word}\\))/)*(?:${word}|_layout)\\.tsx$`).test(file)
    || (!file.startsWith('apps/mobile/src/app/') && new RegExp(`^${mobileSource}${word}(?:\\.test)?\\.tsx?$`).test(file))
    || /^apps\/admin\/src\/app\/(?:layout\.tsx|page\.tsx|globals\.css)$/.test(file)
    || new RegExp(`^apps/admin/src/(?:components|lib)/${segments}${word}(?:\\.test)?\\.tsx?$`).test(file)
    || file === 'apps/admin/src/components/tallie/dashboard.css'
    || new RegExp(`^\\.(?:agents|claude)/skills/${word}/(?:SKILL\\.md|references/${word}\\.md)$`).test(file)) return;
  throw new Error(`No approved naming convention for path: ${JSON.stringify(file)}`);
}

export function checkAttribution(text, label) {
  const normalized = text.normalize('NFKC').replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/gu, '')
    .replace(/\[([^\]]+)\]\([^\n)]*\)/g, '$1');
  const ai = '(?:codex(?: cli)?|claude(?: code| (?:opus|sonnet|haiku)(?: [0-9.]+)?)?|chatgpt|openai(?: codex)?|anthropic|github copilot|an? AI(?: assistant)?|AI(?: assistant)?)';
  const lead = '^\\s*(?:(?://|/\\*+|\\*|#|--|<!--|>|[-+])\\s*)*(?:🤖\\s*)?';
  const identity = new RegExp(`^${ai}(?:\\s*<[^>]+>)?[.!]?$`, 'i');
  for (const line of normalized.split(/\r?\n/)) {
    const plain = line.replace(new RegExp(lead, 'u'), '').replace(/\s*(?:\*\/|-->)\s*$/, '').replace(/[*_`]/g, '').trim();
    const trailer = /^(?:co[ -]?authored[ -]?by|signed[ -]?off[ -]?by|author|created[ -]?by)\s*:\s*(.+)$/i.exec(plain);
    if ((trailer && (identity.test(trailer[1]) || /<noreply@(?:openai|anthropic)\.com>/i.test(trailer[1])))
      || /^(?:claude-session|codex-session)\s*:/i.test(plain)
      || new RegExp(`^(?:generated|created|authored|written|built|powered|assisted|co-authored)\\s+(?:by|with)\\s+${ai}(?:\\s*(?:$|[<(.!:]))`, 'i').test(plain)
      || new RegExp(`^${ai}\\s*(?:(?:is|as)\\s+(?:(?:the|a|your)\\s+)?|[-,:=(]\\s*)(?:founder|co-founder|cofounder|owner|maintainer)\\b`, 'i').test(plain)
      || new RegExp(`^(?:founder|co-founder|cofounder|owner|maintainer)\\s*[:=-]\\s*${ai}\\s*$`, 'i').test(plain)
      || /^(?:as an? AI(?: assistant)?\b|I am an? AI(?: assistant)?\b)/i.test(plain)) {
      throw new Error(`Unapproved AI attribution or role signature in ${label}`);
    }
  }
}

const lineEnd = (text, index) => {
  const end = text.indexOf('\n', index);
  return end < 0 ? text.length : end;
};

const span = (text, start, end) => ({ text: text.slice(start, end), start });

function skipQuoted(text, index, quote, { backslash = false, doubled = false, line = false, stop = text.length } = {}) {
  for (let cursor = index + 1; cursor < stop; cursor++) {
    const char = text[cursor];
    if (line && char === '\n') return cursor;
    if (backslash && char === '\\') cursor++;
    else if (char === quote) {
      if (doubled && text[cursor + 1] === quote) cursor++;
      else return cursor + 1;
    }
  }
  return stop;
}

function javaScriptComments(file, text) {
  const comments = [];
  try {
    parseJavaScript(text, {
      ecmaVersion: 'latest', sourceType: file.endsWith('.cjs') ? 'script' : 'module',
      onComment: (_block, _value, start, end) => comments.push(span(text, start, end)),
    });
  } catch (error) {
    throw new Error(`Invalid JavaScript in ${file} at ${error.loc?.line}:${error.loc?.column}.`);
  }
  return comments;
}

function typeScriptComments(file, text) {
  const directory = path.resolve(root, '.cache/hygiene-types').replaceAll('\\', '/');
  const sourcePath = `${directory}/input${file.match(/(?:\.d)?\.(?:[cm]?ts|tsx)$/)[0]}`;
  const configPath = `${directory}/tsconfig.json`;
  const fs = createVirtualFileSystem({
    [sourcePath]: text,
    [configPath]: JSON.stringify({ compilerOptions: { noLib: true, noResolve: true, jsx: 'preserve' }, files: [sourcePath] }),
  });
  const api = new API({ cwd: root, fs });
  try {
    const snapshot = api.updateSnapshot({ openProjects: [configPath] });
    const program = snapshot.getProjects()[0]?.program;
    const source = program?.getSourceFile(sourcePath);
    if (!source || program.getSyntacticDiagnostics(sourcePath).length) throw new Error(`Invalid TypeScript syntax in ${file}.`);
    const literals = [];
    function visit(node) {
      if ([SyntaxKind.StringLiteral, SyntaxKind.RegularExpressionLiteral, SyntaxKind.JsxText,
        SyntaxKind.NoSubstitutionTemplateLiteral, SyntaxKind.TemplateHead, SyntaxKind.TemplateMiddle, SyntaxKind.TemplateTail].includes(node.kind)) {
        literals.push([node.getStart(source), node.end]);
      }
      node.forEachChild(visit);
    }
    visit(source);
    literals.sort((a, b) => a[0] - b[0]);
    const comments = [];
    let start = 0;
    for (const [end, next] of [...literals, [text.length, text.length]]) {
      const scanner = createScanner(false, source.languageVariant, text, start, end - start);
      for (let token = scanner.scan(); token !== SyntaxKind.EndOfFile; token = scanner.scan()) {
        if ([SyntaxKind.SingleLineCommentTrivia, SyntaxKind.MultiLineCommentTrivia].includes(token)) {
          comments.push({ text: scanner.getTokenText(), start: scanner.getTokenStart() });
        }
      }
      start = next;
    }
    return comments;
  } finally {
    api.close();
  }
}

function jsoncComments(_file, text) {
  const found = [];
  for (let index = 0; index < text.length;) {
    if (text[index] === '"') {
      index = skipQuoted(text, index, '"', { backslash: true });
    } else if (text.startsWith('//', index)) {
      const end = lineEnd(text, index);
      found.push(span(text, index, end));
      index = end;
    } else if (text.startsWith('/*', index)) {
      const close = text.indexOf('*/', index + 2);
      const end = close < 0 ? text.length : close + 2;
      found.push(span(text, index, end));
      index = end;
    } else index++;
  }
  return found;
}

const sqlIdentifier = /[\p{L}\p{N}_$]/u;
const dollarTag = /\$(?:[\p{L}_][\p{L}\p{N}_]*)?\$/uy;

function sqlComments(file, text, from = 0, stop = text.length) {
  const found = [];
  for (let index = from; index < stop;) {
    const char = text[index];
    if (text.startsWith('--', index)) {
      const end = Math.min(lineEnd(text, index), stop);
      found.push(span(text, index, end));
      index = end;
    } else if (text.startsWith('/*', index)) {
      let depth = 1;
      let end = index + 2;
      while (end < stop && depth) {
        if (text.startsWith('/*', end)) {
          depth++;
          end += 2;
        } else if (text.startsWith('*/', end)) {
          depth--;
          end += 2;
        } else end++;
      }
      found.push(span(text, index, end));
      index = end;
    } else if (char === "'") {
      const escaped = /[eE]/.test(text[index - 1] ?? '') && !sqlIdentifier.test(text[index - 2] ?? '');
      index = skipQuoted(text, index, "'", { doubled: true, backslash: escaped, stop });
    } else if (char === '"') {
      index = skipQuoted(text, index, '"', { doubled: true, stop });
    } else if (char === '$' && !sqlIdentifier.test(text[index - 1] ?? '')) {
      dollarTag.lastIndex = index;
      const tag = dollarTag.exec(text)?.[0];
      if (!tag) {
        index++;
        continue;
      }
      const closing = text.indexOf(tag, index + tag.length);
      const terminated = closing >= 0 && closing + tag.length <= stop;
      found.push(...sqlComments(file, text, index + tag.length, terminated ? closing : stop));
      index = terminated ? closing + tag.length : stop;
    } else index++;
  }
  return found;
}

function rustCharacterEnd(text, index) {
  let cursor = index + 1;
  if (cursor >= text.length || /[\r\n]/.test(text[cursor])) return null;
  if (text[cursor] === '\\') {
    cursor++;
    if (text[cursor] === 'u' && text[cursor + 1] === '{') {
      const end = text.indexOf('}', cursor + 2);
      if (end < 0) return null;
      cursor = end + 1;
    } else if (text[cursor] === 'x') cursor += 3;
    else cursor++;
  } else {
    const point = text.codePointAt(cursor);
    cursor += point > 0xffff ? 2 : 1;
  }
  return text[cursor] === "'" ? cursor + 1 : null;
}

function rustRawStringEnd(text, index) {
  let cursor = index;
  if (text.startsWith('br', cursor) || text.startsWith('cr', cursor)) cursor += 2;
  else if (text[cursor] === 'r') cursor++;
  else return null;
  const hashStart = cursor;
  while (text[cursor] === '#') cursor++;
  if (text[cursor] !== '"') return null;
  const closing = `"${'#'.repeat(cursor - hashStart)}`;
  const end = text.indexOf(closing, cursor + 1);
  if (end < 0) throw new Error('Invalid Rust syntax: unterminated raw string.');
  return end + closing.length;
}

function delimitedEnd(text, index, quote, { backslash = false, line = false } = {}) {
  for (let cursor = index + 1; cursor < text.length; cursor++) {
    const char = text[cursor];
    if (line && /[\r\n]/.test(char)) return null;
    if (backslash && char === '\\') cursor++;
    else if (char === quote) return cursor + 1;
  }
  return null;
}

function rustComments(_file, text) {
  const found = [];
  for (let index = 0; index < text.length;) {
    if (text.startsWith('//', index)) {
      const end = lineEnd(text, index);
      found.push(span(text, index, end));
      index = end;
    } else if (text.startsWith('/*', index)) {
      let depth = 1;
      let end = index + 2;
      while (end < text.length && depth) {
        if (text.startsWith('/*', end)) {
          depth++;
          end += 2;
        } else if (text.startsWith('*/', end)) {
          depth--;
          end += 2;
        } else end++;
      }
      if (depth) throw new Error('Invalid Rust syntax: unterminated block comment.');
      found.push(span(text, index, end));
      index = end;
    } else {
      const rawEnd = rustRawStringEnd(text, index);
      if (rawEnd !== null) index = rawEnd;
      else if (text[index] === '"') {
        const end = delimitedEnd(text, index, '"', { backslash: true });
        if (end === null) throw new Error('Invalid Rust syntax: unterminated string.');
        index = end;
      } else if (text[index] === "'") index = rustCharacterEnd(text, index) ?? index + 1;
      else index++;
    }
  }
  return found;
}

function goComments(_file, text) {
  const found = [];
  for (let index = 0; index < text.length;) {
    if (text.startsWith('//', index)) {
      const end = lineEnd(text, index);
      found.push(span(text, index, end));
      index = end;
    } else if (text.startsWith('/*', index)) {
      const close = text.indexOf('*/', index + 2);
      if (close < 0) throw new Error('Invalid Go syntax: unterminated block comment.');
      const end = close + 2;
      found.push(span(text, index, end));
      index = end;
    } else if (text[index] === '`') {
      const end = text.indexOf('`', index + 1);
      if (end < 0) throw new Error('Invalid Go syntax: unterminated raw string.');
      index = end + 1;
    } else if (text[index] === '"' || text[index] === "'") {
      const end = delimitedEnd(text, index, text[index], { backslash: true, line: true });
      if (end === null) throw new Error('Invalid Go syntax: unterminated interpreted string or rune.');
      index = end;
    } else index++;
  }
  return found;
}

function pythonStringToken(text, index) {
  const quote = char => char === '"' || char === "'";
  if (quote(text[index])) return { prefix: '', quoteStart: index };
  if (index > 0 && /[A-Za-z0-9_]/.test(text[index - 1])) return null;
  const pair = text.slice(index, index + 2).toLowerCase();
  if (['fr', 'rf', 'br', 'rb', 'tr', 'rt'].includes(pair) && quote(text[index + 2])) return { prefix: pair, quoteStart: index + 2 };
  if ('rfbut'.includes(text[index].toLowerCase()) && quote(text[index + 1])) {
    return { prefix: text[index].toLowerCase(), quoteStart: index + 1 };
  }
  return null;
}

function pythonFormatSpec(text, index, found) {
  for (let cursor = index; cursor < text.length;) {
    if (text[cursor] === '{') cursor = pythonFExpression(text, cursor + 1, found);
    else if (text[cursor] === '}') return cursor + 1;
    else cursor++;
  }
  throw new Error('Invalid Python syntax: unterminated formatted string field.');
}

function pythonFExpression(text, index, found) {
  const closing = [];
  for (let cursor = index; cursor < text.length;) {
    const token = pythonStringToken(text, cursor);
    if (token) cursor = pythonStringEnd(text, token, found);
    else if (text[cursor] === '#') {
      const end = lineEnd(text, cursor);
      found.push(span(text, cursor, end));
      cursor = end;
    } else if ('([{'.includes(text[cursor])) {
      closing.push({ '(': ')', '[': ']', '{': '}' }[text[cursor]]);
      cursor++;
    } else if (')]}'.includes(text[cursor])) {
      if (text[cursor] === '}' && closing.length === 0) return cursor + 1;
      if (closing.pop() !== text[cursor]) throw new Error('Invalid Python syntax: unmatched formatted string delimiter.');
      cursor++;
    } else if (text[cursor] === ':' && closing.length === 0) {
      return pythonFormatSpec(text, cursor + 1, found);
    } else cursor++;
  }
  throw new Error('Invalid Python syntax: unterminated formatted string field.');
}

function pythonStringEnd(text, token, found) {
  const quote = text[token.quoteStart];
  const triple = text.startsWith(quote.repeat(3), token.quoteStart);
  const delimiter = quote.repeat(triple ? 3 : 1);
  const formatted = token.prefix.includes('f') || token.prefix.includes('t');
  for (let cursor = token.quoteStart + delimiter.length; cursor < text.length;) {
    if (text.startsWith(delimiter, cursor)) return cursor + delimiter.length;
    if (text[cursor] === '\\') {
      if (cursor + 1 >= text.length) break;
      if (formatted && ['{', '}'].includes(text[cursor + 1])) cursor++;
      else cursor += text[cursor + 1] === '\r' && text[cursor + 2] === '\n' ? 3 : 2;
    } else if (!triple && /[\r\n]/.test(text[cursor])) {
      throw new Error('Invalid Python syntax: newline in single-quoted string.');
    } else if (formatted && text.startsWith('{{', cursor)) cursor += 2;
    else if (formatted && text[cursor] === '{') cursor = pythonFExpression(text, cursor + 1, found);
    else if (formatted && text.startsWith('}}', cursor)) cursor += 2;
    else if (formatted && text[cursor] === '}') throw new Error('Invalid Python syntax: unmatched formatted string brace.');
    else cursor++;
  }
  throw new Error('Invalid Python syntax: unterminated string.');
}

function pythonComments(_file, text) {
  const found = [];
  for (let index = 0; index < text.length;) {
    const token = pythonStringToken(text, index);
    if (token) index = pythonStringEnd(text, token, found);
    else if (text[index] === '#') {
      const end = lineEnd(text, index);
      found.push(span(text, index, end));
      index = end;
    } else index++;
  }
  return found;
}

function tomlComments(_file, text) {
  const found = [];
  for (let index = 0; index < text.length;) {
    const char = text[index];
    if (char === '#') {
      const end = lineEnd(text, index);
      found.push(span(text, index, end));
      index = end;
    } else if (char === '"' || char === "'") {
      const delimiter = char.repeat(3);
      if (!text.startsWith(delimiter, index)) {
        index = skipQuoted(text, index, char, { backslash: char === '"', line: true });
        continue;
      }
      let cursor = index + 3;
      while (cursor < text.length && !text.startsWith(delimiter, cursor)) cursor += char === '"' && text[cursor] === '\\' ? 2 : 1;
      cursor = Math.min(cursor + 3, text.length);
      for (let extra = 0; extra < 2 && text[cursor] === char; extra++) cursor++;
      index = cursor;
    } else index++;
  }
  return found;
}

function requirementsComments(_file, text) {
  const found = [];
  for (let index = 0; index < text.length;) {
    if (text[index] === '#' && (index === 0 || /\s/.test(text[index - 1]))) {
      const end = lineEnd(text, index);
      found.push(span(text, index, end));
      index = end;
    } else index++;
  }
  return found;
}

function pythonVersionComments(_file, text) {
  const found = [];
  for (let index = 0; index < text.length;) {
    if (text[index] === '#') {
      const end = lineEnd(text, index);
      found.push(span(text, index, end));
      index = end;
    } else index++;
  }
  return found;
}

function shellComments(_file, text) {
  const found = [];
  for (let index = 0; index < text.length;) {
    const char = text[index];
    if (char === '\\') index += 2;
    else if (char === "'") index = skipQuoted(text, index, "'");
    else if (char === '"') index = skipQuoted(text, index, '"', { backslash: true });
    else if (char === '#' && (index === 0 || /[\s;&|()<>]/.test(text[index - 1]))) {
      const end = lineEnd(text, index);
      found.push(span(text, index, end));
      index = end;
    } else index++;
  }
  return found;
}

function lineComments(markers) {
  return (_file, text) => {
    const found = [];
    for (let index = 0; index < text.length;) {
      const end = lineEnd(text, index);
      const lead = text.slice(index, end).search(/\S/);
      if (lead >= 0 && markers.includes(text[index + lead])) found.push({ text: text.slice(index + lead, end).trimEnd(), start: index + lead });
      index = end + 1;
    }
    return found;
  };
}

function yamlComments(_file, text) {
  const found = [];
  const collect = token => {
    if (Array.isArray(token)) token.forEach(collect);
    else if (token && typeof token === 'object') {
      if (token.type === 'comment') found.push({ text: token.source, start: token.offset });
      for (const key of ['start', 'props', 'sep', 'end', 'items', 'key', 'value']) collect(token[key]);
    }
  };
  for (const token of new YamlParser().parse(text)) collect(token);
  for (const document of parseAllDocuments(text, { uniqueKeys: false })) {
    visitYaml(document, {
      Pair(_key, pair) {
        const block = isScalar(pair.value) && [Scalar.BLOCK_LITERAL, Scalar.BLOCK_FOLDED].includes(pair.value.type);
        if (block && isScalar(pair.key) && pair.key.value === 'run' && pair.value.range) {
          const [start, end] = pair.value.range;
          for (const record of shellComments('run', text.slice(start, end))) found.push({ text: record.text, start: start + record.start });
        }
      },
    });
  }
  return [...new Map(found.map(record => [record.start, record])).values()];
}

const commentGrammars = [
  [/\.(?:[cm]?ts|tsx)$/, typeScriptComments], [/\.[cm]?js$/, javaScriptComments], [/\.sql$/, sqlComments],
  [/\.rs$/, rustComments], [/\.(?:py|pyi|pyw)$/, pythonComments], [/\.go$/, goComments],
  [/(?:^|\/)(?:go\.mod|go\.sum)$/, goComments],
  [/(?:^|\/)(?:Cargo\.toml|Cargo\.lock|rust-toolchain(?:\.toml)?|pyproject\.toml|Pipfile|poetry\.lock|uv\.lock)$/, tomlComments],
  [/(?:^|\/)Dockerfile$/, lineComments('#')],
  [/(?:^|\/)requirements\.txt$/, requirementsComments], [/(?:^|\/)\.python-version$/, pythonVersionComments],
  [/\.toml$/, tomlComments], [/\.ya?ml$/, yamlComments], [/\.jsonc$/, jsoncComments], [/^\.githooks\//, shellComments],
  [/(?:^|\/)\.(?:gitignore|gitattributes)$/, lineComments('#')], [/(?:^|\/)\.editorconfig$/, lineComments('#;')],
  [/(?:^|\/)\.env\.example$/, shellComments],
];
const plainConfiguration = /(?:^|\/)\.(?:gitignore|gitattributes|editorconfig|env\.example)$/;

export const hasCommentGrammar = file => commentGrammars.some(([pattern]) => pattern.test(file));

export function commentRecords(file, text) {
  const grammar = commentGrammars.find(([pattern]) => pattern.test(file));
  return grammar ? grammar[1](file, text).sort((a, b) => a.start - b.start) : null;
}

export function sourceComments(file, text) {
  const records = plainConfiguration.test(file) ? null : commentRecords(file, text);
  if (records) return records.map(record => record.text).join('\n');
  if (file.endsWith('.json')) return text.split(/\r?\n/).filter(line => /^\s*(?:#|\/\/|\/\*|\*|--)/.test(line)).join('\n');
  return text;
}

function parseConfiguration(parser, text, label) {
  try {
    return parser(text);
  } catch {
    throw new Error(`Invalid configuration syntax in ${label}.`);
  }
}

function artifactManifest(files, state) {
  const manifest = files.find(item => item.file === 'package.json' && item.state === state);
  const artifacts = manifest ? parseConfiguration(JSON.parse, manifest.content.toString('utf8'), `${state} package.json`).repositoryHygiene?.artifacts ?? [] : [];
  if (!Array.isArray(artifacts)) throw new Error('repositoryHygiene.artifacts must be an array.');
  const names = new Set();
  for (const item of artifacts) {
    if (!item || typeof item.path !== 'string' || names.has(item.path) || !/^[a-f0-9]{64}$/.test(item.sha256)
      || !['purpose', 'source'].every(key => typeof item[key] === 'string' && item[key].trim().length > 0)) {
      throw new Error('Each permanent artifact needs a unique path, SHA-256, purpose and source.');
    }
    checkPath(item.path, [item]);
    if (!/\.(?:pdf|zip)$/.test(item.path)) throw new Error('Artifact manifests are only for PDF/ZIP files.');
    names.add(item.path);
    const artifact = files.find(file => file.file === item.path && file.state === state);
    if (!artifact || createHash('sha256').update(artifact.content).digest('hex') !== item.sha256) {
      throw new Error(`Missing or mismatched ${state} artifact: ${item.path}`);
    }
  }
  return artifacts;
}

function isModelContainer(content) {
  if (content.length < 20 || content.subarray(0, 4).toString('ascii') !== 'glTF') return false;
  const sceneLength = content.readUInt32LE(12);
  return content.readUInt32LE(4) === 2 && content.readUInt32LE(8) === content.length
    && content.subarray(16, 20).toString('ascii') === 'JSON' && sceneLength > 0 && sceneLength <= content.length - 20;
}

export function checkHygiene(repository = root) {
  checkTestArtifacts(repository);
  const files = repositoryFiles(repository);
  const inspected = new Map();
  for (const state of ['index', 'working']) {
    const artifacts = artifactManifest(files, state);
    for (const required of ['.codex/config.toml', '.claude/settings.json']) {
      if (!files.some(item => item.file === required && item.state === state)) throw new Error(`Missing ${state} attribution configuration: ${required}`);
    }
    const seen = new Set();
    const assetNames = new Set();
    for (const { file, content } of files.filter(item => item.state === state)) {
      checkPath(file, artifacts);
      const folded = file.toLowerCase();
      if (seen.has(folded)) throw new Error(`Case-colliding repository path: ${JSON.stringify(file)}`);
      seen.add(folded);
      if (mobileAssetPath.test(file)) {
        const identity = folded.replace(/\.[^.]+$/, '');
        if (assetNames.has(identity)) throw new Error(`Colliding mobile asset name: ${JSON.stringify(file)}`);
        assetNames.add(identity);
      }
      if (inspected.get(file)?.equals(content)) continue;
      if (file === approvedLogo.path) {
        if (createHash('sha256').update(content).digest('hex') !== approvedLogo.sha256) {
          throw new Error(`Owner-approved logo checksum mismatch: ${state} ${file}`);
        }
        inspected.set(file, content);
        continue;
      }
      if (/\.(?:pdf|zip)$/.test(file)) {
        for (const record of inspectArtifact(file, content)) {
          checkAttribution(record.metadata ? record.text : sourceComments(record.file, record.text), `${state} ${file}/${record.file}`);
        }
        inspected.set(file, content);
        continue;
      }
      if (file === 'docs/processes/.gitkeep' && content.length !== 0) {
        throw new Error(`docs/processes/.gitkeep must be exactly 0 bytes: ${state}`);
      }
      if (hasArtifactSignature(content)) throw new Error(`PDF/ZIP content requires its registered artifact extension: ${state} ${file}`);
      if (mobileAssetPath.test(file) && /\.(?:png|jpg|jpeg|webp|mp4|glb)$/.test(file)) {
        const valid = file.endsWith('.mp4') ? content.subarray(4, 8).toString('ascii') === 'ftyp'
          : file.endsWith('.glb') ? isModelContainer(content)
          : file.endsWith('.png') ? content.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
          : /\.jpe?g$/.test(file) ? content.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))
            : content.subarray(0, 4).toString('ascii') === 'RIFF' && content.subarray(8, 12).toString('ascii') === 'WEBP';
        if (!valid) throw new Error(`Invalid mobile image content: ${state} ${file}`);
        inspected.set(file, content);
        continue;
      }
      const text = new TextDecoder('utf-8', { fatal: true }).decode(content);
      if (text.includes('\0')) throw new Error(`Unexpected binary content: ${JSON.stringify(file)}`);
      if (file.endsWith('.json')) parseConfiguration(JSON.parse, text, `${state} ${file}`);
      if (file === '.codex/config.toml') {
        const config = parseConfiguration(parse, text, `${state} ${file}`);
        if (Object.hasOwn(config, 'commit_attribution') && config.commit_attribution !== '') throw new Error(`Configured Codex commit_attribution must be empty in ${state}.`);
      }
      if (file === '.claude/settings.json') {
        const settings = parseConfiguration(JSON.parse, text, `${state} ${file}`);
        const attribution = settings.attribution;
        if (attribution !== false && (attribution?.commit !== '' || attribution?.pr !== '' || attribution?.sessionUrl !== false)) throw new Error(`Claude attribution must be disabled in ${state}.`);
        if (settings.disableAllHooks !== undefined) throw new Error(`Claude settings must not set disableAllHooks in ${state}.`);
        for (const tool of claudeTools) {
          const gates = (settings.hooks?.PreToolUse ?? []).filter(group => group?.matcher === tool).flatMap(group => group.hooks ?? []);
          for (const [pattern, timeout, command] of claudeGates) {
            const condition = `${tool}(${pattern})`;
            if (!gates.some(gate => gate?.type === 'command' && gate.if === condition && gate.timeout >= timeout && gate.command === command)) {
              throw new Error(`Claude settings must run the shared gate before ${condition} in ${state}.`);
            }
          }
        }
      }
      checkAttribution(sourceComments(file, text), `${state} ${file}`);
      inspected.set(file, content);
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length === 3 && process.argv[2] === '--hook') checkHookIndex(root);
  else if (process.argv.length !== 2) throw new Error('Use no arguments or --hook.');
  checkHygiene();
  console.log('Repository paths, index/working content and attribution settings passed. Comment usefulness requires review.');
}
