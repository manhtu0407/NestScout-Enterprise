import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { localKnowledgeDatabase, sqlLiteral } from './kael-knowledge.mjs';
import { deleteOperatorEvents } from './local-test-accounts.mjs';
import { withLocalLock } from './supabase-local.mjs';

test('local cleanup retains another user audit event with the same reference', async () => {
  await withLocalLock(() => {
    const database = localKnowledgeDatabase();
    const run = randomUUID();
    const owner = randomUUID();
    const other = randomUUID();
    const reference = sqlLiteral(`test-${run}`);
    try {
      database.query(`insert into nestscout_private.operator_grant_events(user_id,action,reference) values (${sqlLiteral(owner)},'granted',${reference}),(${sqlLiteral(other)},'granted',${reference});`);
      deleteOperatorEvents(database, owner, run);
      const remaining = database.query(`select user_id from nestscout_private.operator_grant_events where reference=${reference};`).trim();
      assert.equal(remaining, other);
    } finally {
      database.query(`delete from nestscout_private.operator_grant_events where reference=${reference} and user_id in (${sqlLiteral(owner)},${sqlLiteral(other)});`);
    }
  });
});
