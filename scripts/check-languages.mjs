import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';
import { repositoryFiles } from './repository-files.mjs';
import { root } from './tool-path.mjs';

export const policyPath = 'scripts/language-policy.json';

const topLevelKeys = ['version', 'conditionalLanguages', 'languages', 'interpreters', 'manifests', 'setupActions', 'modules', 'exceptions', 'kaelBackend', 'legacyJavaScript', 'databaseFiles'];
const modulePattern = /^(?:\.?[a-z0-9][a-z0-9_-]*\/)+$/;
const kaelBackendPaths = ['services/kael-core/', 'supabase/functions/kael/'];
const kaelCrates = new Map([['services/kael-core/durable/', 'src/main.rs'], ['services/kael-core/edge_vision/', 'src/lib.rs']]);
const javascriptTest = /^scripts\/(?:fixtures\/(?:[a-z0-9-]+\/)*[a-z0-9-]+|(?:[a-z0-9-]+\/)*[a-z0-9-]+(?:\.integration)?\.(?:test|spec))\.mjs$/;
const databaseOwners = ['supabase/database.types.ts', 'supabase/seed.sql'];
const typescriptOwners = new Set(['apps/mobile/', 'apps/admin/', 'supabase/functions/push-dispatch/', 'supabase/functions/send-sms-hook/', 'supabase/functions/finance/']);

function fail(label, message) {
  throw new Error(`${label}: ${message}`);
}

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function exactKeys(value, expected, label) {
  if (!isRecord(value) || Object.keys(value).sort().join() !== [...expected].sort().join()) {
    fail(label, `expected exactly the keys ${expected.join(', ')}`);
  }
}

function text(value, minimum, label) {
  if (typeof value !== 'string' || value.trim().length < minimum || value !== value.trim()) {
    fail(label, `expected trimmed text of at least ${minimum} characters`);
  }
}

function safeScope(value, label) {
  const parts = typeof value === 'string' ? value.split('/') : [];
  if (typeof value !== 'string' || !/^[A-Za-z0-9._/-]+$/.test(value) || value.startsWith('/')
    || parts.some((part, index) => part === '.' || part === '..' || (!part && index !== parts.length - 1))) {
    fail(label, 'expected a safe repository-relative file or directory path');
  }
}

function exactPaths(files, label, accepts) {
  if (!Array.isArray(files)) fail(label, 'expected a list of exact paths');
  const paths = new Set();
  for (const file of files) {
    safeScope(file, label);
    if (file.endsWith('/') || !accepts(file) || paths.has(file)) fail(label, `invalid or duplicate exact path ${file}`);
    paths.add(file);
  }
  return paths;
}

export function parsePolicy(content, label) {
  let policy;
  try {
    policy = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(content));
  } catch {
    fail(label, 'invalid JSON');
  }
  exactKeys(policy, topLevelKeys, label);
  if (policy.version !== 3) fail(label, 'unsupported policy version');

  if (!isRecord(policy.languages) || !Object.keys(policy.languages).length) fail(label, 'languages must be a nonempty mapping');
  const extensions = new Map();
  for (const [language, list] of Object.entries(policy.languages)) {
    if (!/^[a-z]+$/.test(language) || !Array.isArray(list) || !list.length) fail(label, `invalid language ${JSON.stringify(language)}`);
    for (const extension of list) {
      if (!/^\.[a-z0-9]+$/.test(extension) || extensions.has(extension)) fail(label, `invalid or duplicated extension ${JSON.stringify(extension)}`);
      extensions.set(extension, language);
    }
  }
  const known = new Set(Object.keys(policy.languages));

  if (!Array.isArray(policy.conditionalLanguages) || policy.conditionalLanguages.some(language => !known.has(language))) {
    fail(label, 'conditionalLanguages must list known languages');
  }
  const conditional = new Set(policy.conditionalLanguages);

  for (const [field, keyPattern] of [['interpreters', /^[a-z]+$/], ['manifests', /^[A-Za-z0-9._-]+$/], ['setupActions', /^[a-z0-9._/-]+$/]]) {
    if (!isRecord(policy[field])) fail(label, `${field} must be a mapping`);
    for (const [key, language] of Object.entries(policy[field])) {
      if (!keyPattern.test(key) || !known.has(language)) fail(label, `invalid ${field} entry ${JSON.stringify(key)}`);
    }
  }

  if (!Array.isArray(policy.modules) || !policy.modules.length) fail(label, 'modules must be a nonempty list');
  const owners = new Set();
  for (const module of policy.modules) {
    exactKeys(module, ['path', 'domain', 'languages'], `${label} module`);
    if (!modulePattern.test(module.path) || owners.has(module.path)) fail(label, `invalid or duplicated module path ${JSON.stringify(module.path)}`);
    owners.add(module.path);
    text(module.domain, 3, `${label} module ${module.path}`);
    if (!Array.isArray(module.languages) || !module.languages.length
      || module.languages.some(language => !known.has(language) || conditional.has(language))) {
      fail(label, `module ${module.path} must list known, non-conditional languages; conditional languages need an exception`);
    }
    if (module.languages.some(language => ['javascript', 'python', 'go'].includes(language))
      || (module.languages.includes('typescript') && !typescriptOwners.has(module.path))) {
      fail(label, `module ${module.path} cannot expand TypeScript, JavaScript, Python or Go ownership`);
    }
  }
  for (const modulePath of owners) {
    if ([...owners].some(owner => owner !== modulePath && modulePath.startsWith(owner))) {
      fail(label, `nested language owner ${modulePath} would shadow another module`);
    }
  }

  exactKeys(policy.kaelBackend, ['paths', 'legacyTypeScript'], `${label} kaelBackend`);
  if (!Array.isArray(policy.kaelBackend.paths)
    || policy.kaelBackend.paths.join() !== kaelBackendPaths.join()) {
    fail(label, `kaelBackend paths must remain ${kaelBackendPaths.join(', ')}`);
  }
  for (const { path: owner, languages } of policy.modules) {
    if (kaelBackendPaths.some(backend => owner.startsWith(backend) || backend.startsWith(owner))
      && (!kaelCrates.has(owner) || languages.join() !== 'rust')) {
      fail(label, `Kael backend owner ${owner} must be one of the existing Rust crates`);
    }
  }
  if ([...kaelCrates.keys()].some(crate => !owners.has(crate))) fail(label, 'both existing Kael Rust crate owners are required');

  const languageOf = file => extensions.get(path.posix.extname(file).toLowerCase());
  const legacyTypeScript = exactPaths(policy.kaelBackend.legacyTypeScript, `${label} legacy TypeScript`, file =>
    (file.startsWith('services/kael-core/src/') || file === 'supabase/functions/kael/index.ts') && languageOf(file) === 'typescript');
  const legacyJavaScript = exactPaths(policy.legacyJavaScript, `${label} legacy JavaScript`, file =>
    (file.startsWith('scripts/') || file === 'apps/mobile/eslint.config.mjs') && languageOf(file) === 'javascript' && !javascriptTest.test(file));
  const databaseFiles = exactPaths(policy.databaseFiles, `${label} database files`, file => databaseOwners.includes(file));
  if (databaseFiles.size !== databaseOwners.length) fail(label, 'existing generated database types and seed paths are required');

  if (!Array.isArray(policy.exceptions)) fail(label, 'exceptions must be a list');
  const granted = new Set();
  for (const exception of policy.exceptions) {
    exactKeys(exception, ['path', 'language', 'justification', 'approval'], `${label} exception`);
    safeScope(exception.path, `${label} exception`);
    if (!known.has(exception.language)) fail(label, `exception for unknown language ${JSON.stringify(exception.language)}`);
    text(exception.justification, 40, `${label} exception ${exception.path} justification`);
    text(exception.approval, 20, `${label} exception ${exception.path} approval`);
    const identity = `${exception.language}:${exception.path}`;
    if (granted.has(identity)) fail(label, `duplicated exception ${identity}`);
    if (exception.path.endsWith('/')) fail(label, `language exceptions must name exact files: ${exception.path}`);
    if (kaelBackendPaths.some(backendPath => exception.path.startsWith(backendPath))) {
      fail(label, `language exceptions cannot expand the Kael backend legacy or implementation boundary: ${exception.path}`);
    }
    if (exception.language === 'typescript') fail(label, 'TypeScript ownership changes require an explicit module revision');
    if (policy.modules.some(module => exception.path.startsWith(module.path))) {
      fail(label, `language exceptions cannot override an owning module: ${exception.path}`);
    }
    granted.add(identity);
  }

  return {
    extensions,
    interpreters: policy.interpreters,
    manifests: policy.manifests,
    setupActions: Object.entries(policy.setupActions),
    modules: policy.modules,
    exceptions: policy.exceptions,
    legacyTypeScript,
    legacyJavaScript,
    databaseFiles,
  };
}

function shebangLanguage(content, policy) {
  const first = content.subarray(0, 256).toString('utf8').split('\n')[0];
  const match = /^#!\s*(\S+)(?:\s+(.+))?/.exec(first);
  if (!match) return null;
  let program = path.posix.basename(match[1]);
  if (program === 'env') {
    program = (match[2] ?? '').split(/\s+/).find(argument => argument && !argument.startsWith('-') && !argument.includes('=')) ?? '';
  }
  return policy.interpreters[path.posix.basename(program).replace(/[0-9.]+$/, '')] ?? null;
}

function workflowLanguages(content, policy, label) {
  let document;
  try {
    document = parseYaml(content.toString('utf8'));
  } catch {
    fail(label, 'invalid workflow YAML');
  }
  const found = new Set();
  for (const job of [...Object.values(document?.jobs ?? {}), document?.runs]) {
    const references = [job?.uses, ...(Array.isArray(job?.steps) ? job.steps.map(step => step?.uses) : [])];
    for (const reference of references) {
      const name = typeof reference === 'string' ? reference.toLowerCase().split('@')[0] : '';
      for (const [action, language] of policy.setupActions) {
        if (action.endsWith('/') ? name.startsWith(action) : name === action) found.add(language);
      }
    }
  }
  return found;
}

function fileLanguages(file, content, policy) {
  const found = [];
  const base = path.posix.basename(file);
  if (Object.hasOwn(policy.manifests, base)) found.push({ file, language: policy.manifests[base], kind: 'manifest' });
  const extensionLanguage = policy.extensions.get(path.posix.extname(base).toLowerCase());
  if (extensionLanguage) found.push({ file, language: extensionLanguage, kind: 'source' });
  const interpreter = shebangLanguage(content, policy);
  if (interpreter && interpreter !== extensionLanguage && !(interpreter === 'javascript' && extensionLanguage === 'typescript')) {
    found.push({ file, language: interpreter, kind: 'source' });
  }
  if (/^\.github\/(?:workflows\/[^/]+|actions\/.+\/action)\.ya?ml$/.test(file)) {
    for (const language of workflowLanguages(content, policy, file)) found.push({ file, language, kind: 'workflow' });
  }
  return found;
}

function rustCrateFile(file, manifest) {
  const crate = [...kaelCrates.keys()].find(owner => file.startsWith(owner));
  if (!crate) return false;
  const relative = file.slice(crate.length);
  return manifest ? !relative.includes('/') : /^(?:src|tests)\//.test(relative) || relative === 'build.rs';
}

function checkSnapshot(files, state) {
  const label = `${state} ${policyPath}`;
  const policyFile = files.find(item => item.file === policyPath);
  if (!policyFile) fail(label, 'language policy is missing');
  const policy = parsePolicy(policyFile.content, label);
  const contents = new Map(files.map(({ file, content }) => [file, content]));
  const detections = files.flatMap(({ file, content }) => fileLanguages(file, content, policy));
  const detected = new Set(detections.map(({ file, language, kind }) => `${kind}:${language}:${file}`));
  const authorizedRustSetup = [...kaelCrates].some(([crate, entry]) =>
    detected.has(`manifest:rust:${crate}Cargo.toml`) && detected.has(`source:rust:${crate}${entry}`)
    && contents.get(`${crate}${entry}`).toString('utf8').trim().length > 0);
  for (const { file, language, kind } of detections) {
    if (kind === 'workflow') {
      if (language === 'rust' && authorizedRustSetup) continue;
      const approvedSetup = policy.exceptions.some(item => item.path === file && item.language === language);
      const approvedSource = policy.exceptions.some(item => item.language === language && detected.has(`source:${language}:${item.path}`));
      if (approvedSetup && approvedSource) continue;
      fail(`${state} ${file}`, `runtime setup for ${language} requires an existing Kael Rust crate or an approved setup and matching source`);
    }
    if (kaelBackendPaths.some(backend => file.startsWith(backend))) {
      if (kind === 'source' && language === 'typescript' && policy.legacyTypeScript.has(file)) continue;
      if (language === 'rust' && rustCrateFile(file, kind === 'manifest')) continue;
      fail(`${state} ${file}`, `${language} is not approved for Kael Backend at this path; use the existing Rust crates or an exact legacy TypeScript adapter`);
    }
    if (language === 'javascript' && (policy.legacyJavaScript.has(file) || javascriptTest.test(file))) continue;
    if (policy.databaseFiles.has(file) && ((language === 'sql' && file.endsWith('.sql')) || (language === 'typescript' && file.endsWith('.ts')))) continue;
    const owner = policy.modules.find(module => file.startsWith(module.path));
    if (owner?.languages.includes(language) || policy.exceptions.some(exception => exception.language === language && exception.path === file)) continue;
    fail(`${state} ${file}`, `${language} is not approved for ${owner ? owner.domain : 'an unowned path'}; a new language needs a justified, architecture-approved exception in ${policyPath}`);
  }
  for (const [language, paths] of [['typescript', policy.legacyTypeScript], ['javascript', policy.legacyJavaScript]]) {
    for (const file of paths) {
      if (!detected.has(`source:${language}:${file}`)) fail(label, `legacy ${language} entry is missing from ${state}: ${file}`);
    }
  }
  for (const exception of policy.exceptions) {
    if (!detections.some(({ file, language }) => language === exception.language && exception.path === file)) {
      fail(label, `stale exception for ${exception.language} at ${exception.path}; remove permissions that nothing uses`);
    }
  }
  return new Set(detections.map(item => item.file)).size;
}

export function checkLanguages(repository = root) {
  const files = repositoryFiles(repository);
  return ['index', 'working'].map(state => checkSnapshot(files.filter(item => item.state === state), state));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 2) throw new Error('Use no arguments.');
  const [indexed, working] = checkLanguages();
  console.log(`Language policy passed for index (${indexed} governed files) and working tree (${working} governed files).`);
}
