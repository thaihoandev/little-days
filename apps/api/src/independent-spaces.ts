import type { Repository } from './database.js';
import type { TimelineSharing } from './timeline-sharing.js';
import type { AccountDeletion } from './account-deletion.js';
import type { JournalEntry, TimelineGrant } from '../../../packages/domain/journal.js';
import { ConflictException } from '@nestjs/common';

/** Metadata-only, per-owner atomic upgrade. IDs, media, membership epochs and snapshots stay intact. */
export async function migrateIndependentSpaces(
  db: Repository,
  sharing: TimelineSharing,
  deletion: AccountDeletion,
) {
  const owners = await db.query(
    "SELECT DISTINCT owner FROM records WHERE kind='timeline-grant' OR (kind='timeline-space' AND id=owner) ORDER BY owner",
  );
  for (const row of owners) {
    const owner = String(row.owner);
    if ((await db.owned('space-migration', owner, owner)) || (await deletion.blocked(owner)))
      continue;
    const operation = await deletion.begin(owner);
    try {
      await db.transaction(async () => {
        await sharing.lock(owner);
        if (await db.owned('space-migration', owner, owner)) return;
        const metadata = (
          await db.query(
            "SELECT payload,revision FROM records WHERE kind='timeline-space' AND id=? AND owner=?",
            [owner, owner],
          )
        )[0];
        if (metadata) {
          const revision = Number(metadata.revision);
          if (
            !(await db.compareAndSwap('timeline-space', owner, owner, revision, {
              ...JSON.parse(String(metadata.payload)),
              id: owner,
              ownerId: owner,
              schemaVersion: 3,
              revision: revision + 1,
            }))
          )
            throw new ConflictException();
        } else
          await db.insert('timeline-space', owner, owner, {
            id: owner,
            ownerId: owner,
            title: 'Không gian chung',
            schemaVersion: 3,
            revision: 0,
          });
        for (const grant of await db.list<TimelineGrant>('timeline-grant', owner))
          if (!grant.spaceId) {
            if (
              !(await db.compareAndSwap('timeline-grant', grant.id, owner, grant.revision, {
                ...grant,
                spaceId: owner,
                revision: grant.revision + 1,
              }))
            )
              throw new ConflictException();
          }
        let entries = 0;
        for (const entry of await db.list<JournalEntry>('journal', owner))
          if (entry.visibility !== 'private' && !entry.spaceId) {
            if (
              !(await db.compareAndSwap('journal', entry.id, owner, entry.revision, {
                ...entry,
                spaceId: owner,
                revision: entry.revision + 1,
              }))
            )
              throw new ConflictException();
            entries++;
          }
        if (
          !(await db.insert('space-migration', owner, owner, {
            version: 3,
            entries,
            createdAt: new Date().toISOString(),
          }))
        )
          throw new ConflictException();
      });
    } finally {
      await deletion.end(operation);
    }
  }
}
