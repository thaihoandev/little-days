import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import sharp from 'sharp';
import { Repository } from '../apps/api/src/database.js';
import { JobRepository } from '../apps/api/src/jobs.js';
import { AlbumHistory } from '../apps/api/src/history.js';
import { AccountDeletion } from '../apps/api/src/account-deletion.js';
import { ResourcePolicy } from '../apps/api/src/resource-policy.js';
import { JournalService } from '../apps/api/src/journal.js';
import { LocalMediaStore } from '../apps/api/src/storage.js';
import { authHash, AccountSecurity, passwordHash } from '../apps/api/src/auth.js';
import { createBackup, restoreBackup } from '../apps/api/src/backup.js';
import { privateSpaceId } from '../apps/api/src/journal-privacy.js';
import { LibraryService } from '../apps/api/src/library.js';

const content = {
  title: 'Ngày chung',
  date: '2026-10-30',
  note: 'Cùng viết một câu chuyện',
  kind: 'memory' as const,
  annual: false,
};
const status = (code: number) => (e: any) => e.getStatus?.() === code || e.status === code;
async function fixture() {
  const root = path.resolve('test-results/timeline-sharing', randomUUID()),
    db = new Repository({ dataDir: root, databaseUrl: process.env.TEST_DATABASE_URL || '' });
  await db.init();
  const jobs = new JobRepository(db);
  await jobs.init();
  await new AlbumHistory(db).init();
  const store = new LocalMediaStore(root);
  await store.ready();
  const deletion = new AccountDeletion(db, jobs, store, root);
  await deletion.init();
  const resources = new ResourcePolicy(db, store);
  await resources.init();
  const journal = new JournalService(db, store, resources, deletion),
    users = [randomUUID(), randomUUID(), randomUUID()],
    emails = users.map((id) => id + '@fixture.test');
  const salt = randomUUID(),
    password = (await passwordHash('Fixture-password-123!', salt)).toString('hex');
  for (const [i, id] of users.entries())
    await db.insert('account', authHash(emails[i]), id, {
      id,
      email: emails[i],
      emailVerifiedAt: new Date().toISOString(),
      salt,
      password,
      revision: 0,
    });
  const security = new AccountSecurity(
    db,
    {
      kind: 'disabled',
      async send() {
        throw new Error('No real email in QA');
      },
    },
    'http://127.0.0.1:4311',
  );
  await security.init();
  const close = async () => {
    for (const owner of users) {
      for (const table of [
        'owner_operations',
        'media_objects',
        'managed_media',
        'account_deletions',
      ])
        await db.query('DELETE FROM ' + table + ' WHERE owner=? RETURNING owner', [owner]);
      await db.query('DELETE FROM records WHERE owner=? RETURNING id', [owner]);
    }
    await db.close();
  };
  return { root, db, store, deletion, resources, journal, users, emails, security, close };
}
async function photo() {
  const buffer = await sharp({
    create: { width: 80, height: 60, channels: 3, background: '#b58a72' },
  })
    .png()
    .toBuffer();
  return { buffer, size: buffer.length, originalname: 'shared.png' } as Express.Multer.File;
}

import { migrateIndependentSpaces } from '../apps/api/src/independent-spaces.js';
import { CoupleRituals } from '../apps/api/src/couple-rituals.js';
import { WeeklyRecaps } from '../apps/api/src/weekly-recap.js';
import { JournalAlbumService } from '../apps/api/src/journal-album.js';
import { SharedActivity } from '../apps/api/src/shared-activity.js';
async function join(
  f: Awaited<ReturnType<typeof fixture>>,
  owner: string,
  memberIndex: number,
  spaceId?: string,
) {
  const grant = await f.journal.sharing.invite(owner, { email: f.emails[memberIndex], spaceId });
  return f.journal.sharing.change(f.users[memberIndex], grant.id, {
    expectedRevision: grant.revision,
    action: 'accept',
  });
}

test('legacy migration preserves private data, shared IDs, photos, sealed notes, membership epoch and is idempotent', async () => {
  const f = await fixture(),
    [a, b] = f.users;
  try {
    const personal = await f.journal.create(a, { ...content, timelineId: privateSpaceId(a) });
    const grant = await join(f, a, 1);
    let entry = await f.journal.create(b, { ...content, timelineId: a });
    entry = await f.journal.upload(b, entry.id, await photo());
    // Recreate metadata from before independent spaces existed.
    const raw = await f.db.get<any>('journal', entry.id);
    delete raw.spaceId;
    await f.db.put('journal', entry.id, a, raw, raw.revision);
    const oldGrant = { ...grant };
    delete oldGrant.spaceId;
    await f.db.put('timeline-grant', grant.id, a, oldGrant, oldGrant.revision);
    const rituals = new CoupleRituals(
      f.db,
      f.journal,
      f.deletion,
      f.resources,
      () => new Date('2026-12-14T05:00:00Z'),
    );
    await rituals.addNote(a, a, {
      requestId: randomUUID(),
      text: 'Giữ nguyên lời thương',
      mode: 'scheduled',
      openDate: '2026-12-31',
    });
    const before = await rituals.state(b, a),
      versions = await f.journal.history(b, entry.id);
    await migrateIndependentSpaces(f.db, f.journal.sharing, f.deletion);
    assert.equal((await f.journal.record(entry.id))!.spaceId, a);
    assert.equal((await f.journal.read(b, entry.id)).assets[0].id, entry.assets[0].id);
    assert.deepEqual(await f.journal.history(b, entry.id), versions);
    assert.equal((await f.journal.record(personal.id))!.revision, personal.revision);
    await assert.rejects(f.journal.read(b, personal.id), status(404));
    assert.deepEqual(
      await rituals.state(b, a),
      before,
      'sealed content and epoch survive metadata migration',
    );
    const migrated = await f.db.get('journal', entry.id),
      migratedGrant = await f.db.get('timeline-grant', grant.id);
    await migrateIndependentSpaces(f.db, f.journal.sharing, f.deletion);
    assert.deepEqual(await f.db.get('journal', entry.id), migrated);
    assert.deepEqual(await f.db.get('timeline-grant', grant.id), migratedGrant);
    assert.equal((await f.journal.sharing.space(b, a)).ownerId, a);
  } finally {
    await f.close();
  }
});

test('independent rooms isolate members, feed, map, photos, history, trash, rituals, recap and pairing', async () => {
  const f = await fixture(),
    [a, b, c] = f.users;
  const roomIds: string[] = [];
  try {
    const legacy = await join(f, a, 1);
    const one = await f.journal.sharing.createSpace(a, { title: 'Mình và Bình' }),
      two = await f.journal.sharing.createSpace(a, { title: 'Mình và Chi' });
    roomIds.push(one.id, two.id);
    const ab = await join(f, a, 1, one.id),
      ac = await join(f, a, 2, two.id);
    assert.notEqual(one.id, a);
    assert.notEqual(one.id, two.id);
    assert.equal(
      await f.db.get('timeline-grant', ab.id),
      undefined,
      'old API cannot use new-room membership',
    );
    await assert.rejects(f.journal.sharing.space(c, one.id), status(404));
    await assert.rejects(f.journal.sharing.space(b, two.id), status(404));
    await assert.rejects(
      f.journal.sharing.renameSpace(b, one.id, { title: 'forged', expectedRevision: 0 }),
      status(403),
    );
    await assert.rejects(
      f.journal.sharing.invite(b, { email: f.emails[2], spaceId: one.id }),
      status(403),
    );
    const renamed = await f.journal.sharing.renameSpace(a, one.id, {
      title: 'Hai đứa',
      expectedRevision: 0,
    });
    assert.equal(renamed.revision, 1);
    await assert.rejects(
      f.journal.sharing.renameSpace(a, one.id, { title: 'stale', expectedRevision: 0 }),
      status(409),
    );
    let first = await f.journal.create(b, {
      ...content,
      timelineId: one.id,
      date: '2026-12-14',
      title: 'Riêng nhóm Bình',
    });
    first = await f.journal.upload(b, first.id, await photo());
    const memberStateBeforeUnrelatedChange = await f.journal.state(b);
    await f.journal.sharing.renameSpace(a, two.id, {
      title: 'Nhóm Chi đổi tên',
      expectedRevision: 0,
    });
    const second = await f.journal.create(c, {
      ...content,
      timelineId: two.id,
      title: 'Riêng nhóm Chi',
    });
    assert.deepEqual(
      await f.journal.state(b),
      memberStateBeforeUnrelatedChange,
      'Unrelated room edits do not trigger member reloads',
    );
    assert.equal(
      await f.db.get('journal', first.id),
      undefined,
      'old API cannot read a new-room journal',
    );
    assert.equal((await f.journal.read(a, first.id)).createdBy, b);
    assert.equal(
      (await f.journal.sharing.state(b)).spaces!.some((s) => s.id === two.id),
      false,
    );
    assert.equal(
      (await f.journal.sharing.state(c)).spaces!.some((s) => s.id === one.id),
      false,
    );
    const library = new LibraryService(f.db, f.journal);
    assert.deepEqual(
      (await library.page(b, { timeline: one.id })).items.map((e) => (e as any).id),
      [first.id],
    );
    assert.equal((await library.page(b, { timeline: one.id }, true)).total, 1);
    assert.equal(
      (await library.page(c, {})).items.some((e) => (e as any).id === first.id),
      false,
    );
    await assert.rejects(library.page(c, { timeline: one.id }, false, true), status(404));
    await assert.rejects(f.journal.read(c, first.id), status(404));
    await assert.rejects(f.journal.mediaAccess(c, first.id, first.assets[0].id), status(404));
    const version = (await f.journal.history(b, first.id))[0];
    await assert.rejects(
      f.journal.archivedAsset(c, version.id, first.assets[0].id, true),
      status(404),
    );
    const rituals = new CoupleRituals(
      f.db,
      f.journal,
      f.deletion,
      f.resources,
      () => new Date('2026-12-14T05:00:00Z'),
    );
    await rituals.addNote(b, one.id, {
      requestId: randomUUID(),
      text: 'Chỉ nhóm Bình',
      mode: 'scheduled',
      openDate: '2026-12-31',
    });
    await assert.rejects(rituals.state(c, one.id), status(404));
    assert.equal(JSON.stringify(await rituals.state(c, two.id)).includes('Chỉ nhóm Bình'), false);
    const albums = new JournalAlbumService(f.db, f.store, f.resources, f.deletion, f.journal);
    const recaps = new WeeklyRecaps(f.db, f.journal, albums);
    assert.equal(
      (await recaps.list(b, { spaceId: one.id, weekStart: '2026-12-14' })).items.length,
      1,
    );
    await assert.rejects(recaps.list(c, { spaceId: one.id, weekStart: '2026-12-14' }), status(404));
    const pair = await f.journal.sharing.createPair(a, { spaceId: two.id });
    const otherPair = await f.journal.sharing.createPair(a, { spaceId: one.id });
    const legacyPair = await f.journal.sharing.createPair(a);
    await f.journal.sharing.revokePair(a, { spaceId: one.id });
    await assert.rejects(f.journal.sharing.pairing(b, { token: otherPair.token }), status(404));
    assert.ok(
      await f.journal.sharing.pairing(b, { token: legacyPair.token }),
      'new room revocation does not invalidate legacy QR',
    );
    assert.equal(
      await f.db.get('timeline-pair', authHash(pair.token)),
      undefined,
      'old API cannot accept a new-room token as a legacy invitation',
    );
    assert.equal(
      (await f.journal.sharing.pairing(b, { token: pair.token })).spaceTitle,
      'Nhóm Chi đổi tên',
    );
    const accepted = await f.journal.sharing.pairing(b, { token: pair.token }, true);
    assert.equal(accepted.spaceId, two.id);
    await f.journal.sharing.change(a, ac.id, { expectedRevision: ac.revision }, true);
    await assert.rejects(f.journal.read(c, second.id), status(404));
    assert.ok(await f.journal.read(b, second.id), 'pair grants only selected room');
    await f.journal.sharing.change(a, ab.id, { expectedRevision: ab.revision }, true);
    await assert.rejects(f.journal.read(b, first.id), status(404));
    await assert.rejects(f.journal.mediaAccess(b, first.id, first.assets[0].id), status(404));
    await assert.rejects(f.journal.history(b, first.id), status(404));
    assert.ok(
      (await f.journal.sharing.state(b)).spaces!.some((s) => s.id === a),
      'legacy membership stays intact',
    );
    await f.journal.remove(a, first.id, { expectedRevision: first.revision });
    assert.equal(
      (await f.journal.trash(b)).some((e) => e.id === first.id),
      false,
    );
    assert.equal(
      (await new SharedActivity(f.db, f.journal, f.deletion).inbox(b)).some((n) =>
        n.target?.includes(first.id),
      ),
      false,
    );
    assert.equal((await f.journal.sharing.getGrant(legacy.id))!.state, 'active');
  } finally {
    for (const id of roomIds)
      await f.db.query('DELETE FROM records WHERE owner=? RETURNING id', [id]);
    await f.close();
  }
});

test('moving a milestone fences old-room history/media, preserves CAS, and history restore never changes current room', async () => {
  const f = await fixture(),
    [a, b, c] = f.users;
  try {
    const one = await f.journal.sharing.createSpace(a, { title: 'Room A' }),
      two = await f.journal.sharing.createSpace(a, { title: 'Room B' });
    await join(f, a, 1, one.id);
    await join(f, a, 2, two.id);
    let e = await f.journal.create(b, { ...content, timelineId: one.id });
    e = await f.journal.upload(b, e.id, await photo());
    const version = (await f.journal.history(b, e.id))[0];
    await assert.rejects(
      f.journal.save(b, e.id, { expectedRevision: e.revision, spaceId: two.id, content }),
      status(403),
    );
    const moved = await f.journal.save(a, e.id, {
      expectedRevision: e.revision,
      spaceId: two.id,
      content,
    });
    await assert.rejects(f.journal.read(b, e.id), status(404));
    await assert.rejects(f.journal.archivedAsset(b, version.id, e.assets[0].id, true), status(404));
    assert.equal((await f.journal.read(c, e.id)).spaceId, two.id);
    await assert.rejects(
      f.journal.save(a, e.id, {
        expectedRevision: e.revision,
        spaceId: privateSpaceId(a),
        content,
      }),
      status(409),
    );
    const restored = await f.journal.restore(
      c,
      e.id,
      { expectedRevision: moved.revision },
      version.id,
    );
    assert.equal(restored.spaceId, two.id);
    const personal = await f.journal.save(a, e.id, {
      expectedRevision: restored.revision,
      spaceId: privateSpaceId(a),
      content,
    });
    assert.ok(await f.db.get('journal', e.id));
    assert.equal(await f.db.get('space-journal', e.id), undefined);
    await assert.rejects(f.journal.read(c, e.id), status(404));
    const sharedAgain = await f.journal.save(a, e.id, {
      expectedRevision: personal.revision,
      spaceId: one.id,
      content,
    });
    assert.equal(sharedAgain.assets[0].id, e.assets[0].id);
    assert.ok(await f.journal.read(b, e.id));
  } finally {
    await f.close();
  }
});

test('migration rolls back all rows on CAS conflict before retry', async () => {
  const f = await fixture(),
    [a] = f.users;
  try {
    const grant = await join(f, a, 1);
    const current = await f.db.get<any>('timeline-grant', grant.id);
    delete current.spaceId;
    await f.db.put('timeline-grant', grant.id, a, current, current.revision);
    const metadata = await f.db.get('timeline-space', a),
      cas = f.db.compareAndSwap.bind(f.db);
    f.db.compareAndSwap = async (kind, ...args) =>
      kind === 'timeline-grant' ? false : cas(kind, ...args);
    await assert.rejects(
      migrateIndependentSpaces(f.db, f.journal.sharing, f.deletion),
      status(409),
    );
    assert.deepEqual(await f.db.get('timeline-space', a), metadata);
    assert.equal(await f.db.get('space-migration', a), undefined);
    f.db.compareAndSwap = cas;
    await migrateIndependentSpaces(f.db, f.journal.sharing, f.deletion);
    assert.equal((await f.db.get<any>('timeline-grant', grant.id)).spaceId, a);
  } finally {
    await f.close();
  }
});

test('room records/media survive backup and deleting a member preserves the room while deleting its manager retires all room metadata', async () => {
  const f = await fixture(),
    [a, b] = f.users;
  let spaceId = '';
  try {
    const room = await f.journal.sharing.createSpace(a, { title: 'Gia đình nhỏ' });
    spaceId = room.id;
    const grant = await join(f, a, 1, room.id);
    let entry = await f.journal.create(b, { ...content, timelineId: room.id });
    entry = await f.journal.upload(b, entry.id, await photo());
    const rituals = new CoupleRituals(
      f.db,
      f.journal,
      f.deletion,
      f.resources,
      f.store,
      () => new Date('2026-12-14T05:00:00Z'),
    );
    const daily = (await rituals.state(a, room.id)).daily!;
    await rituals.answer(a, room.id, {
      roundId: daily.id,
      expectedRevision: daily.revision,
      requestId: randomUUID(),
      text: 'Trả lời của mình',
    });
    const uploaded = await rituals.uploadPhoto(b, room.id, await photo());
    await rituals.addNote(b, room.id, {
      requestId: randomUUID(),
      text: 'Lời thương với ảnh',
      mode: 'scheduled',
      openDate: '2026-12-31',
      photoUrl: uploaded.url,
    });
    if (!process.env.TEST_DATABASE_URL) {
      const backup = path.join(f.root, 'backup-independent');
      await createBackup(f.db, f.store, backup);
      const root = path.join(f.root, 'restored-independent'),
        db = new Repository({ dataDir: root, databaseUrl: '' }),
        store = new LocalMediaStore(root);
      await db.init();
      await store.ready();
      try {
        await restoreBackup(db, store, backup, true);
        const jobs = new JobRepository(db);
        await jobs.init();
        const deletion = new AccountDeletion(db, jobs, store, root);
        await deletion.init();
        const resources = new ResourcePolicy(db, store);
        await resources.init();
        const journal = new JournalService(db, store, resources, deletion);
        assert.equal((await journal.read(b, entry.id)).spaceId, room.id);
        assert.equal((await journal.sharing.getGrant(grant.id))!.state, 'active');
        assert.ok((await store.read('journal/' + entry.assets[0].id + '.jpg')).length);
        assert.ok(await db.get('couple-round', daily.id));
      } finally {
        await db.close();
      }
    }
    await f.deletion.request(b, 'Fixture-password-123!', f.security);
    assert.equal(await f.journal.sharing.getGrant(grant.id), undefined);
    assert.ok(await f.journal.read(a, entry.id));
    await assert.rejects(f.journal.read(b, entry.id));
    await f.deletion.request(a, 'Fixture-password-123!', f.security);
    assert.equal(await f.db.get('couple-round', daily.id), undefined);
    assert.equal(
      (
        await f.db.query("SELECT id FROM records WHERE kind='love-photo' AND id=?", [
          uploaded.assetId,
        ])
      ).length,
      0,
    );
    await f.deletion.tick();
    await f.deletion.tick();
    assert.equal(await f.db.get('space-journal', entry.id), undefined);
    assert.equal(await f.db.get('timeline-space', room.id), undefined);
    assert.equal((await f.db.query('SELECT id FROM records WHERE owner=?', [room.id])).length, 0);
  } finally {
    if (spaceId) await f.db.query('DELETE FROM records WHERE owner=? RETURNING id', [spaceId]);
    await f.close();
  }
});

test('moving room while a collaborator uploads rejects stale commit and releases new media without deleting committed images', async () => {
  const f = await fixture(),
    [a, b] = f.users;
  try {
    const one = await f.journal.sharing.createSpace(a, { title: 'Nhóm trước' }),
      two = await f.journal.sharing.createSpace(a, { title: 'Nhóm sau' });
    await join(f, a, 1, one.id);
    let e = await f.journal.create(b, { ...content, timelineId: one.id });
    e = await f.journal.upload(a, e.id, await photo());
    const original = f.store.put.bind(f.store),
      keys: string[] = [];
    let moved = false;
    f.store.put = async (key, ...args) => {
      const result = await original(key, ...args);
      if (key.startsWith('journal/') && !moved) {
        moved = true;
        keys.push(key);
        await f.journal.save(a, e.id, { expectedRevision: e.revision, spaceId: two.id, content });
      }
      return result;
    };
    const before = (await f.resources.usage(a)).storageBytes;
    await assert.rejects(f.journal.upload(b, e.id, await photo()), status(404));
    assert.equal((await f.journal.read(a, e.id)).spaceId, two.id);
    assert.equal((await f.journal.read(a, e.id)).assets.length, 1);
    assert.ok((await f.store.read('journal/' + e.assets[0].id + '.jpg')).length);
    for (const key of keys) await assert.rejects(f.store.read(key));
    assert.equal((await f.resources.usage(a)).storageBytes, before);
  } finally {
    await f.close();
  }
});
