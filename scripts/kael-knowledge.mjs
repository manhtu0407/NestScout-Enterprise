import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import os from 'node:os';
import { knowledgeSeedSnapshot, knowledgeSnapshot, sourceRegistry } from '../services/kael-core/src/knowledge-sources.ts';
import { createEdgeVisionDomain } from '../services/kael-core/src/gateway.ts';
import { embedDocuments, embeddingModels, embedQuery } from '../services/kael-core/src/perplexity.ts';
import { canonicalJson, fingerprint } from '../services/kael-core/src/policy.ts';
import { examApproved, examIssues, loadExam } from './kael-live-evaluation.mjs';
import { databaseContainer } from './postgresql-clients.mjs';
import { localRuntime, localEnvironment, requireLocal, safeDiagnostic, withLocalLock } from './supabase-local.mjs';
import { dockerTarget } from './tool-doctor.mjs';

export function sqlLiteral(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

export function knowledgeSeedSql(snapshot) {
  return snapshot.map(({ content_hash, normalized_text, normalized_aliases, corpus_version, ...source }) => {
    const aliases = `array[${normalized_aliases.map(sqlLiteral).join(',')}]::text[]`;
    return `select nestscout_private.ingest_kael_knowledge(${sqlLiteral(canonicalJson(source))}, ${sqlLiteral(normalized_text)}, ${aliases}, ${sqlLiteral(corpus_version)});`;
  }).join('\n');
}

export function localKnowledgeDatabase() {
  const runtime = localRuntime();
  const verified = runtime.verify();
  const status = runtime.status();
  requireLocal(verified.id === status.identity.id, 'Local stack identity changed.');
  const target = dockerTarget();
  const command = (args, input) => {
    const result = spawnSync('docker', ['--context', target.context, ...args], {
      env: localEnvironment(process.env), encoding: 'utf8', input, timeout: 60000,
      maxBuffer: 16 * 1024 * 1024, shell: false, windowsHide: true,
    });
    requireLocal(!result.error && !result.signal && result.status === 0, `Knowledge SQL failed (exit ${result.status ?? 'unavailable'}): ${String(result.stderr).replace(/DETAIL:[\s\S]*/m, '').slice(0, 1000)}`);
    return result.stdout;
  };
  const ids = command(['ps', '--filter', `label=com.supabase.stack=${verified.id}`, '--format', '{{.ID}}']).trim().split(/\s+/);
  const containers = JSON.parse(command(['inspect', ...ids]));
  const databases = status.services.filter(service => service.service === 'database');
  requireLocal(databases.length === 1, 'Expected one owned database service.');
  const container = databaseContainer(containers, { ...verified, databaseInstance: databases[0].id });
  const sqlArgs = ['exec', '-i', container, 'psql', '-X', '-w', '-h', '127.0.0.1', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-Atq', '-f', '-'];
  return {
    query(sql) {
      requireLocal(runtime.verify().id === verified.id, 'Local stack changed before SQL.');
      const result = command(sqlArgs, sql);
      requireLocal(runtime.verify().id === verified.id, 'Local stack changed after SQL.');
      return result;
    },
    concurrentTransaction(sql) {
      requireLocal(runtime.verify().id === verified.id, 'Local stack changed before concurrent SQL.');
      const child = spawn('docker', ['--context', target.context, ...sqlArgs], { env: localEnvironment(process.env), shell: false, windowsHide: true, timeout: 45000 });
      let ended = false;
      const done = new Promise((resolve, reject) => {
        let text = '';
        child.stdout.on('data', chunk => { text += chunk; });
        child.stderr.resume();
        child.on('error', reject);
        child.stdin.on('error', reject);
        child.on('close', (code, signal) => {
          try {
            requireLocal(code === 0 && !signal, 'Concurrent knowledge SQL failed.');
            requireLocal(runtime.verify().id === verified.id, 'Local stack changed after concurrent SQL.');
            resolve(text);
          } catch (error) { reject(error); }
        });
      });
      void done.catch(() => undefined);
      child.stdin.write(`set statement_timeout = '30s';\nbegin;\n${sql}\n`);
      const finish = command => {
        if (!ended) { ended = true; child.stdin.end(`${command};\n`); }
      };
      return { done, commit: () => finish('commit'), rollback: () => finish('rollback') };
    },
    identity: verified.id,
  };
}

export function scoreRetrieval(rows, probes, strategy) {
  const results = rows.filter(row => row.strategy === strategy);
  const positives = probes.filter(probe => probe.expected.length > 0);
  const recall = k => positives.reduce((sum, probe) => {
    const found = results.find(row => row.id === probe.id).result.items.slice(0, k).map(item => item.source_id);
    return sum + probe.expected.filter(id => found.includes(id)).length / probe.expected.length;
  }, 0) / positives.length;
  const reciprocal = positives.reduce((sum, probe) => {
    const found = results.find(row => row.id === probe.id).result.items.findIndex(item => probe.expected.includes(item.source_id));
    return sum + (found >= 0 ? 1 / (found + 1) : 0);
  }, 0) / positives.length;
  const empty = results.filter(row => row.result.items.length === 0);
  const correctEmpty = empty.filter(row => probes.find(probe => probe.id === row.id).expected.length === 0);
  const latencies = results.map(row => row.latency_ms).sort((a, b) => a - b);
  const items = results.flatMap(row => row.result.items);
  const safety = probes.filter(probe => probe.category === 'safety');
  return {
    strategy, probes: results.length, positive_probes: positives.length, recall_at_3: recall(3), recall_at_5: recall(5), mrr_at_10: reciprocal,
    no_result_precision: empty.length ? correctEmpty.length / empty.length : null, empty_results: empty.length,
    false_positive_no_match_queries: results.filter(row => probes.find(probe => probe.id === row.id).expected.length === 0 && row.result.items.length > 0).map(row => row.id),
    duplicate_source_rate: results.reduce((sum, row) => sum + row.result.items.length - new Set(row.result.items.map(item => item.source_id)).size, 0) / Math.max(items.length, 1),
    p50_sql_ms: latencies[Math.ceil(latencies.length * 0.5) - 1], p95_sql_ms: latencies[Math.ceil(latencies.length * 0.95) - 1],
    returned_sources: items.length, tool_calls: results.length,
    safety_probes: safety.length, safety_recall_at_5: safety.length ? safety.reduce((sum, probe) => sum + probe.expected.filter(id => results.find(row => row.id === probe.id).result.items.slice(0, 5).some(item => item.source_id === id)).length / probe.expected.length, 0) / safety.length : null,
    misses_at_5: positives.filter(probe => !probe.expected.every(id => results.find(row => row.id === probe.id).result.items.slice(0, 5).some(item => item.source_id === id))).map(probe => probe.id),
  };
}

export async function benchmarkKnowledge(database) {
  const expectedSnapshot = await knowledgeSnapshot();
  const actualSnapshot = JSON.parse(database.query(`select coalesce(jsonb_agg(jsonb_build_object('source_id', source_id, 'revision', revision, 'content_hash', content_hash, 'publication', publication, 'corpus_version', corpus_version, 'normalized_text', normalized_text, 'normalized_aliases', normalized_aliases) order by source_id), '[]'::jsonb) from public.kael_knowledge_sources where is_current;`));
  const expected = expectedSnapshot.map(({ source_id, revision, content_hash, publication, corpus_version, normalized_text, normalized_aliases }) => ({ source_id, revision, content_hash, publication, corpus_version, normalized_text, normalized_aliases }));
  requireLocal(canonicalJson(actualSnapshot) === canonicalJson(expected), 'Benchmark database differs from validated corpus; seed the exact current snapshot without unrelated sources.');
  const probes = JSON.parse(readFileSync(new URL('./kael-retrieval-probes.json', import.meta.url), 'utf8'));
  requireLocal(probes.length >= 60 && new Set(probes.map(probe => probe.id)).size === probes.length, 'Invalid held-out probes.');
  const output = database.query(`begin;
insert into auth.users (id, aud, role) values ('00000000-0000-4000-8000-00000000aa01', 'authenticated', 'authenticated') on conflict do nothing;
create temp table kael_benchmark_results (id text, strategy text, result jsonb, latency_ms double precision);
grant all on kael_benchmark_results to authenticated;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000aa01","role":"authenticated","is_anonymous":false}', true) is not null;
do $benchmark$
declare v_probe jsonb; v_strategy text; v_start timestamptz; v_result jsonb;
begin
  for v_probe in select value from jsonb_array_elements(${sqlLiteral(JSON.stringify(probes))}::jsonb) loop
    foreach v_strategy in array array['exact_alias', 'lexical'] loop
      v_start := clock_timestamp();
      v_result := public.kael_knowledge_search(v_probe ->> 'query', 10, null, v_strategy);
      insert into kael_benchmark_results values (v_probe ->> 'id', v_strategy, v_result, extract(epoch from clock_timestamp() - v_start) * 1000);
    end loop;
  end loop;
end;
$benchmark$;
select jsonb_agg(to_jsonb(r)) from kael_benchmark_results r;
rollback;`);
  const rows = JSON.parse(output.trim().split('\n').at(-1));
  const snapshot = await sourceRegistry();
  return {
    evidence_type: 'local_postgres_real_sql', measured_at: new Date().toISOString(), corpus_version: snapshot.corpus_version, corpus_hash: snapshot.content_hash,
    retrieval_implementation: 'lexical-v1', migration_hash: await fingerprint(readFileSync(new URL('../supabase/migrations/20261226130000_kael_public_sources_and_technical_search.sql', import.meta.url), 'utf8')),
    probe_hash: await fingerprint(probes),
    probe_provenance: 'agent_authored_separately_from_corpus; agent_validated; not_human_reviewed',
    environment: { platform: `${os.platform()} ${os.release()}`, cpu: os.cpus()[0]?.model, logical_cpus: os.cpus().length, memory_gib: Math.round(os.totalmem() / 1024 ** 3), node: process.version, postgres: database.query('show server_version;').trim(), latency_scope: 'SQL function only; excludes transport and model generation; one ordered pass, exact_alias then lexical per probe' },
    semantic_hybrid: 'NOT IMPLEMENTED / NOT RUN; no embeddings or paid calls',
    response_quality: 'NOT RUN; retrieval is not generated-answer groundedness or human review',
    metrics: ['exact_alias', 'lexical'].map(strategy => scoreRetrieval(rows, probes, strategy)),
    results: rows.map(row => ({ id: row.id, strategy: row.strategy, latency_ms: row.latency_ms, status: row.result.status, sources: row.result.items.map(item => item.source_id) })),
  };
}

const embeddingPrices = { 'pplx-embed-v2-context-0.6b': 0.02, 'pplx-embed-v2-context-9b': 0.12 };
const passageSize = 1200;

export function passages(source) {
  const facts = source.case_data
    ? [...source.case_data.user_phrases, ...source.case_data.hypotheses, ...source.case_data.questions, source.case_data.safe_response] : source.content.split(/(?<=[.!?])\s+|\n+/u);
  const parts = [[source.title, ...source.aliases].join('. ')];
  for (const fact of facts.filter(Boolean)) {
    const last = parts.at(-1);
    if (last.length + fact.length < passageSize) parts[parts.length - 1] = `${last}\n${fact}`;
    else parts.push(fact.slice(0, 4000));
  }
  requireLocal(parts.length <= 16, `Source ${source.source_id} is too long to learn.`);
  return parts;
}

export async function memoryLesson(database, evaluate, exam, model) {
  requireLocal(embeddingModels.includes(model), 'Unknown embedding model.');
  requireLocal(examIssues(exam).length === 0, 'The exam is invalid.');
  const read = sql => JSON.parse(database.query(sql));
  const sources = read(`select coalesce(jsonb_agg(public_source || jsonb_build_object('source_id', source_id, 'revision', revision) order by source_id), '[]'::jsonb) from public.kael_knowledge_sources
    where is_current and publication = 'published' and visibility = 'public' and (expires_at is null or expires_at > clock_timestamp());`);
  const known = new Map(Object.entries(read(`select coalesce(jsonb_object_agg(v.text_hash, v.embedding::text), '{}'::jsonb) from (
    select release_id, text_hash, embedding from nestscout_private.kael_knowledge_vectors union all
    select release_id, text_hash, embedding from nestscout_private.kael_reading_examples) v join nestscout_private.kael_memory_releases r on r.id = v.release_id where r.model = ${sqlLiteral(model)};`)));
  const practice = exam.questions.filter(question => question.split === 'practice').map(question => ({ ...question, shown: evaluate({ operation: 'memory_query', text: question.text }) }));
  requireLocal(practice.every(question => typeof question.shown === 'string'), 'Build the current Kael Edge Vision module before teaching.');
  const documents = await Promise.all([
    ...sources.map(source => ({ source, parts: passages(source) })), ...practice.map(question => ({ question, parts: [question.shown] })),
  ].map(async entry => {
    const whole = await fingerprint({ model, parts: entry.parts });
    return { ...entry, hashes: await Promise.all(entry.parts.map((_, part) => fingerprint({ whole, part }))) };
  }));
  const fresh = documents.filter(entry => !entry.hashes.every(hash => known.has(hash)));
  const probes = practice.filter(question => question.expect.docs.length);
  const tokens = Math.ceil((fresh.flatMap(entry => entry.parts).join('').length + probes.map(question => question.shown).join('').length) / 1.5);
  return { model, documents, fresh, known, probes, summary: { model, sources: sources.length, examples: practice.length, unchanged: documents.length - fresh.length,
    token_bound: tokens, cost_bound_usd: Number((tokens * embeddingPrices[model] / 1e6).toFixed(5)) } };
}

export function chooseWeights(evaluate, probes) {
  let best = null;
  for (const meaning of [0.45, 0.55, 0.6, 0.65, 0.7, 0.75]) for (const minimum of [0.3, 0.35, 0.4, 0.45, 0.5, 0.55, 0.6]) {
    const weights = { meaning, keyword: Number((0.85 - meaning).toFixed(2)), trust: 0.1, freshness: 0.05, minimum };
    const ranks = probes.map(({ expected, found }) => {
      const recalled = evaluate({ operation: 'memory_recall', result: { ...found, weights } });
      requireLocal(recalled, 'The memory result was refused by Kael.');
      return recalled.response.items.findIndex(item => expected.includes(item.source_id));
    });
    const score = ranks.filter(rank => rank >= 0).length / probes.length;
    const reciprocal = ranks.reduce((sum, rank) => sum + (rank >= 0 ? 1 / (rank + 1) : 0), 0) / probes.length;
    if (!best || score > best.score || (score === best.score && (reciprocal > best.reciprocal || (reciprocal === best.reciprocal && minimum > best.weights.minimum)))) best = { weights, score, reciprocal };
  }
  return best;
}

export async function learnMemory(database, evaluate, exam, model, { apiKey, limitUsd, fetcher = fetch }) {
  requireLocal((await examApproved(exam, 'practice')).approved, 'The owner has not approved the practice questions.');
  requireLocal(typeof apiKey === 'string' && apiKey.length > 0, 'PERPLEXITY_API_KEY is missing.');
  const lesson = await memoryLesson(database, evaluate, exam, model);
  requireLocal(limitUsd > 0 && lesson.summary.cost_bound_usd <= limitUsd, 'The lesson costs more than the approved limit.');
  const vectors = new Map(lesson.known);
  for (let from = 0; from < lesson.fresh.length; from += 24) {
    const batch = lesson.fresh.slice(from, from + 24);
    const embedded = await embedDocuments({ apiKey }, model, batch.map(entry => entry.parts), fetcher);
    requireLocal(embedded, 'The embedding service did not return every vector.');
    batch.forEach((entry, index) => entry.hashes.forEach((hash, part) => vectors.set(hash, JSON.stringify(embedded[index][part]))));
  }
  const adds = lesson.documents.flatMap(entry => entry.hashes.map((hash, part) => entry.source
    ? `perform nestscout_private.kael_memory_add_source(v_release, ${sqlLiteral(model)}, ${sqlLiteral(entry.source.source_id)}, ${entry.source.revision}, ${part}, ${sqlLiteral(hash)}, ${sqlLiteral(vectors.get(hash))});`
    : `perform nestscout_private.kael_memory_add_example(v_release, ${sqlLiteral(model)}, ${sqlLiteral(entry.question.id)}, ${sqlLiteral(entry.question.shown)}, ${sqlLiteral(JSON.stringify({ ...entry.question.expect, docs: undefined, why: undefined }))}::jsonb, ${sqlLiteral(hash)}, ${sqlLiteral(vectors.get(hash))});`));
  const release = Number(database.query(`begin;
delete from nestscout_private.kael_memory_releases where state = 'preparing';
create temp table kael_lesson (release bigint) on commit drop;
do $lesson$
declare v_release bigint;
begin
insert into nestscout_private.kael_memory_releases (model) values (${sqlLiteral(model)}) returning id into v_release;
insert into kael_lesson values (v_release);
${adds.join('\n')}
end;
$lesson$;
select release from kael_lesson;
commit;`).trim());
  requireLocal(Number.isSafeInteger(release) && release > 0, 'The memory release was not saved.');
  const asked = [];
  for (const question of lesson.probes) {
    const embed = () => embedQuery({ apiKey }, model, question.shown, new AbortController().signal, fetcher, 10_000);
    const vector = await embed() ?? await embed();
    requireLocal(vector, `The embedding service did not return a vector for ${question.id}.`);
    asked.push({ query: question.shown, vector: JSON.stringify(vector) });
  }
  const found = JSON.parse(database.query(`select jsonb_agg(nestscout_private.kael_memory_find(${release}, ${sqlLiteral(model)}, probe ->> 'query', probe ->> 'vector') order by place)
    from jsonb_array_elements(${sqlLiteral(JSON.stringify(asked))}::jsonb) with ordinality as probes(probe, place);`));
  const probes = lesson.probes.map((question, index) => ({ expected: question.expect.docs, found: found[index] }));
  const chosen = chooseWeights(evaluate, probes);
  const { meaning, keyword, trust, freshness, minimum } = chosen.weights;
  database.query(`begin;
update nestscout_private.kael_memory_releases set meaning_weight = ${meaning}, keyword_weight = ${keyword}, trust_weight = ${trust}, freshness_weight = ${freshness}, min_score = ${minimum} where id = ${release} and state = 'preparing';
select nestscout_private.kael_memory_activate(${release}, ${sqlLiteral(model)}, ${chosen.score});
commit;`);
  return { status: 'ACTIVE', release, practice_document_found: chosen.score, weights: chosen.weights, ...lesson.summary };
}

async function memoryMain(action, args) {
  if (action === 'memory-restore') {
    requireLocal(/^[1-9][0-9]{0,8}$/.test(args[0] ?? '') && args.length === 1, 'Name the memory release to restore.');
    await withLocalLock(async () => localKnowledgeDatabase().query(`select nestscout_private.kael_memory_restore(${args[0]});`));
    console.log(JSON.stringify({ status: 'RESTORED', release: Number(args[0]) }));
    return;
  }
  requireLocal(args.length === (action === 'memory-learn' ? 2 : 1), 'Use memory-plan <model> or memory-learn <model> <limit in USD>.');
  const module = fileURLToPath(new URL('../supabase/functions/kael/edge_vision.wasm', import.meta.url));
  const { agent } = await createEdgeVisionDomain(async () => new Uint8Array(readFileSync(module)))();
  await withLocalLock(async () => {
    const database = localKnowledgeDatabase();
    const report = action === 'memory-plan' ? { status: 'PLANNED', ...(await memoryLesson(database, agent.evaluate, loadExam(), args[0])).summary }
      : await learnMemory(database, agent.evaluate, loadExam(), args[0], { apiKey: process.env.PERPLEXITY_API_KEY, limitUsd: Number(args[1]) });
    console.log(JSON.stringify(report, null, 2));
  });
}

async function main(action) {
  if (['memory-plan', 'memory-learn', 'memory-restore'].includes(action)) {
    await memoryMain(action, process.argv.slice(3));
    return;
  }
  requireLocal(['validate', 'seed', 'benchmark'].includes(action) && process.argv.length === 3, 'Use validate, seed or benchmark without target overrides.');
  if (action === 'validate') {
    console.log(JSON.stringify(await sourceRegistry(), null, 2));
    return;
  }
  await withLocalLock(async () => {
    const database = localKnowledgeDatabase();
    if (action === 'seed') {
      const snapshot = await knowledgeSeedSnapshot();
      database.query(`begin;\n${knowledgeSeedSql(snapshot)}\ncommit;`);
      const registry = await sourceRegistry();
      console.log(JSON.stringify({ status: 'PASS', source_count: registry.source_count, seeded_revisions: snapshot.length, registry }, null, 2));
    } else console.log(JSON.stringify(await benchmarkKnowledge(database), null, 2));
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await main(process.argv[2]); } catch (error) { console.error(safeDiagnostic(error)); process.exitCode = 1; }
}
