import { createHash } from 'node:crypto';
import path from 'node:path';
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { root } from './tool-path.mjs';

export const commitPattern = /^[0-9a-f]{40}$/;
export const digestPattern = /^[0-9a-f]{64}$/;
export const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function digestText(text) {
  return createHash('sha256').update(text).digest('hex');
}

export function isInside(file, directory) {
  const relative = path.relative(directory, file);
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function lstatExists(file) {
  try {
    lstatSync(file);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

export function resolvedLocation(file) {
  const missing = [];
  let existing = path.resolve(file);
  while (!lstatExists(existing)) {
    missing.unshift(path.basename(existing));
    const parent = path.dirname(existing);
    if (parent === existing) break;
    existing = parent;
  }
  try {
    return path.join(realpathSync.native(existing), ...missing);
  } catch {
    throw new Error('Quality evidence path cannot be resolved safely.');
  }
}

export function assertEvidenceOutsideRepository(file, repository = root) {
  if (isInside(resolvedLocation(file), realpathSync.native(repository))) throw new Error('Write quality evidence outside the repository.');
  return path.resolve(file);
}

export const evidenceKinds = Object.freeze({ schema: 2, kind: 'nqh-external-evidence', approvalKind: 'nqh-approval', maxBytes: 1_000_000, maxArtifactBytes: 64_000_000, maxAgeMs: 7 * 24 * 60 * 60 * 1000, skewMs: 5 * 60 * 1000 });

export function regularExternalFile(file, label, repository) {
  if (typeof file !== 'string' || !path.isAbsolute(file)) return `${label} must be an absolute path`;
  let stats;
  try { stats = lstatSync(file); } catch { return `${label} does not exist`; }
  if (stats.isSymbolicLink() || !stats.isFile()) return `${label} is not a regular file (symbolic links are refused)`;
  if (stats.size > evidenceKinds.maxBytes) return `${label} is larger than ${evidenceKinds.maxBytes} bytes`;
  if (isInside(realpathSync(file), realpathSync(repository))) return `${label} is inside the checkout`;
  return null;
}

export function readStableFile(file, limit) {
  let descriptor = null;
  try {
    const named = lstatSync(file);
    if (named.isSymbolicLink() || !named.isFile()) return { defect: 'is not a regular file (symbolic links are refused)' };
    descriptor = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    const opened = fstatSync(descriptor);
    if (named.ino === 0 || opened.ino === 0) return { defect: 'identity cannot be established on this filesystem' };
    if (!opened.isFile() || opened.ino !== named.ino || opened.dev !== named.dev) return { defect: 'changed while it was being opened' };
    if (opened.size > limit) return { defect: `is larger than ${limit} bytes` };
    const buffer = Buffer.alloc(opened.size + 1);
    const length = readSync(descriptor, buffer, 0, buffer.length, 0);
    if (length !== opened.size) return { defect: 'changed while it was being read' };
    return { buffer: buffer.subarray(0, length) };
  } catch {
    return { defect: 'could not be read' };
  } finally {
    if (descriptor !== null) closeSync(descriptor);
  }
}

export function sameKeys(value, keys) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join() === [...keys].sort().join();
}

export function collectStrings(value, location, out) {
  if (typeof value === 'string') out.push([location, value]);
  else if (Array.isArray(value)) value.forEach((item, index) => collectStrings(item, `${location}[${index}]`, out));
  else if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) collectStrings(value[key], `${location}.${key}`, out);
  }
  return out;
}
