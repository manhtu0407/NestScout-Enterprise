import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { gitEnvironment } from './git-environment.mjs';
import { git } from './repository-files.mjs';

const verdictNames = new Set(['PASS', 'FAIL', 'INSUFFICIENT_EVIDENCE']);
const goodSignature = /^Good "git" signature for (\S+) with \S+ key (SHA256:\S+)$/m;
const evidenceReference = /^(.+?):(\d+)(?:-(\d+))?(?:\s.*)?$/;

const refused = reasons => ({ attested: false, reasons, signer: null, key: null, codeHealth: null });
const sha256 = /^[a-f0-9]{64}$/u;
const canary = 'enrnsldktcgccgsqewqv';
const categories = ['local', 'hosted_ci', 'direct_preview', 'cleanup'];

export function acceptanceEvidenceIssues(evidence, { headSha, baseSha, committedAt, artifactDigests, now = Date.now() }) {
  if (!evidence || evidence.head !== headSha || evidence.main !== baseSha || evidence.environment !== canary) {
    return ['Component acceptance must bind the exact head, current main and Hosted Canary.'];
  }
  const timestamp = value => typeof value === 'string' ? Date.parse(value) : NaN;
  const fresh = (value, boundary = committedAt) => timestamp(value) >= boundary && timestamp(value) <= now;
  const runtime = evidence.runtime;
  const issues = [];
  if (runtime?.function !== 'kael-sync-candidate' || !Number.isSafeInteger(runtime?.version) || runtime.version < 1
    || !sha256.test(runtime?.wasmSha256 ?? '') || !fresh(runtime?.observedAt)) {
    issues.push('The observed Canary runtime must include its version, WASM hash and current evidence date.');
  }
  for (const category of categories) {
    const record = evidence[category];
    const boundary = ['direct_preview', 'cleanup'].includes(category)
      ? Math.max(committedAt, timestamp(runtime?.observedAt)) : committedAt;
    if (record?.status !== 'PASS' || record?.category !== category || !sha256.test(record?.artifactSha256 ?? '')
      || !fresh(record?.observedAt, boundary) || artifactDigests?.[category] !== record?.artifactSha256) {
      issues.push(`Missing, stale, mismatched or misclassified ${category} evidence.`);
    }
  }
  if (!Array.isArray(evidence.criteria) || evidence.criteria.length !== 12
    || !Array.from({ length: 12 }, (_, i) => i + 1).every(id => evidence.criteria.some(row => row?.id === id
      && (row.status === 'PASS' || (id === 11 && row.status === 'NOT_APPLICABLE'))
      && sha256.test(row.artifactSha256 ?? '')))) issues.push('A mandatory component criterion is unresolved or lacks evidence.');
  if (!Array.isArray(evidence.blockers) || evidence.blockers.length) issues.push('Component acceptance has unresolved blockers.');
  return issues;
}

function acceptanceArtifacts(directory) {
  if (!directory) return {};
  const canonical = realpathSync(directory);
  return Object.fromEntries(categories.map(category => {
    const file = path.join(canonical, `${category}.json`);
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.size > 16 * 1024 * 1024) throw new Error(`Invalid ${category} evidence file.`);
    return [category, createHash('sha256').update(readFileSync(file)).digest('hex')];
  }));
}

function signersInside(repository) {
  let configured;
  try {
    configured = git(repository, ['config', '--type=path', '--get', 'gpg.ssh.allowedSignersFile']).trim();
  } catch {
    return false;
  }
  const canonical = value => {
    const resolved = path.resolve(repository, value);
    const real = existsSync(resolved) ? realpathSync.native(resolved) : resolved;
    return process.platform === 'win32' ? real.toLowerCase() : real;
  };
  const relative = path.relative(canonical(git(repository, ['rev-parse', '--show-toplevel']).trim()), canonical(configured));
  return relative !== '' && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function lineCount(text) {
  return text.replace(/\n$/, '').split('\n').length;
}

export function verifyAttestation(repository, tag, { headSha, mergeBase, baseSha, requireAcceptance = false, acceptanceDirectory = null, view }) {
  if (tag === null || tag === undefined) return refused(['No signed reviewer attestation was supplied, so structural quality has no verifiable independent verdict.']);
  if (typeof tag !== 'string' || !tag) return refused(['The reviewer attestation must name a signed git tag; a self-declared verdict is not evidence.']);
  const reference = `refs/tags/${tag}`;
  let kind;
  let peeled;
  try {
    kind = git(repository, ['cat-file', '-t', reference]).trim();
    peeled = git(repository, ['rev-parse', '--verify', `${reference}^{commit}`]).trim();
  } catch {
    return refused([`Reviewer attestation tag ${tag} does not exist.`]);
  }
  if (kind !== 'tag') return refused([`Reviewer attestation ${tag} is not an annotated, signed tag.`]);
  if (peeled !== headSha) return refused([`Reviewer attestation ${tag} covers ${peeled.slice(0, 12)}, not the frozen head ${headSha.slice(0, 12)}.`]);

  if (signersInside(repository)) return refused(['The allowed signers file is inside the repository under review, so the change under review could have written it.']);

  const checked = spawnSync('git', ['verify-tag', reference], { cwd: repository, encoding: 'utf8', env: gitEnvironment() });
  const signature = goodSignature.exec(`${checked.stdout}${checked.stderr}`);
  if (checked.status !== 0 || !signature) {
    const reason = `${checked.stderr}${checked.stdout}`.split('\n').find(line => line.trim())?.trim() ?? 'no output';
    return refused([`The signature of ${tag} was not verified against the allowed signers of this verifier: ${reason}`]);
  }
  const [, signer, key] = signature;

  const involved = git(repository, ['log', '--format=%ae%n%ce%n%GK', `${mergeBase}..${headSha}`]).split(/\r?\n/).map(line => line.trim().toLowerCase()).filter(Boolean);
  if (involved.includes(signer.toLowerCase()) || involved.includes(key.toLowerCase())) {
    return refused([`Reviewer attestation ${tag} is signed by ${signer} (${key}), which authored, committed or signed the reviewed commits.`]);
  }

  let payload;
  try {
    payload = JSON.parse(git(repository, ['for-each-ref', '--format=%(contents:subject)%0a%(contents:body)', reference]));
  } catch {
    return refused([`The message of ${tag} is not a JSON verdict.`]);
  }
  const verdict = payload?.codeHealth?.verdict;
  if (!verdictNames.has(verdict)) return refused([`The verdict signed in ${tag} must be PASS, FAIL or INSUFFICIENT_EVIDENCE.`]);
  if (requireAcceptance || payload.acceptance !== undefined) {
    const committedAt = Number(git(repository, ['show', '-s', '--format=%ct', headSha]).trim()) * 1000;
    let artifactDigests;
    try { artifactDigests = acceptanceArtifacts(acceptanceDirectory); } catch {
      return refused(['Required component evidence files could not be read.']);
    }
    const reasons = acceptanceEvidenceIssues(payload.acceptance, { headSha, baseSha, committedAt, artifactDigests });
    if (reasons.length) return refused(reasons);
  }
  const evidence = Array.isArray(payload.codeHealth.evidence) ? payload.codeHealth.evidence.map(String) : [];
  const unresolved = evidence.filter(item => {
    const match = evidenceReference.exec(item);
    if (!match || !view.has(match[1])) return true;
    const first = Number(match[2]);
    const last = Number(match[3] ?? match[2]);
    return first < 1 || last < first || last > lineCount(view.read(match[1]));
  });
  return { attested: true, reasons: [], signer, key, codeHealth: { verdict, evidence, unresolved } };
}
