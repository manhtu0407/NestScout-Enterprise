import path from 'node:path';
import { root } from './tool-path.mjs';
import { git } from './repository-files.mjs';

const narrativeFormat = /\.(?:md|markdown|rtf|docx?|odt|pdf|zip)$/i;
const looseFormat = /\.(?:txt|html?)$/i;
const narrativeName = /(?:^|[-_.])(?:reports?|audits?|acceptance|completion|postmortem|retrospective|handoff|verdict|findings|transcript|pass-record)(?:[-_.]|$)/i;
const dependencyDirectory = /(?:^|\/)node_modules\/$/;
const toolCache = '.cache/tools/';

function narrativeFile(file) {
  if (file.startsWith(toolCache) || /(?:^|\/)node_modules\//.test(file)) return false;
  if (narrativeFormat.test(file)) return true;
  const name = path.posix.basename(file);
  return looseFormat.test(name) && narrativeName.test(name.replace(/\.[^.]+$/, ''));
}

function ignoredNarratives(repository) {
  const entries = git(repository, ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z']).split('\0').filter(Boolean);
  const found = [];
  for (const entry of entries) {
    if (!entry.endsWith('/')) {
      if (narrativeFile(entry)) found.push(entry);
    } else if (!dependencyDirectory.test(entry) && !entry.startsWith(toolCache)) {
      const inner = git(repository, ['ls-files', '--others', '--ignored', '--exclude-standard', '-z', '--', entry]).split('\0').filter(Boolean);
      for (const file of inner) if (narrativeFile(file)) found.push(file);
    }
  }
  return found;
}

export function checkTestArtifacts(repository = root) {
  const files = git(repository, ['ls-files', '--cached', '-z']).split('\0').filter(Boolean);
  const artifacts = files.filter(file =>
    /^(?:\.cache|graphify-out|(?:apps\/mobile\/)?(?:coverage|\.expo)|services\/kael-core\/durable\/target|supabase\/(?:\.temp|\.branches|backups))(?:\/|$)/i.test(file));
  if (artifacts.length) {
    throw new Error(`EPHEMERAL artifacts must not be tracked: ${artifacts.map(file => JSON.stringify(file)).join(', ')}`);
  }
  const ignored = ignoredNarratives(repository);
  if (ignored.length) {
    throw new Error(`Ignored narrative or archive files hide reports from review; keep evidence outside the repository: ${ignored.map(file => JSON.stringify(file)).join(', ')}`);
  }
}
