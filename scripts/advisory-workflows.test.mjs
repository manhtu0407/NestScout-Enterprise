import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, symlinkSync, linkSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { boundedProcess, dependencyFixture, sbomFixture, operationCondition, ownedDirectory, scannerResult, validateMetadata, withCache, osvSource, inspectDatabase } from './advisory-workflows.mjs';
import { createHash } from 'node:crypto';
import { tools } from './tool-path.mjs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

test('the installed SVG CSS adapter preserves selectors with the patched ESM dependency chain', async () => {
  const require = createRequire(import.meta.url);
  const svgRoot = path.dirname(require.resolve('react-native-svg/package.json'));
  const svgRequire = createRequire(path.join(svgRoot, 'package.json'));
  const { default: select } = await import(pathToFileURL(svgRequire.resolve('css-select')).href);
  const source = readFileSync(path.join(svgRoot, 'src/css/css.tsx'), 'utf8');
  const adapterSource = source.slice(source.indexOf('function isTag('), source.indexOf('type FlatPseudoSelector ='));
  assert.ok(adapterSource.includes('const cssSelectOpts: Options'));
  const { transformSync } = require('@babel/core');
  const { code } = transformSync(adapterSource + '\nexport { cssSelectOpts };', {
    filename: 'svg-adapter.ts', babelrc: false, configFile: false,
    plugins: [require.resolve('@babel/plugin-transform-typescript')],
  });
  const { cssSelectOpts } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
  const root = { tag: 'svg', props: {}, children: [] };
  const group = { tag: 'g', props: { id: 'service' }, children: [], parent: root };
  const first = { tag: 'path', props: { class: 'icon active', fill: '#123456' }, children: [], parent: group };
  const second = { tag: 'path', props: { class: 'icon' }, children: [], parent: group };
  root.children.push(group);
  group.children.push(first, second);
  assert.deepEqual(select('g#service > path.icon:first-child[fill="#123456"]', root, cssSelectOpts), [first]);
  assert.deepEqual(select('path.icon:not(.active)', root, cssSelectOpts), [second]);
  assert.deepEqual(select('path + path:nth-child(2)', root, cssSelectOpts), [second]);
  assert.deepEqual(select('path[missing]', root, cssSelectOpts), []);
  assert.deepEqual(select('style', root, cssSelectOpts), []);
  assert.throws(() => select('path[', root, cssSelectOpts));
});

test('the resolved CSS parser and serializer handle bounded nesting and preserve escaped rule delimiters', async () => {
  const require = createRequire(import.meta.url);
  const svgRequire = createRequire(require.resolve('react-native-svg/package.json'));
  const selectRequire = createRequire(svgRequire.resolve('css-select'));
  const { parse, stringify } = await import(pathToFileURL(selectRequire.resolve('css-what')).href);
  const nested = ':not('.repeat(10000) + 'path' + ')'.repeat(10000);
  assert.equal(stringify(parse(nested)), nested);
  const escaped = '.scope\\{\\} body';
  assert.equal(stringify(parse(escaped)), escaped);
  assert.throws(() => parse('.scope }body{color:red}x'));
  assert.throws(() => parse('path[fill="unfinished'));
  assert.equal(stringify(parse('svg > path.icon[fill="#123456"]')), 'svg > path.icon[fill="#123456"]');
});

test('snapshot fitness rejects missing, incompatible, invalid and future metadata; stale replay is explicit', () => {
  const now = Date.parse('2026-10-25T12:00:00Z');
  const valid = { Version: 2, UpdatedAt: '2026-10-25T01:00:00Z', NextUpdate: '2026-10-25T07:00:00Z', DownloadedAt: '2026-10-25T02:00:00Z' };
  assert.equal(validateMetadata(valid, now).freshness, 'STALE_OFFLINE_SNAPSHOT');
  assert.equal(validateMetadata({ ...valid, NextUpdate: '2026-10-26T01:00:00Z' }, now).freshness, 'CURRENT_AT_INSPECTION');
  for (const value of [null, {}, { ...valid, Version: 3 }, { ...valid, UpdatedAt: 'invalid' },
    { ...valid, DownloadedAt: '2026-10-24T00:00:00Z' }, { ...valid, NextUpdate: valid.UpdatedAt },
    { ...valid, DownloadedAt: '2026-10-26T00:00:00Z' }]) assert.throws(() => validateMetadata(value, now));
});

test('scanner output and native exits must agree; empty packages/errors never mean clean', () => {
  const result = (status, object) => ({ status, stdout: JSON.stringify(object), stderr: '' });
  const pkg = { Name: 'lodash', Version: '4.17.20' };
  const clean = { Results: [{ Packages: [pkg] }] };
  const findings = { Results: [{ Packages: [pkg], Vulnerabilities: [{ VulnerabilityID: 'CVE-2021-23337', Severity: 'HIGH' }] }] };
  assert.equal(scannerResult('trivy', result(0, clean)).status, 'PASS');
  assert.equal(scannerResult('trivy', result(7, findings)).status, 'PASS_WITH_FINDINGS');
  assert.equal(scannerResult('trivy', result(0, findings)).status, 'EXIT_OUTPUT_MISMATCH');
  assert.equal(scannerResult('trivy', result(7, clean)).status, 'EXIT_OUTPUT_MISMATCH');
  assert.equal(scannerResult('trivy', result(0, { Results: [] })).status, 'NO_PACKAGES');
  assert.equal(scannerResult('trivy', result(0, {})).status, 'INVALID_SCANNER_OUTPUT');
  assert.equal(scannerResult('trivy', { status: 0, stdout: 'broken' }).status, 'INVALID_SCANNER_OUTPUT');
  assert.equal(scannerResult('trivy', { status: 1, stderr: 'first run cannot skip downloading DB' }).status, 'DATABASE_MISSING');
  for (const status of [127, 2, 126, 129, 255]) assert.equal(scannerResult('osv', result(status, {})).status, 'SCANNER_ERROR');
  assert.equal(scannerResult('osv', result(127, {})).nativeOutcome, 'GENERAL_ERROR');
  assert.equal(scannerResult('osv', result(2, {})).nativeOutcome, 'RESERVED_RESULT_ERROR');
  assert.equal(scannerResult('osv', result(129, {})).nativeOutcome, 'RESERVED_NON_RESULT_ERROR');
  assert.equal(scannerResult('osv', result(128, {})).status, 'NO_PACKAGES');
  const osv = { results: [{ packages: [{ package: { name: 'lodash', version: '4.17.20' }, vulnerabilities: [{ id: 'GHSA-id', aliases: ['CVE-2021-23337'] }] }] }] };
  const outcome = scannerResult('osv', result(1, osv));
  assert.equal(outcome.status, 'PASS_WITH_FINDINGS'); assert.equal(outcome.packages, 1);
  assert.ok(outcome.advisoryIds.includes('CVE-2021-23337'));
  assert.equal(scannerResult('osv', result(0, osv)).status, 'EXIT_OUTPUT_MISMATCH');
  assert.equal(scannerResult('osv', result(0, { results: [{ packages: [{ package: { name: 'example', version: '1' } }] }] })).status, 'PASS');
  assert.equal(scannerResult('osv', result(0, { results: [{ packages: [{}] }] })).status, 'INVALID_PACKAGE_INVENTORY');
  for (const [input, expected] of [[{ condition: 'TIMEOUT' }, 'TIMEOUT'], [{ signal: 'SIGTERM' }, 'CANCELLED'],
    [{ stderr: 'failed to download: connection refused' }, 'BLOCKED_NETWORK'], [{ stderr: 'blocked by application control policy' }, 'BLOCKED_HOST_POLICY']]) {
    assert.equal(operationCondition(input), expected);
  }
});

test('snapshot seal rejects corrupt bytes, changed metadata and a different scanner; presence is not behavioral verification', async () => {
  const base = mkdtempSync(path.join(tmpdir(), 'nestscout-db-test-'));
  const digest = bytes => createHash('sha256').update(bytes).digest('hex');
  try {
    await assert.rejects(() => inspectDatabase(base), /DATABASE_MISSING/);
    mkdirSync(path.join(base, 'cache/db'), { recursive: true });
    const metadata = JSON.stringify({ Version: 2, UpdatedAt: '2026-10-24T01:00:00Z', NextUpdate: '2026-10-25T01:00:00Z', DownloadedAt: '2026-10-24T02:00:00Z' });
    const bytes = Buffer.alloc(4096, 1);
    const db = path.join(base, 'cache/db/trivy.db');
    const seal = { origin: 'ghcr.io/aquasecurity/trivy-db:2', scannerVersion: tools.trivy.version, sha256: digest(bytes), metadataSHA256: digest(metadata) };
    writeFileSync(path.join(base, 'cache/db/metadata.json'), metadata);
    writeFileSync(db, bytes);
    const writeSeal = value => writeFileSync(path.join(base, 'snapshot.json'), JSON.stringify(value));
    writeSeal(seal);
    assert.equal((await inspectDatabase(base)).sha256, seal.sha256);
    writeFileSync(db, Buffer.alloc(4096, 2));
    await assert.rejects(() => inspectDatabase(base), /SNAPSHOT_MISMATCH/);
    writeFileSync(db, bytes);
    for (const override of [{ origin: 'untrusted.invalid/db' }, { scannerVersion: 'different' }, { metadataSHA256: '0'.repeat(64) }]) {
      writeSeal({ ...seal, ...override });
      await assert.rejects(() => inspectDatabase(base), /SNAPSHOT_MISMATCH/);
    }
    writeFileSync(db, 'corrupt');
    await assert.rejects(() => inspectDatabase(base, false), /UNSUITABLE_DATABASE_SIZE/);
  } finally { rmSync(base, { recursive: true }); }
});

test('cache paths, ownership, peer lock and symlink guards fail before scanner execution', async () => {
  const base = mkdtempSync(path.join(tmpdir(), 'nestscout-cache-test-'));
  try {
    for (const task of ['', '../peer', '/root', 'C:\\outside', 'x/y', 'a'.repeat(49)]) assert.throws(() => ownedDirectory(task, base));
    const peer = ownedDirectory('peer', base);
    await withCache('peer', () => {}, base);
    writeFileSync(path.join(peer, 'operation.lock'), 'peer lock');
    await assert.rejects(() => withCache('peer', () => assert.fail('busy cache used'), base), /CACHE_BUSY/);
    assert.equal(readFileSync(path.join(peer, 'operation.lock'), 'utf8'), 'peer lock');
    await withCache('owned', async directory => {
      await assert.rejects(() => withCache('owned', () => assert.fail('concurrent writer'), base), /CACHE_BUSY/);
      assert.ok(existsSync(path.join(directory, 'operation.lock')));
    }, base);
    const owned = ownedDirectory('owned', base);
    assert.equal(existsSync(path.join(owned, 'operation.lock')), false);
    await assert.rejects(() => withCache('owned', () => { throw new Error('operation failed'); }, base), /operation failed/);
    assert.equal(existsSync(path.join(owned, 'operation.lock')), false);
    writeFileSync(path.join(owned, 'owner.json'), '{}');
    await assert.rejects(() => withCache('owned', () => assert.fail('wrong owner'), base), /CACHE_OWNER_MISMATCH/);
    const linked = ownedDirectory('linked', base);
    await withCache('linked', () => {}, base);
    symlinkSync(peer, path.join(linked, 'cache'), process.platform === 'win32' ? 'junction' : 'dir');
    await assert.rejects(() => withCache('linked', () => assert.fail('linked descendant used'), base), /UNSAFE_CACHE_PATH/);
    const escaped = path.join(base, '.cache/advisories/escaped');
    symlinkSync(peer, escaped, process.platform === 'win32' ? 'junction' : 'dir');
    assert.throws(() => ownedDirectory('escaped', base), /UNSAFE_CACHE_PATH/);
    const unowned = ownedDirectory('unowned', base);
    writeFileSync(path.join(unowned, 'peer.txt'), 'unowned work');
    await assert.rejects(() => withCache('unowned', () => assert.fail('unowned cache claimed'), base), /CACHE_UNOWNED/);
    const unsafe = ownedDirectory('unsafe', base);
    await withCache('unsafe', () => {}, base);
    linkSync(path.join(peer, 'operation.lock'), path.join(unsafe, 'trivy.yaml'));
    await assert.rejects(() => withCache('unsafe', () => assert.fail('symlink overwritten'), base), /UNSAFE_CACHE_FILE/);
    if (process.platform === 'linux') {
      rmSync(path.join(unsafe, 'trivy.yaml'));
      symlinkSync(path.join(base, 'absent-target'), path.join(unsafe, 'trivy.yaml'));
      await assert.rejects(() => withCache('unsafe', () => assert.fail('broken symlink followed'), base), /UNSAFE_CACHE_FILE/);
    }
    assert.equal(readFileSync(path.join(peer, 'operation.lock'), 'utf8'), 'peer lock');
  } finally { rmSync(base, { recursive: true }); }
});

test('bounded real processes preserve timeout, error, cancellation and output overflow', async () => {
  assert.equal((await boundedProcess(process.execPath, ['-e', 'console.log("ok")'], { timeout: 5000 })).status, 0);
  const timeout = await boundedProcess(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { timeout: 100 });
  assert.equal(timeout.condition, 'TIMEOUT');
  assert.equal(scannerResult('osv', timeout).status, 'TIMEOUT');
  const overflow = await boundedProcess(process.execPath, ['-e', 'process.stdout.write("x".repeat(100000))'], { limit: 10 });
  assert.equal(overflow.condition, 'OUTPUT_LIMIT');
  assert.equal((await boundedProcess(path.join(tmpdir(), 'nestscout-no-such-binary'), [])).condition, 'MISSING_BINARY');
});

test('termination escalates for an uncooperative scanner and releases its cache lock', async () => {
  const base = mkdtempSync(path.join(tmpdir(), 'nestscout-termination-test-'));
  try {
    for (const condition of ['TIMEOUT', 'OUTPUT_LIMIT']) {
      const task = condition === 'TIMEOUT' ? 'timeout' : 'overflow';
      const code = `process.on('SIGTERM', () => {});
        setTimeout(() => process.exit(42), 5000);
        ${condition === 'OUTPUT_LIMIT' ? 'setInterval(() => process.stdout.write("x".repeat(4096)), 100);' : ''}`;
      const started = performance.now();
      const result = await withCache(task, () => boundedProcess(process.execPath, ['-e', code], {
        timeout: condition === 'TIMEOUT' ? 1000 : 5000, terminationGrace: 100, limit: 10,
      }), base);
      assert.equal(result.condition, condition);
      assert.ok(performance.now() - started < 4000, 'Child must close before its voluntary exit');
      if (process.platform === 'linux') assert.equal(result.signal, 'SIGKILL', 'Ignored SIGTERM must escalate');
      assert.equal(existsSync(path.join(ownedDirectory(task, base), 'operation.lock')), false);
      await withCache(task, () => {}, base);
    }
    const cooperative = await boundedProcess(process.execPath, ['-e',
      'process.on("SIGTERM", () => process.exit(23)); setInterval(() => {}, 1000);'], { timeout: 1000, terminationGrace: 500 });
    assert.equal(cooperative.condition, 'TIMEOUT');
    if (process.platform === 'linux') assert.equal(cooperative.status, 23, 'Cooperative child may exit during the grace period');
  } finally { rmSync(base, { recursive: true }); }
});

test('fixtures contain immutable non-executable package evidence; Windows source workflow never launches OSV', async () => {
  assert.equal(JSON.parse(dependencyFixture).packages['node_modules/lodash'].version, '4.17.20');
  assert.equal(JSON.parse(sbomFixture).components[0].purl, 'pkg:npm/lodash@4.17.20');
  if (process.platform !== 'linux') await assert.rejects(() => osvSource('denied'), /BLOCKED_HOST_POLICY/);
});
