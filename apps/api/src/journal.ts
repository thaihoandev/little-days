import { grantSpace, spaceField } from './space-scope.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  HttpException,
} from '@nestjs/common';
import { randomUUID, createHash } from 'node:crypto';
import type { Asset } from '../../../packages/domain/index.js';
import { normalizePhoto } from './images.js';
import { z } from 'zod';
import { sharedJournalSql } from './journal-privacy.js';
import {
  journalContentSchema,
  timelineHeadingSchema,
  defaultTimelineHeading,
  type TimelineHeading,
  type JournalEntry,
  type JournalVersion,
} from '../../../packages/domain/journal.js';
import { Repository } from './database.js';
import type { MediaStore } from './storage.js';
import { ResourcePolicy } from './resource-policy.js';
import { AccountDeletion, UPLOAD_TIMEOUT_MS } from './account-deletion.js';
import { logEvent } from './observability.js';
import { TimelineSharing } from './timeline-sharing.js';
import { profileView } from './profile-view.js';
import { UploadReceipts, type UploadCommit } from './upload-receipts.js';
import { normalizeClip, ClipBusyError } from './short-clips.js';
import {
  clipKeys,
  clipUrls,
  journalClipKeys,
  type JournalClip,
} from '../../../packages/domain/journal-clips.js';
import {
  privateSpaceId,
  privateEntry,
  hasSharedHistory,
  freezeLegacyPrivate,
} from './journal-privacy.js';

export class JournalService {
  readonly sharing: TimelineSharing;
  constructor(
    private db: Repository,
    private store: MediaStore,
    private resources: ResourcePolicy,
    private deletion: AccountDeletion,
  ) {
    this.sharing = new TimelineSharing(db, deletion);
  }
  async record(id: string) {
    return (
      (await this.db.get<JournalEntry>('journal', id)) ||
      (await this.db.get<JournalEntry>('space-journal', id))
    );
  }
  async recordOwner(id: string) {
    return (await this.db.owner('journal', id)) || (await this.db.owner('space-journal', id));
  }
  private async entries(owner: string) {
    return [
      ...(await this.db.list<JournalEntry>('journal', owner)),
      ...(await this.db.list<JournalEntry>('space-journal', owner)),
    ];
  }
  private async casEntry(id: string, owner: string, revision: number, next: JournalEntry) {
    const previous = (await this.db.owner('journal', id)) ? 'journal' : 'space-journal';
    const kind =
      next.visibility !== 'private' && next.spaceId && next.spaceId !== owner
        ? 'space-journal'
        : 'journal';
    if (kind === previous) return this.db.compareAndSwap(kind, id, owner, revision, next);
    return (
      (
        await this.db.query(
          'UPDATE records SET kind=?,payload=?,revision=? WHERE kind=? AND id=? AND owner=? AND revision=? RETURNING id',
          [kind, JSON.stringify(next), next.revision, previous, id, owner, revision],
        )
      ).length > 0
    );
  }
  private async entryAccess(actor: string, owner: string, entry: JournalEntry) {
    if (actor !== owner && (await privateEntry(this.db, owner, entry)))
      throw new NotFoundException();
    return this.sharing.access(actor, owner, entry.spaceId || owner);
  }
  private async ownerOf(actor: string, id: string) {
    const owner = await this.recordOwner(id);
    if (!owner) throw new NotFoundException('Không tìm thấy dấu mốc.');
    const entry = await this.record(id);
    if (!entry || (actor !== owner && (await privateEntry(this.db, owner, entry))))
      throw new NotFoundException('Không tìm thấy dấu mốc.');
    await this.entryAccess(actor, owner, entry);
    return owner;
  }
  private async present(actor: string, owner: string, entry: JournalEntry): Promise<JournalEntry> {
    entry = (await this.decorate(actor, owner, [entry]))[0];
    if (actor === owner) return entry;
    const grant = (await this.sharing.access(actor, owner, entry.spaceId || owner))!;
    const profile = await profileView(this.db, owner, grant.ownerLabel);
    return {
      ...entry,
      timelineId: entry.spaceId || owner,
      timelineLabel: entry.spaceTitle || 'Không gian chung',
      timelineAvatarUrl: profile.avatarUrl,
      calendarVisible: grant.showOnCalendar,
    };
  }
  async decorate(
    actor: string,
    owner: string,
    entries: JournalEntry[],
    knownSpaces?: import('../../../packages/domain/journal.js').TimelineSpace[],
  ) {
    const spaces = knownSpaces || (await this.sharing.state(actor)).spaces || [];
    const legacy = entries.filter((e) => !e.createdBy),
      creators = new Map<string, string>();
    if (legacy.length) {
      const field = (name: string) =>
        this.db.driver === 'postgresql'
          ? `payload::jsonb->>'${name}'`
          : `json_extract(payload,'$.${name}')`;
      const rows = await this.db.query(
        `SELECT ${field('entryId')} AS entry_id,${field('actorId')} AS actor_id FROM records WHERE kind='journal-version' AND owner=? AND ${field('action')}='create' AND ${field('entryId')} IN (${legacy.map(() => '?').join(',')})`,
        [owner, ...legacy.map((e) => e.id)],
      );
      for (const row of rows) creators.set(String(row.entry_id), String(row.actor_id));
    }
    const legacyShared = await hasSharedHistory(this.db, owner);
    return entries.map((entry) => {
      const isPrivate = entry.visibility ? entry.visibility === 'private' : !legacyShared;
      const spaceId = isPrivate ? privateSpaceId(owner) : entry.spaceId || owner,
        space = spaces.find((s) => s.id === spaceId);
      const createdBy = entry.createdBy || creators.get(entry.id),
        author = space?.members.find((m) => m.id === createdBy);
      return {
        ...entry,
        createdBy,
        authorName: author?.displayName || (createdBy ? 'Thành viên trước đây' : 'Thành viên'),
        authorAvatarUrl: author?.avatarUrl,
        visibility: isPrivate ? ('private' as const) : ('shared' as const),
        canChangeSpace: actor === owner,
        spaceId,
        spaceTitle: isPrivate ? 'Không gian riêng' : space?.title || 'Không gian chung',
      };
    });
  }
  async state(actor: string, includeSharing = false) {
    const sharing = await this.sharing.state(actor),
      owners = [
        ...new Set([
          actor,
          ...sharing.grants
            .filter((g) => g.memberId === actor && g.state === 'active')
            .map((g) => g.timelineOwner),
        ]),
      ].sort();
    const memberSpaces = sharing.grants
      .filter((g) => g.memberId === actor && g.state === 'active')
      .map(grantSpace);
    const rows = await this.db.query(
      `SELECT kind,id,owner,revision FROM records r WHERE kind IN ('journal','space-journal','profile','timeline-heading','timeline-space') AND owner IN (${owners.map(() => '?').join(',')}) AND (r.kind NOT IN ('journal','space-journal') OR r.owner=? OR (${sharedJournalSql(this.db.driver)} AND ${spaceField(this.db.driver)} IN (${
        sharing.grants
          .filter((g) => g.memberId === actor && g.state === 'active')
          .map(() => '?')
          .join(',') || "''"
      }))) AND (r.kind<>'timeline-heading' OR r.owner=?) AND (r.kind<>'timeline-space' OR r.owner=? OR r.id IN (${memberSpaces.map(() => '?').join(',') || "''"})) ORDER BY kind,id`,
      [
        ...owners,
        actor,
        ...sharing.grants
          .filter((g) => g.memberId === actor && g.state === 'active')
          .map(grantSpace),
        actor,
        actor,
        ...memberSpaces,
      ],
    );
    const scope = createHash('sha256')
      .update(
        JSON.stringify([
          actor,
          sharing.spaces,
          sharing.grants.map((g) => [g.id, g.state, g.revision, g.showOnCalendar]),
        ]),
      )
      .digest('hex');
    const albums = await this.db.query(
      "SELECT id,revision FROM records WHERE kind='album' AND owner=? ORDER BY id",
      [actor],
    );
    return {
      scope,
      ...(includeSharing ? { sharing } : {}),
      albumVersion: createHash('sha256').update(JSON.stringify(albums)).digest('hex'),
      version: createHash('sha256')
        .update(JSON.stringify([scope, rows, albums]))
        .digest('hex'),
    };
  }
  private async validatePlan(
    actor: string,
    owner: string,
    content: z.infer<typeof journalContentSchema>,
    current?: JournalEntry,
    personal = false,
    restoringPlan = false,
    spaceId?: string,
  ) {
    if (!content.plan) return;
    const members = new Set(
      (
        await this.sharing.space(
          actor,
          personal ? privateSpaceId(owner) : spaceId || current?.spaceId || owner,
        )
      ).members.map((m) => m.id),
    );
    for (const task of content.plan.checklist) {
      if (!task.assigneeId || members.has(task.assigneeId)) continue;
      const old = current?.plan?.checklist.find((t) => t.id === task.id);
      if (old?.assigneeId !== task.assigneeId)
        throw new BadRequestException('Chỉ phân công cho thành viên đang tham gia không gian.');
    }
    if (
      content.kind !== 'plan' &&
      current?.kind !== 'plan' &&
      !current?.plan &&
      !(restoringPlan && personal)
    )
      throw new BadRequestException('Checklist chỉ dành cho kế hoạch.');
  }
  private async withTimeline<T>(actor: string, owner: string, action: () => Promise<T>) {
    const operations: string[] = [];
    try {
      for (const id of [...new Set([actor, owner])].sort())
        operations.push(await this.deletion.begin(id));
      return await this.db.transaction(async () => {
        await this.sharing.lock(owner, actor);
        await this.sharing.ownerAccess(actor, owner);
        return action();
      });
    } finally {
      for (const operation of operations.reverse()) await this.deletion.end(operation);
    }
  }
  private async guarded<T>(owner: string, action: () => Promise<T>) {
    const operation = await this.deletion.begin(owner);
    try {
      return await action();
    } finally {
      await this.deletion.end(operation);
    }
  }
  async list(actor: string) {
    const state = await this.sharing.state(actor),
      grants = state.grants.filter((g) => g.memberId === actor && g.state === 'active');
    const owners = [...new Set([actor, ...grants.map((g) => g.timelineOwner)])],
      result: JournalEntry[] = [];
    for (const owner of owners) {
      const rows = (await this.entries(owner)).filter(
        (e) =>
          !e.deletedAt &&
          (owner === actor ||
            grants.some(
              (g) =>
                g.timelineOwner === owner &&
                grantSpace(g) === (e.spaceId || owner) &&
                e.visibility !== 'private',
            )),
      );
      const profile = owner === actor ? undefined : await profileView(this.db, owner, 'Thành viên');
      for (const entry of await this.decorate(actor, owner, rows, state.spaces)) {
        const grant = grants.find(
          (g) => g.timelineOwner === owner && grantSpace(g) === entry.spaceId,
        );
        result.push(
          owner === actor
            ? entry
            : {
                ...entry,
                timelineId: entry.spaceId,
                timelineLabel: entry.spaceTitle,
                timelineAvatarUrl: profile?.avatarUrl,
                calendarVisible: grant!.showOnCalendar,
              },
        );
      }
    }
    return result.sort(
      (a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt),
    );
  }
  async heading(owner: string): Promise<TimelineHeading> {
    return (
      (await this.db.list<TimelineHeading>('timeline-heading', owner))[0] || {
        ...defaultTimelineHeading,
      }
    );
  }
  async saveHeading(owner: string, body: unknown) {
    const input = z
      .object({ expectedRevision: z.number().int().min(-1), content: timelineHeadingSchema })
      .parse(body);
    return this.guarded(owner, async () => {
      const heading = { ...input.content, revision: input.expectedRevision + 1 };
      const saved =
        input.expectedRevision === -1
          ? await this.db.insert('timeline-heading', owner, owner, heading)
          : await this.db.compareAndSwap(
              'timeline-heading',
              owner,
              owner,
              input.expectedRevision,
              heading,
            );
      if (!saved)
        throw new ConflictException(
          'Tiêu đề timeline vừa thay đổi. Nội dung đang nhập được giữ; tải lại trước khi sửa tiếp.',
        );
      return heading;
    });
  }
  async owned(actor: string, id: string) {
    await this.ownerOf(actor, id);
    const entry = await this.record(id);
    if (!entry || entry.deletedAt) throw new NotFoundException('Không tìm thấy dấu mốc.');
    return entry;
  }
  async mediaAccess(actor: string, id: string, mediaId: string, clip = false) {
    const text = (payload: string, key: string) =>
      this.db.driver === 'postgresql'
        ? `${payload}::jsonb->>'${key}'`
        : `json_extract(${payload},'$.${key}')`;
    const array = (key: string) =>
      this.db.driver === 'postgresql'
        ? `r.payload::jsonb->'${key}'`
        : `json_extract(r.payload,'$.${key}')`;
    const rows = await this.db.query(
      `SELECT r.owner,${array('assets')} AS assets,${array('clips')} AS clips FROM records r WHERE r.kind IN ('journal','space-journal') AND r.id=? AND ${text('r.payload', 'deletedAt')} IS NULL
      AND NOT EXISTS(SELECT 1 FROM account_deletions d WHERE d.owner=r.owner OR d.owner=?)
      AND (r.owner=? OR (${sharedJournalSql(this.db.driver)} AND EXISTS(
        SELECT 1 FROM records g JOIN records a ON a.kind='account' AND a.owner=? JOIN records o ON o.kind='account' AND o.owner=r.owner
        WHERE g.kind IN ('timeline-grant','space-grant') AND g.owner=r.owner AND ${text('g.payload', 'memberId')}=? AND ${text('g.payload', 'state')}='active' AND COALESCE(${text('g.payload', 'spaceId')},g.owner)=${spaceField(this.db.driver)}
        AND ${text('a.payload', 'deletingAt')} IS NULL AND ${text('o.payload', 'deletingAt')} IS NULL)))`,
      [id, actor, actor, actor, actor],
    );
    const row = rows[0];
    if (!row) throw new NotFoundException('Không tìm thấy media.');
    const value = clip ? row.clips : row.assets;
    const media = (typeof value === 'string' ? JSON.parse(value) : value || []).find(
      (a: { id: string }) => a.id === mediaId,
    );
    if (!media) throw new NotFoundException('Không tìm thấy media.');
    return { owner: String(row.owner), media };
  }
  async read(actor: string, id: string) {
    const owner = await this.ownerOf(actor, id);
    return this.present(actor, owner, await this.owned(actor, id));
  }
  async create(
    actor: string,
    body: unknown,
    initial?: { id: string; assets: Asset[]; clips?: JournalClip[]; restoredPlan?: true },
  ) {
    const content = journalContentSchema.parse(body);
    const { timelineId } = z.object({ timelineId: z.uuid().optional() }).parse(body);
    const personal = timelineId === privateSpaceId(actor);
    const selectedSpace = personal ? undefined : timelineId;
    const owner = personal ? actor : timelineId ? await this.sharing.spaceOwner(timelineId) : actor;
    return this.withTimeline(actor, owner, () =>
      this.db.transaction(async () => {
        if (this.db.driver === 'postgresql')
          await this.db.query('SELECT pg_advisory_xact_lock(hashtext(?))', ['journal:' + owner]);
        if ((await this.entries(owner)).length >= 500)
          throw new BadRequestException('Tối đa 500 dấu mốc và ghi chú.');
        const now = new Date().toISOString(),
          entry: JournalEntry = {
            ...content,
            visibility:
              personal || (!timelineId && !(await hasSharedHistory(this.db, owner)))
                ? 'private'
                : 'shared',
            ...(selectedSpace ? { spaceId: selectedSpace } : {}),
            createdBy: actor,
            updatedBy: actor,
            id: initial?.id ?? randomUUID(),
            revision: 0,
            assets: initial?.assets ?? [],
            ...(initial?.clips?.length ? { clips: initial.clips } : {}),
            createdAt: now,
            updatedAt: now,
          };
        await this.validatePlan(
          actor,
          owner,
          content,
          undefined,
          entry.visibility === 'private',
          initial?.restoredPlan === true,
          selectedSpace,
        );
        await this.sharing.access(actor, owner, selectedSpace || owner);
        if (entry.visibility === 'shared') {
          entry.spaceId = selectedSpace || owner;
          await freezeLegacyPrivate(this.db, owner);
          await this.db.insert('timeline-space', entry.spaceId || owner, owner, {
            id: entry.spaceId || owner,
            ownerId: owner,
            revision: 0,
            title: 'Không gian chung',
          });
        }
        await this.db.insert(
          entry.spaceId && entry.spaceId !== owner && entry.visibility === 'shared'
            ? 'space-journal'
            : 'journal',
          entry.id,
          owner,
          entry,
        );
        await this.checkpoint(owner, actor, entry, 'create');
        return this.present(actor, owner, entry);
      }),
    );
  }
  async save(actor: string, id: string, body: unknown) {
    const owner = await this.ownerOf(actor, id);
    return this.withTimeline(actor, owner, async () => {
      const input = z
        .object({
          expectedRevision: z.number().int().nonnegative(),
          content: journalContentSchema,
          spaceId: z.uuid().optional(),
        })
        .parse(body);
      const current = await this.owned(actor, id),
        entry = {
          ...current,
          ...input.content,
          ...(current.plan && !input.content.plan ? { plan: current.plan } : {}),
          updatedBy: actor,
          revision: input.expectedRevision + 1,
          updatedAt: new Date().toISOString(),
        };
      if (input.spaceId) {
        if (actor !== owner)
          throw new ForbiddenException('Chỉ người quản lý dữ liệu được đổi không gian lưu.');
        if (
          input.spaceId !== privateSpaceId(owner) &&
          (await this.sharing.spaceOwner(input.spaceId)) !== owner
        )
          throw new BadRequestException('Chỉ chuyển giữa các không gian do bạn quản lý.');
        entry.visibility = input.spaceId === privateSpaceId(owner) ? 'private' : 'shared';
        entry.spaceId = entry.visibility === 'shared' ? input.spaceId : undefined;
        if (entry.visibility === 'shared') {
          await freezeLegacyPrivate(this.db, owner, id);
          await this.db.insert('timeline-space', entry.spaceId || owner, owner, {
            id: entry.spaceId || owner,
            ownerId: owner,
            revision: 0,
            title: 'Không gian chung',
          });
        }
      }
      await this.validatePlan(
        actor,
        owner,
        input.content,
        current,
        await privateEntry(this.db, owner, entry),
        false,
        entry.spaceId,
      );
      if (current.kind === 'plan' && entry.kind === 'memory')
        entry.plan = { ...(entry.plan || { checklist: [] }), status: 'completed' };
      entry.completedAt =
        entry.plan?.status === 'completed'
          ? current.completedAt || new Date().toISOString()
          : undefined;
      await this.checkpoint(owner, owner, current, 'previous');
      if (!(await this.casEntry(id, owner, input.expectedRevision, entry)))
        throw new ConflictException(
          'Dấu mốc vừa thay đổi. Tải lại trước khi lưu; nội dung bạn đang nhập vẫn được giữ.',
        );
      await this.checkpoint(owner, actor, entry, 'edit');
      return this.present(actor, owner, entry);
    });
  }
  async remove(actor: string, id: string, body: unknown) {
    return this.withEntry(actor, id, false, async (entry, owner) => {
      const { expectedRevision } = z
        .object({ expectedRevision: z.number().int().nonnegative() })
        .parse(body);
      if (entry.revision !== expectedRevision)
        throw new ConflictException('Dấu mốc vừa thay đổi. Tải lại trước khi xóa.');
      await this.checkpoint(owner, owner, entry, 'previous');
      const next = {
        ...entry,
        revision: entry.revision + 1,
        deletedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      if (!(await this.casEntry(id, owner, expectedRevision, next)))
        throw new ConflictException('Dấu mốc vừa thay đổi.');
      await this.checkpoint(owner, actor, next, 'trash');
      return { ok: true, cleanupPending: false };
    });
  }
  async purge(actor: string, id: string, body: unknown) {
    const owner = await this.ownerOf(actor, id);
    if (actor !== owner) throw new ForbiddenException('Chỉ chủ dòng thời gian được xóa vĩnh viễn.');
    const { expectedRevision } = z
      .object({ expectedRevision: z.number().int().nonnegative() })
      .parse(body);
    const operation = await this.deletion.begin(owner);
    try {
      const entry = await this.withTimeline(actor, owner, async () => {
        const entry = await this.record(id);
        if (!entry?.deletedAt) throw new BadRequestException('Chuyển dấu mốc vào thùng rác trước.');
        if (entry.revision !== expectedRevision)
          throw new ConflictException('Dấu mốc vừa thay đổi. Tải lại trước khi xóa.');
        const versions = await this.versions(owner, id);
        entry.assets = [
          ...new Map(
            [...entry.assets, ...versions.flatMap((v) => v.snapshot.assets)].map((a) => [a.id, a]),
          ).values(),
        ];
        entry.clips = [
          ...new Map(
            [...(entry.clips || []), ...versions.flatMap((v) => v.snapshot.clips || [])].map(
              (c) => [c.id, c],
            ),
          ).values(),
        ];
        await this.deletion.track(operation, [
          ...entry.assets.map((a) => 'journal/' + a.id + '.jpg'),
          ...journalClipKeys(entry),
        ]);
        const removed = await this.db.query(
          "DELETE FROM records WHERE kind IN ('journal','space-journal') AND id=? AND owner=? AND revision=? RETURNING id",
          [id, owner, expectedRevision],
        );
        if (!removed.length)
          throw new ConflictException('Dấu mốc vừa thay đổi. Tải lại trước khi xóa.');
        for (const version of versions) await this.db.remove('journal-version', version.id);
        for (const kind of ['journal-comment', 'journal-reaction'])
          await this.db.query('DELETE FROM records WHERE kind=? AND id LIKE ? RETURNING id', [
            kind,
            id + ':%',
          ]);
        return entry;
      });
      const results = await Promise.allSettled(
        [...entry.assets.map((a) => 'journal/' + a.id + '.jpg'), ...journalClipKeys(entry)].map(
          (key) => this.resources.remove(key),
        ),
      );
      return { ok: true, cleanupPending: results.some((r) => r.status === 'rejected') };
    } finally {
      await this.deletion.end(operation);
    }
  }
  async upload(
    actor: string,
    id: string,
    file: Express.Multer.File | undefined,
    uploadId?: unknown,
  ) {
    await this.owned(actor, id);
    if (!file) throw new BadRequestException('Chọn một ảnh.');
    return new UploadReceipts(this.db, this.deletion).run(
      actor,
      'journal:' + id,
      uploadId,
      file.buffer,
      async (assetId) => {
        const owner = await this.ownerOf(actor, id),
          entry = await this.owned(actor, id);
        return entry.assets.some((a) => a.id === assetId)
          ? this.present(actor, owner, entry)
          : undefined;
      },
      (commit) => this.uploadPhoto(actor, id, file, commit),
    );
  }
  async uploadClip(
    actor: string,
    id: string,
    file: Express.Multer.File | undefined,
    uploadId?: unknown,
  ) {
    await this.owned(actor, id);
    if (!file || file.size > 20 * 1048576)
      throw new BadRequestException('Chọn clip 1–10 giây, tối đa 20 MB.');
    return new UploadReceipts(this.db, this.deletion).run(
      actor,
      'journal-clip:' + id,
      uploadId,
      file.buffer,
      async (clipId) => {
        const owner = await this.ownerOf(actor, id),
          entry = await this.owned(actor, id);
        return entry.clips?.some((c) => c.id === clipId)
          ? this.present(actor, owner, entry)
          : undefined;
      },
      async (commit) => {
        // Leave headroom under the 120s external-rewrite proxy timeout.
        const deadline = Date.now() + 110000;
        const owner = await this.ownerOf(actor, id);
        if (((await this.owned(actor, id)).clips?.length || 0) >= 2)
          throw new BadRequestException('Mỗi dấu mốc tối đa 2 clip.');
        let normalized: Awaited<ReturnType<typeof normalizeClip>>;
        try {
          normalized = await normalizeClip(file.buffer);
        } catch (error) {
          if (error instanceof ClipBusyError)
            throw new HttpException({ message: error.message, code: 'CLIP_BUSY' }, 503);
          throw new BadRequestException((error as Error).message);
        }
        const clipId = randomUUID(),
          keys = clipKeys(clipId),
          operation = await this.deletion.begin(owner);
        try {
          await this.deletion.track(operation, [...keys]);
          for (const [i, bytes] of [normalized.bytes, normalized.poster].entries()) {
            const remaining = deadline - Date.now();
            if (remaining <= 0)
              throw new BadRequestException('Tải clip quá lâu. Hãy thử lại clip chưa lưu.');
            await this.resources.reserve(owner, keys[i], bytes.length);
            await this.store.put(
              keys[i],
              bytes,
              i === 0 ? 'video/mp4' : 'image/webp',
              AbortSignal.timeout(Math.min(UPLOAD_TIMEOUT_MS, remaining)),
            );
          }
          const clip = clipUrls(id, {
            id: clipId,
            name: file.originalname.slice(0, 150) || 'Khoảnh khắc.mp4',
            duration: normalized.duration,
            width: normalized.width,
            height: normalized.height,
            bytes: normalized.bytes.length,
            posterBytes: normalized.poster.length,
            url: '',
            posterUrl: '',
          });
          for (let attempt = 0; attempt < 5; attempt++) {
            const current = await this.owned(actor, id);
            if ((current.clips?.length || 0) >= 2)
              throw new BadRequestException('Mỗi dấu mốc tối đa 2 clip.');
            const next = {
              ...current,
              clips: [...(current.clips || []), clip],
              revision: current.revision + 1,
              updatedAt: new Date().toISOString(),
            };
            const saved = await this.withTimeline(actor, owner, () =>
              commit(clipId, async () => {
                if ((await this.owned(actor, id)).revision !== current.revision) return null;
                await this.checkpoint(owner, owner, current, 'previous');
                if (!(await this.casEntry(id, owner, current.revision, next))) return null;
                await this.checkpoint(owner, actor, next, 'clip');
                return this.present(actor, owner, next);
              }),
            );
            if (saved) return saved;
          }
          throw new ConflictException('Dấu mốc vừa thay đổi. Thử lại clip chưa lưu.');
        } catch (error) {
          try {
            await this.cleanupUnpublished(actor, owner, id, [...keys]);
          } catch {
            logEvent('journal_clip_cleanup_deferred');
          }
          throw error;
        } finally {
          await this.deletion.end(operation);
        }
      },
    );
  }
  async clipStatus(actor: string, id: string, uploadId: unknown, hash: unknown) {
    await this.owned(actor, id);
    return new UploadReceipts(this.db, this.deletion).status(
      actor,
      'journal-clip:' + id,
      uploadId,
      hash,
      async (clipId) => {
        const entry = await this.owned(actor, id);
        return entry.clips?.some((c) => c.id === clipId)
          ? this.present(actor, await this.ownerOf(actor, id), entry)
          : undefined;
      },
    );
  }
  async removeClip(actor: string, id: string, clipId: string, body: unknown) {
    return this.withEntry(actor, id, false, async (current, owner) => {
      const { expectedRevision } = z
        .object({ expectedRevision: z.number().int().nonnegative() })
        .parse(body);
      if (!current.clips?.some((c) => c.id === clipId)) throw new NotFoundException();
      if (current.revision !== expectedRevision)
        throw new ConflictException('Dấu mốc vừa thay đổi. Tải lại trước khi gỡ clip.');
      const next = {
        ...current,
        clips: current.clips.filter((c) => c.id !== clipId),
        revision: current.revision + 1,
        updatedAt: new Date().toISOString(),
      };
      await this.checkpoint(owner, owner, current, 'previous');
      if (!(await this.casEntry(id, owner, expectedRevision, next))) throw new ConflictException();
      await this.checkpoint(owner, actor, next, 'remove-clip');
      return this.present(actor, owner, next);
    });
  }
  async archivedClip(actor: string, id: string, clipId: string, history: boolean) {
    const version = history ? await this.db.get<JournalVersion>('journal-version', id) : undefined;
    if (history && !version) throw new NotFoundException();
    return this.withEntry(actor, version?.entryId || id, true, async (current) => {
      const entry = version?.snapshot || current;
      if (!history && !entry.deletedAt) throw new NotFoundException();
      if (!entry.clips?.some((c) => c.id === clipId)) throw new NotFoundException();
      return clipKeys(clipId);
    });
  }
  private async cleanupUnpublished(actor: string, owner: string, id: string, keys: string[]) {
    // A read without the writer's lock can miss a COMMIT still finishing after connection loss.
    const safe = await this.db.transaction(async () => {
      await this.sharing.lock(owner, actor);
      // Imports copy journal media to fresh keys; these keys belong to this entry and its history.
      const current = await this.record(id),
        versions = await this.versions(owner, id);
      const snapshots = [...(current ? [current] : []), ...versions.map((v) => v.snapshot)];
      const references = new Set(
        snapshots.flatMap((entry) => [
          ...(entry.assets || []).map((a) => 'journal/' + a.id + '.jpg'),
          ...journalClipKeys(entry),
        ]),
      );
      return keys.every((key) => !references.has(key));
    });
    if (safe) for (const key of keys) await this.resources.remove(key);
  }
  private async uploadPhoto(
    actor: string,
    id: string,
    file: Express.Multer.File,
    commit: UploadCommit,
  ) {
    const started = performance.now();
    const owner = await this.ownerOf(actor, id);
    if (!file || file.size > 20 * 1048576)
      throw new BadRequestException('Chọn ảnh JPEG/PNG/WebP tối đa 20 MB.');
    let result: Awaited<ReturnType<typeof normalizePhoto>>;
    try {
      result = await normalizePhoto(file.buffer, 'jpeg');
    } catch {
      throw new BadRequestException(
        'Ảnh không hợp lệ; chỉ hỗ trợ JPEG/PNG/WebP tối đa 40 megapixel.',
      );
    }
    const assetId = randomUUID(),
      key = 'journal/' + assetId + '.jpg',
      operation = await this.deletion.begin(owner, key);
    const prepared = performance.now();
    try {
      await this.resources.reserve(owner, key, result.data.length);
      await this.store.put(key, result.data, 'image/jpeg', AbortSignal.timeout(UPLOAD_TIMEOUT_MS));
      const stored = performance.now();
      for (let i = 0; i < 5; i++) {
        const current = await this.owned(actor, id);
        if (current.assets.length >= 6) throw new BadRequestException('Mỗi dấu mốc tối đa 6 ảnh.');
        const entry = {
          ...current,
          revision: current.revision + 1,
          updatedAt: new Date().toISOString(),
          assets: [
            ...current.assets,
            {
              id: assetId,
              name: file.originalname.slice(0, 150),
              width: result.info.width,
              height: result.info.height,
              bytes: result.data.length,
              url: `/api/journal/${id}/assets/${assetId}`,
            },
          ],
        };
        const saved = await this.withTimeline(actor, owner, () =>
          commit(assetId, async () => {
            if ((await this.owned(actor, id)).revision !== current.revision) return null;
            await this.checkpoint(owner, owner, current, 'previous');
            if (!(await this.casEntry(id, owner, current.revision, entry))) return null;
            await this.checkpoint(owner, actor, entry, 'photo');
            return this.present(actor, owner, entry);
          }),
        );
        if (saved) {
          logEvent('image_upload_completed', {
            source: 'milestone',
            bytesReceived: file.size,
            bytesStored: result.data.length,
            prepareMs: Math.round(prepared - started),
            storageMs: Math.round(stored - prepared),
            metadataMs: Math.round(performance.now() - stored),
          });
          return saved;
        }
      }
      throw new ConflictException('Dấu mốc đang thay đổi. Vui lòng tải ảnh lại.');
    } catch (error) {
      try {
        await this.cleanupUnpublished(actor, owner, id, [key]);
      } catch {
        logEvent('journal_media_cleanup_deferred');
      }
      throw error;
    } finally {
      await this.deletion.end(operation);
    }
  }
  async removeAsset(actor: string, id: string, assetId: string, body: unknown) {
    const owner = await this.ownerOf(actor, id);
    return this.guarded(owner, async () => {
      const saved = await this.withTimeline(actor, owner, async () => {
        const { expectedRevision } = z
            .object({ expectedRevision: z.number().int().nonnegative() })
            .parse(body),
          current = await this.owned(actor, id);
        if (!current.assets.some((a) => a.id === assetId))
          throw new NotFoundException('Không tìm thấy ảnh.');
        const entry = {
          ...current,
          revision: current.revision + 1,
          assets: current.assets.filter((a) => a.id !== assetId),
          updatedAt: new Date().toISOString(),
        };
        await this.checkpoint(owner, owner, current, 'previous');
        if (!(await this.casEntry(id, owner, expectedRevision, entry)))
          throw new ConflictException('Dấu mốc vừa thay đổi. Vui lòng tải lại.');
        await this.checkpoint(owner, actor, entry, 'remove-photo');
        return this.present(actor, owner, entry);
      });
      return saved;
    });
  }
  async withEntry<T>(
    actor: string,
    id: string,
    trashed: boolean,
    action: (entry: JournalEntry, owner: string) => Promise<T>,
  ) {
    const owner = await this.ownerOf(actor, id);
    return this.withTimeline(actor, owner, async () => {
      const entry = await this.record(id);
      if (!entry || (!trashed && entry.deletedAt))
        throw new NotFoundException('Không tìm thấy dấu mốc.');
      await this.entryAccess(actor, owner, entry);
      return action(entry, owner);
    });
  }
  private async versions(owner: string, id: string) {
    return (
      await this.db.query('SELECT payload FROM records WHERE kind=? AND owner=? AND id LIKE ?', [
        'journal-version',
        owner,
        id + ':%',
      ])
    )
      .map((row) => JSON.parse(String(row.payload)) as JournalVersion)
      .sort((a, b) => b.snapshot.revision - a.snapshot.revision);
  }
  private async checkpoint(owner: string, actorId: string, snapshot: JournalEntry, action: string) {
    const versions = await this.versions(owner, snapshot.id);
    if (versions.some((v) => v.snapshot.revision === snapshot.revision)) return;
    const version: JournalVersion = {
      id: snapshot.id + ':' + randomUUID(),
      entryId: snapshot.id,
      actorId,
      action,
      createdAt: new Date().toISOString(),
      snapshot,
    };
    await this.db.insert('journal-version', version.id, owner, version);
    for (const old of [version, ...versions].slice(20))
      await this.db.remove('journal-version', old.id);
  }
  async history(actor: string, id: string) {
    return this.withEntry(actor, id, true, async (_, owner) =>
      Promise.all(
        (await this.versions(owner, id)).map(async (v) => ({
          ...v,
          actorName: (await this.authorView(actor, v.actorId)).displayName,
          snapshot: {
            ...v.snapshot,
            clips: v.snapshot.clips?.map((c) => clipUrls(v.id, c, 'journal-history')),
            assets: v.snapshot.assets.map((a) => ({
              ...a,
              url: `/api/journal-history/${v.id}/assets/${a.id}`,
            })),
          },
        })),
      ),
    );
  }
  async authorView(actor: string, subject: string) {
    try {
      await this.sharing.profileAccess(actor, subject);
      return profileView(this.db, subject, 'Thành viên');
    } catch (error) {
      if (!(error instanceof NotFoundException)) throw error;
      return { displayName: 'Thành viên trước đây', avatarUrl: undefined };
    }
  }
  async trash(actor: string) {
    const state = await this.sharing.state(actor),
      grants = state.grants.filter((g) => g.state === 'active' && g.memberId === actor),
      rows: JournalEntry[] = [];
    for (const owner of [...new Set([actor, ...grants.map((g) => g.timelineOwner)])])
      for (const entry of await this.entries(owner))
        if (
          entry.deletedAt &&
          (owner === actor ||
            (entry.visibility !== 'private' &&
              grants.some(
                (g) => g.timelineOwner === owner && grantSpace(g) === (entry.spaceId || owner),
              )))
        )
          rows.push({
            ...(await this.present(actor, owner, entry)),
            clips: entry.clips?.map((c) => clipUrls(entry.id, c, 'journal-trash')),
            assets: entry.assets.map((a) => ({
              ...a,
              url: '/api/journal-trash/' + entry.id + '/assets/' + a.id,
            })),
          });
    return rows.sort((a, b) => b.deletedAt!.localeCompare(a.deletedAt!));
  }
  async restore(actor: string, id: string, body: unknown, versionId?: string) {
    return this.withEntry(actor, id, true, async (current, owner) => {
      const { expectedRevision } = z
        .object({ expectedRevision: z.number().int().nonnegative() })
        .parse(body);
      if (current.revision !== expectedRevision)
        throw new ConflictException('Dấu mốc vừa thay đổi. Tải lại trước khi khôi phục.');
      if (!versionId && !current.deletedAt)
        throw new BadRequestException('Dấu mốc không ở trong thùng rác.');
      const version = versionId
        ? (await this.versions(owner, id)).find((v) => v.id === versionId)
        : undefined;
      if (versionId && !version) throw new NotFoundException('Phiên bản không còn được giữ.');
      await this.checkpoint(owner, owner, current, 'previous');
      const next: JournalEntry = {
        ...(version?.snapshot || current),
        visibility: (await privateEntry(this.db, owner, current)) ? 'private' : 'shared',
        spaceId: current.spaceId,
        deletedAt: undefined,
        revision: current.revision + 1,
        updatedAt: new Date().toISOString(),
        clips: (version?.snapshot || current).clips?.map((c) => clipUrls(id, c)),
        assets: (version?.snapshot || current).assets.map((a) => ({
          ...a,
          url: `/api/journal/${id}/assets/${a.id}`,
        })),
      };
      if (!(await this.casEntry(id, owner, expectedRevision, next)))
        throw new ConflictException('Dấu mốc vừa thay đổi.');
      await this.checkpoint(owner, actor, next, versionId ? 'restore-version' : 'restore');
      return this.present(actor, owner, next);
    });
  }
  async archivedAsset(actor: string, id: string, assetId: string, history: boolean) {
    if (history) {
      const version = await this.db.get<JournalVersion>('journal-version', id);
      if (!version) throw new NotFoundException();
      return this.withEntry(actor, version.entryId, true, async () => {
        if (!version.snapshot.assets.some((a) => a.id === assetId)) throw new NotFoundException();
        return 'journal/' + assetId + '.jpg';
      });
    }
    return this.withEntry(actor, id, true, async (entry) => {
      if (!entry.deletedAt || !entry.assets.some((a) => a.id === assetId))
        throw new NotFoundException();
      return 'journal/' + assetId + '.jpg';
    });
  }
}
