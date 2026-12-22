import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { hostedTargets } from '../apps/mobile/src/lib/environment-targets.ts';
import { root } from './tool-path.mjs';

export const canary = hostedTargets.canary;

export function validateCanaryProject(project) {
  if (project?.ref !== canary.ref || project.organization_id !== canary.organization
    || project.name !== 'NestScout-Canary' || project.region !== canary.region || project.status !== 'ACTIVE_HEALTHY'
    || project.database?.host !== `db.${canary.ref}.supabase.co`) throw new Error('Canary project identity mismatch.');
  return project;
}

export function assertCanaryUrl(value, suffix = '') {
  if (typeof value !== 'string' || value !== canary.origin + suffix) throw new Error('Canary destination mismatch. Production testing is forbidden.');
  return value;
}

export function validateCanaryAdminKey(key) {
  let claims;
  try { claims = JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString('utf8')); } catch { throw new Error('Invalid Canary administrative credential.'); }
  if (claims.role !== 'service_role' || claims.ref !== canary.ref || !Number.isFinite(claims.exp) || claims.exp * 1000 <= Date.now()) throw new Error('Administrative credential is not scoped to Canary or has expired.');
  return key;
}

export function canaryKeys(includeAdmin = false, environment = process.env) {
  if (environment.NESTSCOUT_CANARY_URL !== undefined || environment.NESTSCOUT_CANARY_PUBLISHABLE_KEY !== undefined) {
    assertCanaryUrl(environment.NESTSCOUT_CANARY_URL);
    const publishable = environment.NESTSCOUT_CANARY_PUBLISHABLE_KEY;
    if (!/^sb_publishable_[A-Za-z0-9_-]+$/u.test(publishable ?? '')) throw new Error('Canary publishable key is missing or invalid.');
    if (!includeAdmin) return { publishable };
    return { publishable, admin: validateCanaryAdminKey(environment.NESTSCOUT_CANARY_SERVICE_ROLE_KEY ?? '') };
  }
  const snapshot = JSON.parse(canaryVaultValue('identity'));
  validateCanaryProject(snapshot);
  const verifiedAt = Date.parse(snapshot.verifiedAt);
  if (!Number.isFinite(verifiedAt) || verifiedAt > Date.now() + 300000) throw new Error('Canary bootstrap identity timestamp is invalid.');
  const publishable = canaryVaultValue('publishable-key');
  if (!/^sb_publishable_[A-Za-z0-9_-]+$/u.test(publishable) || createHash('sha256').update(publishable).digest('hex') !== snapshot.publishableSha256) throw new Error('Canary publishable credential identity mismatch.');
  if (!includeAdmin) return { publishable };
  const admin = validateCanaryAdminKey(canaryVaultValue('service-role'));
  if (createHash('sha256').update(admin).digest('hex') !== snapshot.adminSha256) throw new Error('Canary administrative credential identity mismatch.');
  return { publishable, admin };
}

export function previewProcessEnvironment(source) {
  return Object.fromEntries(Object.entries(source).filter(([name]) => /^(?:PATH|PATHEXT|SYSTEMROOT|WINDIR|TEMP|TMP|USERPROFILE|HOMEDRIVE|HOMEPATH|HOME|LOCALAPPDATA|APPDATA|PROGRAMFILES|PROGRAMFILES\(X86\)|PROGRAMDATA|COMSPEC)$/i.test(name)));
}

export function productionPublishableKey(environment) {
  const publishable = environment.NESTSCOUT_PRODUCTION_PUBLISHABLE_KEY ?? vaultValue('NestScout-Production:publishable-key',
    'Production publishable key is missing; set NESTSCOUT_PRODUCTION_PUBLISHABLE_KEY or the owner vault entry.');
  if (!/^sb_publishable_[A-Za-z0-9_-]+$/u.test(publishable)) throw new Error('Production publishable key is missing or invalid.');
  return publishable;
}

function canaryVaultValue(name) {
  if (!['database-password', 'publishable-key', 'service-role', 'identity'].includes(name)) throw new Error('Unapproved credential target.');
  return vaultValue('NestScout-Canary:' + name, 'Canary configuration is missing; set the Canary environment variables or use the existing owner vault.');
}

function vaultValue(target, missing) {
  if (process.platform !== 'win32') throw new Error(missing);
  const script = `Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class NsCanaryRead {
 [DllImport("advapi32.dll", EntryPoint="CredReadW", CharSet=CharSet.Unicode)] public static extern bool Read(string target,int type,int flags,out IntPtr ptr);
 [DllImport("advapi32.dll")] public static extern void CredFree(IntPtr ptr);
 [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] public struct Record { public uint Flags; public uint Type; public string TargetName; public string Comment; public long LastWritten; public uint Size; public IntPtr Blob; }
}
'@
$p=[IntPtr]::Zero
if(-not [NsCanaryRead]::Read('${target}',1,0,[ref]$p)){exit 1}
try {$r=[Runtime.InteropServices.Marshal]::PtrToStructure($p,[type][NsCanaryRead+Record]); $b=New-Object byte[] $r.Size; [Runtime.InteropServices.Marshal]::Copy($r.Blob,$b,0,$b.Length); [Console]::Write([Text.Encoding]::UTF8.GetString($b)); [Array]::Clear($b,0,$b.Length)} finally {[NsCanaryRead]::CredFree($p)}`;
  try {
    return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { encoding: 'utf8', windowsHide: true, timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch { throw new Error(missing); }
}

export const canaryDatabasePassword = () => process.env.NESTSCOUT_CANARY_DATABASE_PASSWORD || canaryVaultValue('database-password');

function canaryDatabaseConnection() {
  const password = canaryDatabasePassword();
  const certificate = JSON.parse(readFileSync(new URL('./fixtures/supabase-root-2021.json', import.meta.url), 'utf8'));
  if (createHash('sha256').update(certificate.pem).digest('hex') !== certificate.sha256) throw new Error('Canary CA integrity mismatch.');
  const cache = path.join(root, '.cache');
  mkdirSync(cache, { recursive: true });
  if (lstatSync(cache).isSymbolicLink()) throw new Error('Canary CA cache must not be linked.');
  const caPath = path.join(cache, 'supabase-canary-ca.crt');
  if (!existsSync(caPath)) writeFileSync(caPath, certificate.pem, { flag: 'wx' });
  if (lstatSync(caPath).isSymbolicLink() || createHash('sha256').update(readFileSync(caPath)).digest('hex') !== certificate.sha256) throw new Error('Canary CA cache integrity mismatch.');
  return { url: `postgresql://postgres.${canary.ref}@aws-0-ap-northeast-2.pooler.supabase.com:6543/postgres?sslmode=verify-full`,
    env: { ...previewProcessEnvironment(process.env), PGPASSWORD: password, PGSSLROOTCERT: caPath, NODE_EXTRA_CA_CERTS: caPath } };
}

export function canaryDatabaseQuery(sql) {
  return runCanaryDatabaseQuery([sql]);
}

export function canaryDatabaseQueryFile(file) {
  return runCanaryDatabaseQuery(['--file', file]);
}

function runCanaryDatabaseQuery(input) {
  const connection = canaryDatabaseConnection();
  try {
    return parseCanaryQueryOutput(execFileSync(process.execPath, [path.join(root, 'node_modules/supabase/dist/supabase.js'), 'db', 'query', '--db-url', connection.url, ...input, '--output', 'json'], {
      cwd: root, env: connection.env, encoding: 'utf8', timeout: 60000, maxBuffer: 4 * 1024 * 1024, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    }));
  } catch (error) {
    const detail = String(error.stderr ?? '');
    const reason = /network is unreachable|no route|connectex|dial tcp/i.test(detail) ? 'NETWORK_UNREACHABLE'
      : /password authentication failed/i.test(detail) ? 'DATABASE_AUTH_FAILED'
        : /no such host|hostname|dns/i.test(detail) ? 'DNS_FAILED' : 'DATABASE_REQUEST_FAILED';
    throw new Error(`Canary database request failed (${reason}); upstream credential-bearing details withheld.`);
  }
}

export function parseCanaryQueryOutput(output) {
  const value = output.trim();
  if (/^(?:DELETE \d+|UPDATE \d+|INSERT \d+ \d+|CREATE TABLE|CREATE FUNCTION|ALTER TABLE|DO|BEGIN|COMMIT)$/u.test(value)) return [];
  const rows = JSON.parse(value);
  if (!Array.isArray(rows)) throw new Error('Unrecognized Canary query result.');
  return rows;
}

export function canaryAccountIdentity() {
  const branch = execFileSync('git', ['symbolic-ref', 'HEAD'], { cwd: root, env: previewProcessEnvironment(process.env), encoding: 'utf8' }).trim();
  return { id: canary.ref, environment: 'hosted-canary', branch, endpoints: { 'rest.http': { url: canary.origin } } };
}

export function canaryAccountRuntime() {
  const keys = canaryKeys(true);
  const identity = canaryAccountIdentity();
  return {
    runtime: { verify: () => identity, status: () => ({ identity, endpoints: identity.endpoints, env: { SERVICE_ROLE_KEY: keys.admin, PUBLISHABLE_KEY: keys.publishable } }) },
    database: { identity: canary.ref, query: sql => {
      const rows = canaryDatabaseQuery(sql);
      if (!Array.isArray(rows)) throw new Error('Unrecognized Canary database response.');
      if (!rows.length) return '';
      const value = Object.values(rows[0])[0];
      return value === null || value === undefined ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
    } },
  };
}
