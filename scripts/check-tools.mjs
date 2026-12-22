import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, copyFileSync, lstatSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { root, toolPath } from './tool-path.mjs';
import { scanStaged, secretScanOptions, secretScanEnvironment } from './scan-staged.mjs';
import { git, repositoryFiles } from './repository-files.mjs';
import { gitEnvironment } from './git-environment.mjs';
import { parseDocument } from 'yaml';

const run = (name, args) => execFileSync(toolPath(name), args, { cwd: root, env: secretScanEnvironment(), stdio: 'inherit' });

const trustedTriggers = new Set(['pull_request', 'push', 'workflow_dispatch', 'workflow_call']);
const pinnedAction = /^(?:[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_./-]+)?@[a-f0-9]{40}|docker:\/\/\S+@sha256:[a-f0-9]{64}|\.\/\S+)$/;
const readOnly = value => value === 'read-all' || (value && typeof value === 'object' && !Array.isArray(value)
  && Object.values(value).every(level => level === 'read' || level === 'none'));

const releaseWorkflow = '.github/workflows/release-version.yml';
const contentsWriter = value => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).join() === 'contents' && value.contents === 'write';

const reviewWorkflow = '.github/workflows/claude-review.yml';
const reviewGrant = { contents: 'read', 'id-token': 'write', 'pull-requests': 'write' };
const reviewCondition = [
  "github.repository == 'manhtu0407/NestScout-Enterprise' &&",
  "((github.event_name == 'pull_request' &&",
  '!github.event.pull_request.draft &&',
  'github.event.pull_request.head.repo.full_name == github.repository &&',
  "github.actor != 'dependabot[bot]') ||",
  "(github.event_name == 'issue_comment' &&",
  'github.event.issue.pull_request &&',
  "contains(github.event.comment.body, '@claude review') &&",
  `contains(fromJSON('["OWNER","MEMBER","COLLABORATOR"]'), github.event.comment.author_association)))`,
].join(' ');
const reviewCommenter = value => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === Object.keys(reviewGrant).length
  && Object.entries(reviewGrant).every(([scope, level]) => value[scope] === level);

export function workflowPolicyViolations(text, file = '') {
  const document = parseDocument(text, { uniqueKeys: true });
  const workflow = document.toJS();
  const found = [];
  if (document.errors.length || !workflow || typeof workflow !== 'object') return ['workflow is not a valid YAML mapping'];
  const on = workflow.on;
  const triggers = typeof on === 'string' ? { [on]: null } : Array.isArray(on) ? Object.fromEntries(on.map(name => [name, null])) : on;
  if (!triggers || typeof triggers !== 'object' || !Object.keys(triggers).length) found.push('workflow needs explicit triggers');
  const isReviewWorkflow = file === reviewWorkflow;
  for (const [name, config] of Object.entries(triggers ?? {})) {
    if (!trustedTriggers.has(name) && !(isReviewWorkflow && name === 'issue_comment')) found.push(`untrusted trigger: ${name}`);
    if (name === 'push' && (!Array.isArray(config?.branches) || config.branches.join() !== 'main' || config.tags || config['tags-ignore'] || config['branches-ignore'])) {
      found.push('push must be limited to branches: [main]');
    }
  }
  const isReleaseWorkflow = file === releaseWorkflow;
  if (isReleaseWorkflow && (Object.keys(triggers ?? {}).join() !== 'push' || Object.keys(workflow.jobs ?? {}).join() !== 'release')) {
    found.push('the release workflow must have only the push trigger and the release job');
  }
  if (isReviewWorkflow && (Object.keys(triggers ?? {}).sort().join() !== 'issue_comment,pull_request' || Object.keys(workflow.jobs ?? {}).join() !== 'review'
    || triggers.pull_request?.types?.join() !== 'opened,ready_for_review' || triggers.issue_comment?.types?.join() !== 'created' || workflow.jobs?.review?.if !== reviewCondition)) {
    found.push('the review workflow must keep its exact trigger types and review job condition');
  }
  if (!readOnly(workflow.permissions)) found.push('top-level permissions must be explicit and read-only');
  const jobs = workflow.jobs && typeof workflow.jobs === 'object' ? Object.entries(workflow.jobs) : [];
  if (!jobs.length) found.push('workflow has no jobs');
  for (const [id, job] of jobs) {
    if (job?.permissions !== undefined && !readOnly(job.permissions) && !(isReleaseWorkflow && id === 'release' && contentsWriter(job.permissions))
      && !(isReviewWorkflow && id === 'review' && reviewCommenter(job.permissions))) found.push(`job ${id}: permissions must be read-only`);
    if (typeof job?.uses === 'string' && !pinnedAction.test(job.uses)) found.push(`job ${id}: reusable workflow is not immutably pinned`);
    for (const [index, step] of (Array.isArray(job?.steps) ? job.steps : []).entries()) {
      if (typeof step?.uses === 'string' && !pinnedAction.test(step.uses)) found.push(`job ${id} step ${index + 1}: action is not pinned to a full commit SHA`);
    }
  }
  return found;
}

export function checkWorkflowPolicy(repository = root) {
  for (const { file, state, content } of repositoryFiles(repository).filter(item => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(item.file))) {
    const violations = workflowPolicyViolations(new TextDecoder('utf-8', { fatal: true }).decode(content), file);
    if (violations.length) throw new Error(`Unsafe ${state} workflow ${file}: ${violations.join('; ')}.`);
  }
}

export function checkWorkflows(repository = root, stdio = 'inherit') {
  checkWorkflowPolicy(repository);
  const inspected = new Map();
  const workflows = repositoryFiles(repository).filter(item => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(item.file));
  if (!workflows.length) throw new Error('No repository workflows found.');
  for (const { file, state, content } of workflows) {
    if (inspected.get(file)?.equals(content)) continue;
    try {
      execFileSync(toolPath('actionlint'), ['-color', '-shellcheck=', '-pyflakes=', '-stdin-filename', file, '-'], {
        cwd: repository, env: gitEnvironment(), input: content, stdio: ['pipe', stdio, stdio],
      });
    } catch (error) {
      throw new Error(`Invalid ${state} workflow ${file} (actionlint exit ${error.status ?? 'unavailable'}).`, { cause: error });
    }
    inspected.set(file, content);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const mode = process.argv[2];
  if (process.argv.length !== 3) throw new Error('Use workflows or secrets.');
  if (mode === 'workflows') {
    checkWorkflows();
  } else if (mode === 'secrets') {
    scanStaged(root);
    run('gitleaks', ['git', ...secretScanOptions, '--log-opts=--all', root]);
    const files = git(root, ['ls-files', '--cached', '--others', '--exclude-standard', '-z']).split('\0').filter(Boolean);
    const directory = mkdtempSync(path.join(tmpdir(), 'nestscout-secret-scan-'));
    try {
      for (const file of new Set(files)) {
        const destination = path.resolve(directory, file);
        if (!destination.startsWith(directory + path.sep)) throw new Error('Invalid file path.');
        mkdirSync(path.dirname(destination), { recursive: true });
        try {
          const source = path.join(root, file);
          if (!lstatSync(source).isFile()) throw new Error(`Only regular files may be scanned: ${file}`);
          copyFileSync(source, destination);
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
      }
      run('gitleaks', ['dir', ...secretScanOptions, directory]);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  } else {
    throw new Error('Use workflows or secrets. Run npm run tools:install first.');
  }
}
