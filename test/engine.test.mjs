import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeConfig } from '../src/shared/config.mjs';
import {
  DedupeCache,
  evaluateNotification,
  isMutedByQuietPolicy,
  makeSafeToastTag,
  shouldDeferLocalPopupToBuiltin,
  truncateSummary
} from '../src/core/engine.mjs';

test('makeSafeToastTag produces <= 16 char deterministic tags', () => {
  const longKey = 'very-long-conversation-uuid-12345678-1234-1234-1234-1234567890ab:needs_you';
  const tag1 = makeSafeToastTag(longKey);
  const tag2 = makeSafeToastTag(longKey);
  assert.equal(tag1, tag2);
  assert.ok(tag1.length <= 16);
  assert.ok(tag1.startsWith('an_'));
});

test('truncateSummary collapses whitespace and truncates cleanly', () => {
  const short = truncateSummary('  hello   world \n ');
  assert.equal(short, 'hello world');
  const long = truncateSummary('a'.repeat(150), 120);
  assert.equal(Array.from(long).length, 120);
  assert.ok(long.endsWith('…'));
});

test('quietPolicy rules evaluate background_only, mute_active_conversation, and always', () => {
  const ev = { conversationId: 'conv-1' };
  const focusedSame = { isFocused: true, visibilityState: 'visible', activeConversationId: 'conv-1' };
  const focusedOther = { isFocused: true, visibilityState: 'visible', activeConversationId: 'conv-2' };
  const background = { isFocused: false, visibilityState: 'hidden', activeConversationId: 'conv-1' };

  assert.equal(isMutedByQuietPolicy('always', ev, focusedSame), false);
  assert.equal(isMutedByQuietPolicy('background_only', ev, focusedSame), true);
  assert.equal(isMutedByQuietPolicy('background_only', ev, focusedOther), true);
  assert.equal(isMutedByQuietPolicy('background_only', ev, background), false);

  assert.equal(isMutedByQuietPolicy('mute_active_conversation', ev, focusedSame), true);
  assert.equal(isMutedByQuietPolicy('mute_active_conversation', ev, focusedOther), false);
  assert.equal(isMutedByQuietPolicy('mute_active_conversation', ev, background), false);
});

test('evaluateNotification handles dedupe, subagent filter, and split privacy', () => {
  const cfg = normalizeConfig({
    language: 'en',
    events: { ignoreSubagents: true },
    privacy: { hideLocalDetails: false, hideExternalDetails: true },
    external: { enabled: true, respectQuietPolicy: true }
  });
  const dedupe = new DedupeCache(3000);
  const bg = { isFocused: false, visibilityState: 'hidden', activeConversationId: '' };

  const subRes = evaluateNotification({
    config: cfg,
    event: { category: 'reply_finished', conversationId: 'sub-1', isSubagent: true },
    windowState: bg,
    dedupeCache: dedupe,
    now: 1000
  });
  assert.equal(subRes.shouldNotifyLocal, false);
  assert.equal(subRes.reason, 'subagent_ignored');

  const first = evaluateNotification({
    config: cfg,
    event: {
      category: 'needs_you',
      subtype: 'question',
      conversationId: 'c1',
      conversationTitle: 'Auth Fix',
      summary: 'Which database driver should I use?'
    },
    windowState: bg,
    dedupeCache: dedupe,
    now: 2000
  });
  assert.equal(first.shouldNotifyLocal, true);
  assert.equal(first.shouldNotifyExternal, true);
  assert.equal(first.formatted.localBody, 'Which database driver should I use?');
  assert.match(first.formatted.externalBody, /privacy mode/i);
  assert.equal(first.formatted.titlePrefix, 'Needs you · ');

  const dup = evaluateNotification({
    config: cfg,
    event: { category: 'needs_you', subtype: 'question', conversationId: 'c1' },
    windowState: bg,
    dedupeCache: dedupe,
    now: 2500
  });
  assert.equal(dup.shouldNotifyLocal, false);
  assert.equal(dup.reason, 'deduplicated');
});

test('shouldDeferLocalPopupToBuiltin avoids duplicate popups only when builtin toast covers event', () => {
  const cfg = normalizeConfig({ local: { suppressBuiltinDuplicates: true } });
  const cfgOff = normalizeConfig({ local: { suppressBuiltinDuplicates: false } });

  const bgState = { cdpConnected: true, isFocused: false, visibilityState: 'hidden', activeConversationId: 'c1' };
  const otherConvState = { cdpConnected: true, isFocused: true, visibilityState: 'visible', activeConversationId: 'c2' };
  const sameConvState = { cdpConnected: true, isFocused: true, visibilityState: 'visible', activeConversationId: 'c1' };

  assert.equal(
    shouldDeferLocalPopupToBuiltin({
      config: cfg,
      event: { category: 'reply_finished', conversationId: 'c1' },
      windowState: bgState
    }),
    true
  );
  assert.equal(
    shouldDeferLocalPopupToBuiltin({
      config: cfg,
      event: { category: 'needs_you', conversationId: 'c1' },
      windowState: otherConvState
    }),
    true
  );
  assert.equal(
    shouldDeferLocalPopupToBuiltin({
      config: cfg,
      event: { category: 'reply_finished', conversationId: 'c1' },
      windowState: sameConvState
    }),
    false
  );
  assert.equal(
    shouldDeferLocalPopupToBuiltin({
      config: cfg,
      event: { category: 'error', conversationId: 'c1' },
      windowState: bgState
    }),
    false
  );
  assert.equal(
    shouldDeferLocalPopupToBuiltin({
      config: cfg,
      event: { category: 'reply_finished', conversationId: 'c1' },
      windowState: { ...bgState, cdpConnected: false }
    }),
    false
  );
  assert.equal(
    shouldDeferLocalPopupToBuiltin({
      config: cfgOff,
      event: { category: 'reply_finished', conversationId: 'c1' },
      windowState: bgState
    }),
    false
  );
});
