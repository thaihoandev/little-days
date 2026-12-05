import { archiveImportSchema } from '../packages/domain/archive-import.js';
import { AccountSecurity, authHash, passwordHash } from '../apps/api/src/auth.js';
import { readPersonalArchive } from '../apps/web/src/archive-reader.js';
import { zipFiles } from '../apps/web/src/portable-files.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { Repository } from '../apps/api/src/database.js';
import { JobRepository } from '../apps/api/src/jobs.js';
import { AlbumHistory } from '../apps/api/src/history.js';
import { AccountDeletion } from '../apps/api/src/account-deletion.js';
import { ResourcePolicy } from '../apps/api/src/resource-policy.js';
import { JournalService } from '../apps/api/src/journal.js';
import { LocalMediaStore } from '../apps/api/src/storage.js';
import { mediaBinary } from '../apps/api/src/audio.js';
import { normalizeClip } from '../apps/api/src/short-clips.js';
import { clipKeys } from '../packages/domain/journal-clips.js';
import { createBackup, restoreBackup } from '../apps/api/src/backup.js';
import { personalArchive } from '../apps/api/src/personal-archive.js';
import { ArchiveImporter } from '../apps/api/src/archive-import.js';
import { ImagePreviews } from '../apps/api/src/image-previews.js';

const content = {
  title: 'Một đoạn phim',
  date: '2026-12-05',
  note: 'Fixture',
  kind: 'memory',
  annual: false,
};
test('private clips: real MP4 normalization, receipts, ACL parity, history, ZIP, backup, quota and purge', async () => {
  const root = path.resolve('test-results/clips', randomUUID());
  await mkdir(root, { recursive: true });
  await sharp({ create: { width: 800, height: 600, channels: 3, background: '#e9bdb1' } })
    .png()
    .toFile(path.join(root, 'frame.png'));
  const generate = (seconds: number, name: string) =>
    execFileSync(
      mediaBinary('ffmpeg'),
      [
        '-v',
        'error',
        '-threads',
        '1',
        '-loop',
        '1',
        '-i',
        path.join(root, 'frame.png'),
        '-t',
        String(seconds),
        '-r',
        '24',
        '-c:v',
        'libx264',
        '-threads',
        '1',
        '-pix_fmt',
        'yuv420p',
        '-y',
        path.join(root, name),
      ],
      { windowsHide: true },
    );
  generate(2, 'input.mp4');
  const input = await readFile(path.join(root, 'input.mp4'));
  const db = new Repository({ dataDir: root, databaseUrl: process.env.TEST_DATABASE_URL || '' });
  await db.init();
  const jobs = new JobRepository(db);
  await jobs.init();
  await new AlbumHistory(db).init();
  const store = new LocalMediaStore(root);
  await store.ready();
  const deletion = new AccountDeletion(db, jobs, store, root);
  await deletion.init();
  const security = new AccountSecurity(
    db,
    { kind: 'test', async send() {}, close() {} },
    'http://127.0.0.1:5173',
    deletion,
  );
  await security.init();
  const resources = new ResourcePolicy(db, store);
  await resources.init();
  const journal = new JournalService(db, store, resources, deletion),
    owner = randomUUID(),
    member = randomUUID(),
    outsider = randomUUID();
  const owners = [owner, member, outsider];
  try {
    for (const id of owners) {
      const salt = randomUUID(),
        email = id + '@fixture.test';
      await db.insert('account', authHash(email), id, {
        id,
        email,
        salt,
        password: (await passwordHash('fixture-password', salt)).toString('hex'),
        emailVerifiedAt: new Date().toISOString(),
      });
    }
    let entry = await journal.create(owner, content);
    const file = {
      buffer: input,
      size: input.length,
      originalname: 'clip.mp4',
    } as Express.Multer.File;
    const receipt = randomUUID(),
      start = performance.now();
    entry = await journal.uploadClip(owner, entry.id, file, receipt);
    const clip = entry.clips![0],
      keys = clipKeys(clip.id);
    assert.equal((await resources.usage(owner)).storageBytes, clip.bytes + clip.posterBytes);
    assert.equal(entry.assets.length, 0);
    assert.equal(clip.width, 720);
    assert.equal(clip.height, 540);
    assert.equal(clip.duration, 2);
    assert.equal((await journal.uploadClip(owner, entry.id, file, receipt)).clips!.length, 1);
    await assert.rejects(
      journal.uploadClip(
        owner,
        entry.id,
        { ...file, buffer: Buffer.from('fake'), size: 4 },
        receipt,
      ),
    );
    entry = await journal.uploadClip(owner, entry.id, file, randomUUID());
    assert.equal(entry.clips!.length, 2);
    assert.notEqual(entry.clips![0].id, entry.clips![1].id);
    await assert.rejects(journal.uploadClip(owner, entry.id, file, randomUUID()), /tối đa 2 clip/);
    entry = await journal.removeClip(owner, entry.id, entry.clips![1].id, {
      expectedRevision: entry.revision,
    });
    let queryCount = 0;
    const query = db.query.bind(db);
    db.query = async (...args) => {
      queryCount++;
      return query(...args);
    };
    let oldQueries = 0,
      mediaQueries = 0;
    try {
      await journal.owned(owner, entry.id);
      oldQueries = queryCount;
      queryCount = 0;
      await journal.mediaAccess(owner, entry.id, clip.id, true);
      mediaQueries = queryCount;
    } finally {
      db.query = query;
    }
    assert.equal(mediaQueries, 1);
    assert.ok(oldQueries > mediaQueries);
    console.log(
      JSON.stringify({
        fixture: 'media-acl',
        driver: db.driver,
        beforeQueries: oldQueries,
        afterQueries: mediaQueries,
      }),
    );
    assert.equal((await journal.mediaAccess(owner, entry.id, clip.id, true)).owner, owner);
    await assert.rejects(journal.mediaAccess(outsider, entry.id, clip.id, true));
    await assert.rejects(journal.mediaAccess(member, entry.id, clip.id, true));
    const grantId = randomUUID();
    await db.insert('timeline-grant', grantId, owner, {
      id: grantId,
      timelineOwner: owner,
      memberId: member,
      state: 'active',
      revision: 0,
    });
    await assert.rejects(
      journal.mediaAccess(member, entry.id, clip.id, true),
      'Private entries stay private after sharing',
    );
    entry = await journal.save(owner, entry.id, {
      expectedRevision: entry.revision,
      content: { ...content, visibility: 'shared' },
      spaceId: owner,
    });
    assert.equal((await journal.mediaAccess(member, entry.id, clip.id, true)).owner, owner);
    await db.put('timeline-grant', grantId, owner, {
      id: grantId,
      timelineOwner: owner,
      memberId: member,
      state: 'revoked',
      revision: 1,
    });
    await assert.rejects(journal.mediaAccess(member, entry.id, clip.id, true));
    await assert.rejects(journal.removeClip(owner, entry.id, clip.id, { expectedRevision: 0 }));
    entry = await journal.removeClip(owner, entry.id, clip.id, {
      expectedRevision: entry.revision,
    });
    await assert.rejects(journal.mediaAccess(owner, entry.id, clip.id, true));
    const version = (await journal.history(owner, entry.id)).find(
      (v) => v.snapshot.clips?.length === 1,
    )!;
    assert.ok(version.snapshot.clips![0].url.includes('journal-history'));
    assert.deepEqual(await journal.archivedClip(owner, version.id, clip.id, true), keys);
    assert.ok((await resources.references()).has(keys[0]), 'History protects both clip objects');
    entry = await journal.restore(
      owner,
      entry.id,
      { expectedRevision: entry.revision },
      version.id,
    );
    // Return to private space before personal export.
    const { privateSpaceId } = await import('../apps/api/src/journal-privacy.js');
    entry = await journal.save(owner, entry.id, {
      expectedRevision: entry.revision,
      content,
      spaceId: privateSpaceId(owner),
    });
    const archive = await personalArchive(db, owner);
    assert.equal(archive.version, 2);
    assert.equal(archive.media.length, 2);
    const exported = archive.journal.find((e) => e.id === entry.id)!,
      hash = (b: Buffer) => createHash('sha256').update(b).digest('hex');
    const video = await store.read(keys[0]),
      poster = await store.read(keys[1]);
    const exportedFiles = [
      { name: 'little-days.json', data: new TextEncoder().encode(JSON.stringify(archive)) },
      ...archive.media.map((m) => ({
        name: m.path,
        data: new Uint8Array(m.path.endsWith('.mp4') ? video : poster),
      })),
    ];
    const sums = Object.fromEntries(exportedFiles.map((f) => [f.name, hash(Buffer.from(f.data))]));
    const zip = zipFiles([
      ...exportedFiles,
      { name: 'checksums.json', data: new TextEncoder().encode(JSON.stringify(sums)) },
    ]);
    const restored = await readPersonalArchive(await zip.arrayBuffer());
    assert.equal(restored[0].input.clips.length, 1);
    assert.equal(restored[0].files.length, 2);
    const importer = new ArchiveImporter(db, deletion, resources, store, journal);
    const oldBody = {
      archiveHash: hash(Buffer.from('old-v1')),
      sourceId: randomUUID(),
      kind: 'journal',
      content,
      assets: [],
      audio: [],
    };
    const oldParsed = archiveImportSchema.parse(oldBody);
    const { clips: _, ...legacy } = oldParsed;
    const oldId = hash(owner + ':' + oldBody.archiveHash + ':journal:' + oldBody.sourceId);
    await db.insert('archive-import-receipt', oldId, owner, {
      revision: 0,
      attempt: randomUUID(),
      until: 0,
      signature: hash(Buffer.from(JSON.stringify(legacy))),
      targetId: entry.id,
      kind: 'journal',
      completed: true,
    });
    assert.equal(
      (await importer.restore(owner, oldBody, [])).reused,
      true,
      'A receipt written before clip support remains reusable',
    );
    const body = {
      archiveHash: hash(Buffer.from('archive')),
      sourceId: entry.id,
      kind: 'journal',
      content,
      assets: [],
      audio: [],
      clips: [
        {
          id: clip.id,
          name: clip.name,
          path: exported.clips![0].url,
          sha256: hash(video),
          posterPath: exported.clips![0].posterUrl,
          posterSha256: hash(poster),
        },
      ],
    };
    const files = [
      { originalname: exported.clips![0].url, buffer: video, size: video.length },
      { originalname: exported.clips![0].posterUrl, buffer: poster, size: poster.length },
    ] as Express.Multer.File[];
    const imported = await importer.restore(owner, body, files);
    assert.equal((await journal.read(owner, imported.id)).clips!.length, 1);
    assert.equal((await importer.restore(owner, body, files)).reused, true);
    if (db.driver === 'sqlite') {
      const backup = path.join(root, 'backup');
      await createBackup(db, store, backup);
      const targetRoot = path.join(root, 'restore'),
        target = new Repository({ dataDir: targetRoot, databaseUrl: '' }),
        targetStore = new LocalMediaStore(targetRoot);
      await target.init();
      await targetStore.ready();
      try {
        await restoreBackup(target, targetStore, backup, true);
        assert.deepEqual(await targetStore.read(keys[0]), video);
        assert.deepEqual(await targetStore.read(keys[1]), poster);
      } finally {
        await target.close();
      }
    }
    await journal.remove(owner, entry.id, { expectedRevision: entry.revision });
    const trashed = (await journal.trash(owner)).find((e) => e.id === entry.id)!;
    await assert.rejects(journal.mediaAccess(owner, entry.id, clip.id, true));
    assert.deepEqual(await journal.archivedClip(owner, entry.id, clip.id, false), keys);
    await journal.purge(owner, entry.id, { expectedRevision: trashed.revision });
    for (const key of keys) await assert.rejects(store.read(key));
    const malformed = randomUUID();
    await db.insert('journal', malformed, outsider, { legacy: true });
    const unused = await journal.create(owner, {
        ...content,
        title: 'Upload rejected before commit',
      }),
      serviceForFailure = journal as any,
      originalFailureTimeline = serviceForFailure.withTimeline;
    const usageBeforeFailure = (await resources.usage(owner)).storageBytes;
    serviceForFailure.withTimeline = async () => {
      throw Error('Fixture rejected write');
    };
    try {
      await assert.rejects(
        journal.uploadClip(owner, unused.id, file, randomUUID()),
        /Fixture rejected write/,
      );
      assert.equal(
        (await resources.usage(owner)).storageBytes,
        usageBeforeFailure,
        'Unrelated legacy data must not block cleanup of a confirmed unpublished clip',
      );
    } finally {
      serviceForFailure.withTimeline = originalFailureTimeline;
      await db.remove('journal', malformed);
    }
    // Expose a client error while the real transaction still owns the writer lock.
    if (db.driver === 'postgresql')
      for (const media of ['clip', 'photo']) {
        const target = await journal.create(owner, { ...content, title: 'Uncertain ' + media });
        let release!: () => void, wrote!: () => void, cleanup!: () => void;
        const allowCommit = new Promise<void>((r) => (release = r)),
          written = new Promise<void>((r) => (wrote = r)),
          cleanupStarted = new Promise<void>((r) => (cleanup = r));
        const service = journal as any,
          originalTimeline = service.withTimeline,
          originalCAS = db.compareAndSwap,
          originalLock = journal.sharing.lock;
        let inflight: Promise<unknown> | undefined,
          locks = 0,
          timer: ReturnType<typeof setTimeout> | undefined;
        db.compareAndSwap = async function (...args: any[]) {
          const saved = await originalCAS.apply(db, args as never);
          if (args[0] === 'journal' && args[1] === target.id && saved) {
            wrote();
            await allowCommit;
          }
          return saved;
        };
        service.withTimeline = async (...args: any[]) => {
          inflight = originalTimeline.apply(journal, args);
          void inflight!.catch(() => {});
          await written;
          throw Error('Fixture ambiguous COMMIT');
        };
        journal.sharing.lock = async (...args: any[]) => {
          if (++locks === 2) cleanup();
          return originalLock.apply(journal.sharing, args as never);
        };
        const photo = await readFile(path.join(root, 'frame.png'));
        const attempt: Promise<{ error?: Error }> = (
          media === 'clip'
            ? journal.uploadClip(owner, target.id, file, randomUUID())
            : journal.upload(
                owner,
                target.id,
                {
                  buffer: photo,
                  size: photo.length,
                  originalname: 'frame.png',
                } as Express.Multer.File,
                randomUUID(),
              )
        ).then(
          () => ({}),
          (error) => ({ error }),
        );
        try {
          await Promise.race([
            cleanupStarted,
            new Promise<never>((_, reject) => {
              timer = setTimeout(
                () =>
                  reject(Error('Cleanup must acquire the writer lock before checking references')),
                7000,
              );
            }),
          ]);
          release();
          const outcome = await attempt;
          assert.match(outcome.error?.message || '', /Fixture ambiguous COMMIT/);
          await inflight;
          const retained = await journal.read(owner, target.id),
            retainedKeys =
              media === 'clip'
                ? [...clipKeys(retained.clips![0].id)]
                : ['journal/' + retained.assets[0].id + '.jpg'];
          for (const key of retainedKeys)
            assert.ok(
              (await store.read(key)).length,
              'An uncertain ' + media + ' commit must retain its published media',
            );
        } finally {
          clearTimeout(timer);
          release();
          await inflight?.catch(() => {});
          await attempt;
          service.withTimeline = originalTimeline;
          db.compareAndSwap = originalCAS;
          journal.sharing.lock = originalLock;
        }
      }
    const importedEntry = await journal.read(owner, imported.id),
      importedKeys = clipKeys(importedEntry.clips![0].id);
    const receiptDeletion = await deletion.request(owner, 'fixture-password', security);
    await assert.rejects(journal.mediaAccess(owner, imported.id, importedEntry.clips![0].id, true));
    await deletion.tick();
    assert.equal((await deletion.status(receiptDeletion)).status, 'completed');
    for (const key of importedKeys) await assert.rejects(store.read(key));
    await assert.rejects(normalizeClip(Buffer.from('fake')));
    generate(11, 'long.mp4');
    await assert.rejects(normalizeClip(await readFile(path.join(root, 'long.mp4'))));
    console.log(
      JSON.stringify({
        fixture: 'clip-2s',
        elapsedMs: Math.round(performance.now() - start),
        bytes: clip.bytes,
        posterBytes: clip.posterBytes,
      }),
    );
  } finally {
    await db.query('DELETE FROM account_deletions WHERE owner IN (?,?,?) RETURNING owner', owners);
    await db.query('DELETE FROM records WHERE owner IN (?,?,?) RETURNING id', owners);
    await db.close();
  }
});

test('480px/1280px previews share one source read and cache bounded variants without altering originals', async () => {
  const source = await sharp({
    create: { width: 2400, height: 1600, channels: 3, background: '#e4c5be' },
  })
    .jpeg({ quality: 95 })
    .toBuffer();
  let reads = 0;
  const previews = new ImagePreviews({
    read: async () => {
      reads++;
      await new Promise((r) => setTimeout(r, 20));
      return source;
    },
  } as never);
  const start = performance.now(),
    [small, display] = await Promise.all([
      previews.get('fixture', 480),
      previews.get('fixture', 1280),
    ]);
  assert.equal(reads, 1);
  assert.equal((await sharp(small).metadata()).width, 480);
  assert.equal((await sharp(display).metadata()).width, 1280);
  assert.ok(display.length < source.length);
  await previews.get('fixture', 1280);
  assert.equal(reads, 1);
  console.log(
    JSON.stringify({
      fixture: 'image-2400',
      sourceBytes: source.length,
      thumbnailBytes: small.length,
      displayBytes: display.length,
      sourceReads: reads,
      elapsedMs: Math.round(performance.now() - start),
    }),
  );
});
