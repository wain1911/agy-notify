import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { extractTailSnippet, mapHookPayloadToEvent } from '../src/hooks/dispatch.mjs';

test('mapHookPayloadToEvent maps ask_question, artifact RequestFeedback, and Stop reasons', () => {
  const q = mapHookPayloadToEvent('pre_tool_use', {
    conversationId: 'c1',
    toolCall: { name: 'ask_question', args: { questions: [{ question: 'Pick a port?' }] } }
  });
  assert.equal(q.category, 'needs_you');
  assert.equal(q.subtype, 'question');
  assert.equal(q.summary, 'Pick a port?');

  const nonQ = mapHookPayloadToEvent('pre_tool_use', {
    conversationId: 'c1',
    toolCall: { name: 'read_file', args: {} }
  });
  assert.equal(nonQ, null);

  const customPermUpper = mapHookPayloadToEvent('pre_tool_use', {
    conversationId: 'c1p',
    toolCall: { name: 'ask_custom_permission', args: { Grant: 'Allow access to production API' } }
  });
  assert.equal(customPermUpper.category, 'needs_you');
  assert.equal(customPermUpper.subtype, 'approval');
  assert.equal(customPermUpper.summary, 'Allow access to production API');

  const customPermLower = mapHookPayloadToEvent('pre_tool_use', {
    conversationId: 'c1p2',
    toolCall: { name: 'ask_custom_permission', args: { grant: 'write:external_db' } }
  });
  assert.equal(customPermLower.category, 'needs_you');
  assert.equal(customPermLower.subtype, 'approval');
  assert.equal(customPermLower.summary, 'write:external_db');

  const plan = mapHookPayloadToEvent('post_tool_use', {
    conversationId: 'c2',
    toolCall: {
      name: 'write_file',
      args: { ArtifactMetadata: { RequestFeedback: true, Summary: 'Implementation plan ready' } }
    }
  });
  assert.equal(plan.category, 'needs_you');
  assert.equal(plan.subtype, 'plan_review');
  assert.equal(plan.summary, 'Implementation plan ready');

  const planCamel = mapHookPayloadToEvent('post_tool_use', {
    conversationId: 'c2b',
    toolCall: {
      name: 'edit_file',
      args: { artifactMetadata: { requestFeedback: true, summary: 'CamelCase plan review' } }
    }
  });
  assert.equal(planCamel.category, 'needs_you');
  assert.equal(planCamel.subtype, 'plan_review');
  assert.equal(planCamel.summary, 'CamelCase plan review');

  const stopOk = mapHookPayloadToEvent('stop', {
    conversationId: 'c3',
    terminationReason: 'NO_TOOL_CALL'
  });
  assert.equal(stopOk.category, 'reply_finished');

  const stopErr = mapHookPayloadToEvent('stop', {
    conversationId: 'c3',
    terminationReason: 'MAX_INVOCATIONS'
  });
  assert.equal(stopErr.category, 'error');

  const stopCancel = mapHookPayloadToEvent('stop', {
    conversationId: 'c3',
    terminationReason: 'USER_CANCELED'
  });
  assert.equal(stopCancel, null);
});

test('hooks/dispatch.mjs CLI outputs valid JSON contract and never blocks', () => {
  const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-notify-hook-'));
  try {
    const resPre = spawnSync(
      process.execPath,
      ['src/hooks/dispatch.mjs', '--event', 'pre_tool_use'],
      {
        input: JSON.stringify({ conversationId: 'c1', toolCall: { name: 'read_file', args: {} } }),
        encoding: 'utf8',
        env: { ...process.env, AGY_NOTIFY_DATA_DIR: tmpData, AGY_NOTIFY_NO_AUTOSTART: '1' }
      }
    );
    assert.equal(resPre.status, 0);
    assert.deepEqual(JSON.parse(resPre.stdout.trim()), { decision: 'allow' });

    const resPost = spawnSync(
      process.execPath,
      ['src/hooks/dispatch.mjs', '--event', 'post_tool_use'],
      {
        input: JSON.stringify({ conversationId: 'c1', toolCall: { name: 'write_file', args: {} } }),
        encoding: 'utf8',
        env: { ...process.env, AGY_NOTIFY_DATA_DIR: tmpData, AGY_NOTIFY_NO_AUTOSTART: '1' }
      }
    );
    assert.equal(resPost.status, 0);
    assert.deepEqual(JSON.parse(resPost.stdout.trim()), {});

    const resStop = spawnSync(
      process.execPath,
      ['src/hooks/dispatch.mjs', '--event', 'stop'],
      {
        input: JSON.stringify({ conversationId: 'c1', terminationReason: 'USER_CANCELED' }),
        encoding: 'utf8',
        env: { ...process.env, AGY_NOTIFY_DATA_DIR: tmpData, AGY_NOTIFY_NO_AUTOSTART: '1' }
      }
    );
    assert.equal(resStop.status, 0);
    assert.deepEqual(JSON.parse(resStop.stdout.trim()), { decision: 'allow' });
  } finally {
    fs.rmSync(tmpData, { recursive: true, force: true });
  }
});

test('extractTailSnippet ignores USER_INPUT / SYSTEM_MESSAGE / GENERIC lines and extracts PLANNER_RESPONSE', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-notify-transcript-'));
  const tPath = path.join(tmpDir, 'transcript.jsonl');
  try {
    const lines = [
      JSON.stringify({ type: 'USER_INPUT', source: 'USER_EXPLICIT', content: 'User prompt' }),
      JSON.stringify({ type: 'PLANNER_RESPONSE', source: 'MODEL', content: 'Final answer for the user.' }),
      JSON.stringify({ type: 'GENERIC', source: 'MODEL', content: 'Raw tool output blob' }),
      JSON.stringify({ type: 'SYSTEM_MESSAGE', source: 'SYSTEM_SDK', content: 'Hidden system message' })
    ];
    fs.writeFileSync(tPath, lines.join('\n') + '\n', 'utf8');
    assert.equal(extractTailSnippet(tPath), 'Final answer for the user.');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
