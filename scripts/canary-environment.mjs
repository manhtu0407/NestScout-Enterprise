import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { hostedTargets } from '../apps/mobile/src/lib/environment-targets.ts';
import { root } from './tool-path.mjs';
import { fileURLToPath } from 'node:url';
import { redactDiagnostic } from './supabase-local.mjs';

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

export function canaryCli(args) {
  const allowed = [
    ['projects', 'list'],
    ['projects', 'api-keys', '--project-ref', canary.ref],
    ['projects', 'api-keys', '--project-ref', canary.ref, '--reveal'],
  ];
  if (!allowed.some(value => JSON.stringify(value) === JSON.stringify(args))) throw new Error('Unapproved Canary discovery command.');
  try {
    return JSON.parse(execFileSync(process.execPath, [path.join(root, 'node_modules/supabase/dist/supabase.js'), ...args, '--output', 'json'], {
      cwd: root, encoding: 'utf8', timeout: 60000, maxBuffer: 4 * 1024 * 1024, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    }));
  } catch { throw new Error('Canary management discovery failed; upstream credential-bearing details withheld.'); }
}

export function verifiedCanary() {
  const projects = canaryCli(['projects', 'list']);
  if (!Array.isArray(projects)) throw new Error('Unrecognized project inventory.');
  return validateCanaryProject(projects.find(project => project.ref === canary.ref));
}

export function validateCanaryAdminKey(key) {
  let claims;
  try { claims = JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString('utf8')); } catch { throw new Error('Invalid Canary administrative credential.'); }
  if (claims.role !== 'service_role' || claims.ref !== canary.ref || !Number.isFinite(claims.exp) || claims.exp * 1000 <= Date.now()) throw new Error('Administrative credential is not scoped to Canary or has expired.');
  return key;
}

export function canaryKeys(includeAdmin = false) {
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

export function bootstrapCanaryKeys() {
  const project = verifiedCanary();
  const keys = canaryCli(['projects', 'api-keys', '--project-ref', canary.ref, '--reveal']);
  if (!Array.isArray(keys)) throw new Error('Unrecognized Canary key inventory.');
  const publishable = keys.find(key => key.api_key?.startsWith('sb_publishable_'))?.api_key;
  const admin = keys.find(key => key.name === 'service_role')?.api_key;
  if (!publishable || !admin) throw new Error('Canary-scoped keys unavailable.');
  validateCanaryAdminKey(admin);
  verifiedCanary();
  const snapshot = { ...project, verifiedAt: new Date().toISOString(), publishableSha256: createHash('sha256').update(publishable).digest('hex'), adminSha256: createHash('sha256').update(admin).digest('hex') };
  writeCanaryVault({ 'publishable-key': publishable, 'service-role': admin, identity: JSON.stringify(snapshot) });
  return { environment: 'hosted-canary', project: canary.ref, verifiedAt: snapshot.verifiedAt, credentialStore: 'current-user Windows vault' };
}

export function previewProcessEnvironment(source) {
  return Object.fromEntries(Object.entries(source).filter(([name]) => /^(?:PATH|PATHEXT|SYSTEMROOT|WINDIR|TEMP|TMP|USERPROFILE|HOMEDRIVE|HOMEPATH|HOME|LOCALAPPDATA|APPDATA|PROGRAMFILES|PROGRAMFILES\(X86\)|PROGRAMDATA|COMSPEC)$/i.test(name)));
}

function canaryVaultValue(name) {
  if (!['database-password', 'publishable-key', 'service-role', 'identity'].includes(name)) throw new Error('Unapproved credential target.');
  if (process.platform !== 'win32') throw new Error('Canary database credential requires the approved Windows vault.');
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
if(-not [NsCanaryRead]::Read('NestScout-Canary:${name}',1,0,[ref]$p)){exit 1}
try {$r=[Runtime.InteropServices.Marshal]::PtrToStructure($p,[type][NsCanaryRead+Record]); $b=New-Object byte[] $r.Size; [Runtime.InteropServices.Marshal]::Copy($r.Blob,$b,0,$b.Length); [Console]::Write([Text.Encoding]::UTF8.GetString($b)); [Array]::Clear($b,0,$b.Length)} finally {[NsCanaryRead]::CredFree($p)}`;
  try {
    return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { encoding: 'utf8', windowsHide: true, timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch { throw new Error('Canary database vault credential unavailable.'); }
}

export const canaryDatabasePassword = () => canaryVaultValue('database-password');

function writeCanaryVault(values) {
  if (process.platform !== 'win32') throw new Error('The current credential bootstrap adapter requires Windows.');
  const script = `Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class NsCanaryWrite {
 [DllImport("advapi32.dll", EntryPoint="CredWriteW", CharSet=CharSet.Unicode)] public static extern bool Write(ref Record credential,uint flags);
 [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] public struct Record { public uint Flags; public uint Type; public string TargetName; public string Comment; public long LastWritten; public uint Size; public IntPtr Blob; public uint Persist; public uint AttributeCount; public IntPtr Attributes; public string TargetAlias; public string UserName; }
}
'@
$ErrorActionPreference='Stop'
$values=[Console]::In.ReadToEnd() | ConvertFrom-Json
foreach($name in @('publishable-key','service-role','identity')) {
 $bytes=[Text.Encoding]::UTF8.GetBytes([string]$values.$name)
 $blob=[Runtime.InteropServices.Marshal]::AllocHGlobal($bytes.Length)
 try {
  [Runtime.InteropServices.Marshal]::Copy($bytes,0,$blob,$bytes.Length)
  $record=New-Object NsCanaryWrite+Record
  $record.Type=1;$record.TargetName='NestScout-Canary:'+$name;$record.UserName='NestScout-Canary';$record.Persist=2;$record.Size=$bytes.Length;$record.Blob=$blob
  if(-not [NsCanaryWrite]::Write([ref]$record,0)){throw 'Canary credential write failed'}
 } finally {[Runtime.InteropServices.Marshal]::FreeHGlobal($blob);[Array]::Clear($bytes,0,$bytes.Length)}
}`;
  try {
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], {
      input: JSON.stringify(values), encoding: 'utf8', windowsHide: true, timeout: 30000, stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch { throw new Error('Canary credential bootstrap failed; credential-bearing details withheld.'); }
}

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
  const connection = canaryDatabaseConnection();
  try {
    return parseCanaryQueryOutput(execFileSync(process.execPath, [path.join(root, 'node_modules/supabase/dist/supabase.js'), 'db', 'query', '--db-url', connection.url, sql, '--output', 'json'], {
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

export function canarySchemaTests(file) {
  if (file !== undefined && !/^[a-z][a-z0-9-]*\.test\.sql$/u.test(file)) throw new Error('Unapproved Canary schema test path.');
  const connection = canaryDatabaseConnection();
  const args = ['test', 'db', '--db-url', connection.url];
  if (file) args.push(path.join(root, 'supabase/tests/database', file));
  try {
    return execFileSync(process.execPath, [path.join(root, 'node_modules/supabase/dist/supabase.js'), ...args], {
      cwd: root, env: connection.env, encoding: 'utf8', timeout: 2700000, maxBuffer: 32 * 1024 * 1024, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    const output = redactDiagnostic(`${error.stdout ?? ''}\n${error.stderr ?? ''}`).replaceAll(connection.env.PGPASSWORD, '[redacted]');
    const file = path.join(root, '.cache', 'canary-schema-failure.log');
    writeFileSync(file, output, { mode: 0o600 });
    throw new Error('Canary pgTAP execution failed; sanitized diagnostics are in .cache/canary-schema-failure.log.');
  }
}

export function parseCanaryQueryOutput(output) {
  const value = output.trim();
  if (/^(?:DELETE \d+|UPDATE \d+|INSERT \d+ \d+|CREATE TABLE|CREATE FUNCTION|ALTER TABLE|DO|BEGIN|COMMIT)$/u.test(value)) return [];
  const rows = JSON.parse(value);
  if (!Array.isArray(rows)) throw new Error('Unrecognized Canary query result.');
  return rows;
}

export function canaryAccountRuntime() {
  const keys = canaryKeys(true);
  const branch = execFileSync('git', ['symbolic-ref', 'HEAD'], { cwd: root, env: previewProcessEnvironment(process.env), encoding: 'utf8' }).trim();
  const identity = { id: canary.ref, environment: 'hosted-canary', branch, endpoints: { 'rest.http': { url: canary.origin } } };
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

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv[2] === 'bootstrap' && process.argv.length === 3) console.log(JSON.stringify(bootstrapCanaryKeys()));
    else if (process.argv[2] === 'schema-test' && process.argv.length <= 4) console.log(canarySchemaTests(process.argv[3]));
    else throw new Error('Use bootstrap from the owner setup context or schema-test [test-file] from the Canary context.');
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
