import test from 'node:test';
import assert from 'node:assert/strict';
import { PendingGets } from '../apps/web/src/pending-gets.js';

test('identical unfinished GETs share work, consumers receive independent objects, settled results are not cached', async () => {
  const reads = new PendingGets();
  let calls = 0;
  const load = async () => {
    calls++;
    return { items: ['private'] };
  };
  const [a, b] = await Promise.all([reads.read('/journal', load), reads.read('/journal', load)]);
  a.items.length = 0;
  assert.equal(b.items.length, 1);
  assert.equal(calls, 1);
  await reads.read('/journal', load);
  assert.equal(calls, 2);
});
test('one aborted consumer does not cancel others; the last abort cancels upstream and a new read starts fresh', async () => {
  const reads = new PendingGets();
  const a = new AbortController(),
    b = new AbortController();
  let upstream!: AbortSignal, release!: (x: object) => void;
  const load = (signal: AbortSignal) => {
    upstream = signal;
    return new Promise<object>((r) => (release = r));
  };
  const one = reads.read('/feed', load, a.signal),
    two = reads.read('/feed', load, b.signal);
  await Promise.resolve();
  a.abort();
  await assert.rejects(one, { name: 'AbortError' });
  assert.equal(upstream.aborted, false);
  release({ ok: true });
  assert.deepEqual(await two, { ok: true });
  const c = new AbortController();
  const three = reads.read('/feed', load, c.signal);
  await Promise.resolve();
  c.abort();
  await assert.rejects(three, { name: 'AbortError' });
  assert.equal(upstream.aborted, true);
  assert.deepEqual(await reads.read('/feed', async () => ({ fresh: true })), { fresh: true });
});
test('account/write invalidation does not join a previous actor request; failures are never reused', async () => {
  const reads = new PendingGets();
  let release!: (x: string) => void;
  const old = reads.read('/sharing', () => new Promise<string>((r) => (release = r)));
  await Promise.resolve();
  reads.clear();
  assert.equal(await reads.read('/sharing', async () => 'new actor'), 'new actor');
  release('old actor');
  assert.equal(await old, 'old actor');
  await assert.rejects(
    reads.read('/sharing', async () => {
      throw Error('revoked');
    }),
    /revoked/,
  );
  assert.equal(await reads.read('/sharing', async () => 'current'), 'current');
});
