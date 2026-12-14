import { spaceCreateSchema, spaceRenameSchema } from '../../../packages/domain/journal.js';
import { grantSpace, spaceOwner } from './space-scope.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID, randomBytes } from 'node:crypto';
import { z } from 'zod';
import type {
  TimelineGrant,
  TimelineSharingState,
  TimelineSpace,
} from '../../../packages/domain/journal.js';
import { Repository } from './database.js';
import { AccountDeletion } from './account-deletion.js';
import { authHash, type Account } from './auth.js';
import { profileView } from './profile-view.js';
import { privateSpaceId, hasSharedHistory, freezeLegacyPrivate } from './journal-privacy.js';

export class TimelineSharing {
  constructor(
    private db: Repository,
    private deletion: AccountDeletion,
  ) {}
  async lock(owner: string, actor = owner) {
    if (this.db.driver === 'postgresql') {
      for (const id of [...new Set([owner, actor])].sort())
        await this.db.query('SELECT pg_advisory_xact_lock(hashtext(?))', ['owner-operation:' + id]);
      await this.db.query('SELECT pg_advisory_xact_lock(hashtext(?))', ['timeline:' + owner]);
    }
  }
  async createPair(actor: string, raw: unknown = {}) {
    const { spaceId = actor } = z.object({ spaceId: z.uuid().optional() }).parse(raw || {});
    if ((await this.spaceOwner(spaceId)) !== actor) throw new ForbiddenException();
    await this.verified(actor);
    const operation = await this.deletion.begin(actor);
    try {
      return await this.db.transaction(async () => {
        await this.lock(actor);
        await this.verified(actor);
        for (const row of await this.db.query(
          "SELECT kind,id,payload FROM records WHERE kind IN ('timeline-pair','space-pair') AND owner=?",
          [actor],
        ))
          if ((JSON.parse(String(row.payload)).spaceId || actor) === spaceId)
            await this.db.remove(String(row.kind), String(row.id));
        const token = randomBytes(32).toString('hex'),
          expiresAt = (await this.db.now()) + 15 * 60000;
        await this.db.insert(
          spaceId === actor ? 'timeline-pair' : 'space-pair',
          authHash(token),
          actor,
          {
            owner: actor,
            spaceId,
            expiresAt,
            revision: 0,
          },
        );
        return { token, expiresAt: new Date(expiresAt).toISOString() };
      });
    } finally {
      await this.deletion.end(operation);
    }
  }
  async revokePair(actor: string, raw: unknown = {}) {
    const { spaceId = actor } = z.object({ spaceId: z.uuid().optional() }).parse(raw || {});
    const operation = await this.deletion.begin(actor);
    try {
      return await this.db.transaction(async () => {
        await this.lock(actor);
        await this.db.query(
          "DELETE FROM records WHERE kind IN ('timeline-pair','space-pair') AND owner=? AND COALESCE(" +
            (this.db.driver === 'postgresql'
              ? "payload::jsonb->>'spaceId'"
              : "json_extract(payload,'$.spaceId')") +
            ',owner)=? RETURNING id',
          [actor, spaceId],
        );
        return { ok: true };
      });
    } finally {
      await this.deletion.end(operation);
    }
  }
  async pairing(actor: string, body: unknown, accept = false) {
    const { token } = z.object({ token: z.string().regex(/^[a-f0-9]{64}$/) }).parse(body),
      key = authHash(token);
    type Pair = {
      recordKind?: 'timeline-pair' | 'space-pair';
      spaceId?: string;
      owner: string;
      expiresAt: number;
      revision: number;
      acceptedBy?: string;
      grantId?: string;
    };
    const getPair = async () => {
      for (const recordKind of ['timeline-pair', 'space-pair'] as const) {
        const value = await this.db.get<Pair>(recordKind, key);
        if (value) return { ...value, recordKind };
      }
    };
    const initial = await getPair();
    if (!initial || initial.expiresAt <= (await this.db.now()))
      throw new NotFoundException('Mã kết đôi đã hết hạn hoặc đã được thu hồi.');
    await this.verified(initial.owner);
    if (!accept) {
      if (initial.acceptedBy) throw new NotFoundException('Mã kết đôi đã được sử dụng.');
      return {
        displayName: (await profileView(this.db, initial.owner, 'Người thương')).displayName,
        spaceTitle:
          (
            await this.db.owned<{ title: string }>(
              'timeline-space',
              initial.spaceId || initial.owner,
              initial.owner,
            )
          )?.title || 'Không gian chung',
        expiresAt: new Date(initial.expiresAt).toISOString(),
        own: actor === initial.owner,
      };
    }
    const member = await this.verified(actor);
    if (actor === initial.owner)
      throw new BadRequestException('Hãy gửi mã này cho người thương của bạn.');
    const operations: string[] = [];
    try {
      for (const id of [actor, initial.owner].sort())
        operations.push(await this.deletion.begin(id));
      return await this.db.transaction(async () => {
        await this.lock(initial.owner, actor);
        const pair = await getPair();
        if (
          !pair ||
          pair.expiresAt <= (await this.db.now()) ||
          (pair.acceptedBy && pair.acceptedBy !== actor)
        )
          throw new NotFoundException('Mã kết đôi đã hết hạn hoặc đã được sử dụng.');
        if (pair.acceptedBy === actor) {
          const grant = await this.getGrant(pair.grantId!);
          if (!grant || grant.memberId !== actor || grant.state !== 'active')
            throw new NotFoundException('Lời mời này không còn hiệu lực.');
          return { spaceId: grantSpace(grant) };
        }
        const grant = await this.invite(pair.owner, {
          email: member.email,
          spaceId: pair.spaceId || pair.owner,
        });
        if (grant.state !== 'active')
          await this.change(actor, grant.id, {
            expectedRevision: grant.revision,
            action: 'accept',
          });
        if (
          !(await this.db.compareAndSwap(pair.recordKind, key, pair.owner, pair.revision, {
            ...pair,
            revision: pair.revision + 1,
            acceptedBy: actor,
            grantId: grant.id,
          }))
        )
          throw new ConflictException('Mã kết đôi vừa thay đổi.');
        return { spaceId: pair.spaceId || pair.owner };
      });
    } finally {
      for (const op of operations.reverse()) await this.deletion.end(op);
    }
  }
  private async account(owner: string) {
    const account = (await this.db.list<Account>('account', owner))[0];
    return account && !account.deletingAt && !(await this.deletion.blocked(owner))
      ? account
      : undefined;
  }
  private async verified(owner: string) {
    const account = await this.account(owner);
    if (!account?.emailVerifiedAt)
      throw new ForbiddenException('Đăng nhập và xác minh email trước khi chia sẻ dòng thời gian.');
    return account;
  }
  async grantsFor(owner: string) {
    const rows = await this.db.query(
      "SELECT kind,payload FROM records WHERE kind IN ('timeline-grant','space-grant') AND owner=?",
      [owner],
    );
    return rows.map(
      (r) => ({ ...JSON.parse(String(r.payload)), recordKind: r.kind }) as TimelineGrant,
    );
  }
  async ownerAccess(actor: string, owner: string) {
    if ((await this.deletion.blocked(owner)) || (await this.deletion.blocked(actor)))
      throw new NotFoundException();
    if (actor === owner) return;
    if (!(await this.account(actor)) || !(await this.account(owner))) throw new NotFoundException();
    if (!(await this.grantsFor(owner)).some((g) => g.memberId === actor && g.state === 'active'))
      throw new NotFoundException();
  }
  async access(actor: string, owner: string, spaceId = owner): Promise<TimelineGrant | undefined> {
    await this.ownerAccess(actor, owner);
    if (actor === owner) return;
    const grant = (await this.grantsFor(owner)).find(
      (g) => g.memberId === actor && g.state === 'active' && grantSpace(g) === spaceId,
    );
    if (!grant) throw new NotFoundException('Không tìm thấy không gian.');
    return grant;
  }
  async spaceOwner(id: string) {
    return spaceOwner(this.db, id);
  }
  async spaceGrants(actor: string, id: string) {
    const owner = await this.spaceOwner(id);
    await this.access(actor, owner, id);
    return (await this.grantsFor(owner)).filter((g) => grantSpace(g) === id);
  }
  async createSpace(actor: string, raw: unknown) {
    const input = spaceCreateSchema.parse(raw);
    await this.verified(actor);
    const op = await this.deletion.begin(actor);
    try {
      return await this.db.transaction(async () => {
        await this.lock(actor);
        await this.verified(actor);
        if ((await this.db.list('timeline-space', actor)).length >= 10)
          throw new BadRequestException('Tối đa 10 không gian do bạn quản lý.');
        await freezeLegacyPrivate(this.db, actor);
        const id = randomUUID();
        await this.db.insert('timeline-space', id, actor, {
          id,
          ownerId: actor,
          title: input.title,
          revision: 0,
          createdAt: new Date().toISOString(),
          schemaVersion: 3,
        });
        return this.space(actor, id);
      });
    } finally {
      await this.deletion.end(op);
    }
  }
  async renameSpace(actor: string, id: string, raw: unknown) {
    const input = spaceRenameSchema.parse(raw);
    const owner = await this.spaceOwner(id);
    if (owner !== actor) throw new ForbiddenException('Chỉ người quản lý được đổi tên không gian.');
    const op = await this.deletion.begin(actor);
    try {
      return await this.db.transaction(async () => {
        await this.lock(actor);
        const current = await this.db.owned<Record<string, unknown>>('timeline-space', id, actor);
        if (!current) throw new NotFoundException();
        if (
          !(await this.db.compareAndSwap('timeline-space', id, actor, input.expectedRevision, {
            ...current,
            title: input.title,
            revision: input.expectedRevision + 1,
            ownerId: actor,
          }))
        )
          throw new ConflictException('Tên không gian vừa thay đổi.');
        return this.space(actor, id);
      });
    } finally {
      await this.deletion.end(op);
    }
  }
  async state(actor: string): Promise<TimelineSharingState> {
    if (await this.deletion.blocked(actor)) throw new NotFoundException();
    // Read membership/profile/account data in batches, never a cache of access rights.
    const decode = <T>(value: unknown): T =>
      (typeof value === 'string' ? JSON.parse(value) : value) as T;
    const primary = await this.db.query(
      "SELECT kind,id,owner,payload FROM records WHERE (kind IN ('timeline-grant','space-grant') AND (owner=? OR id IN (SELECT id FROM records WHERE kind IN ('timeline-member-index','space-member-index') AND owner=?))) OR (kind='timeline-space' AND owner=?) ORDER BY kind,id",
      [actor, actor, actor],
    );
    const grants = primary
      .filter((r) => r.kind === 'timeline-grant' || r.kind === 'space-grant')
      .map((r) => ({
        ...decode<TimelineGrant>(r.payload),
        recordKind: r.kind as TimelineGrant['recordKind'],
      }))
      .filter((g) => g.timelineOwner === actor || g.memberId === actor);
    const candidates = [
      ...new Set([
        actor,
        ...grants
          .filter((g) => g.memberId === actor && g.state === 'active')
          .map((g) => g.timelineOwner),
      ]),
    ].sort();
    const incoming = candidates.filter((id) => id !== actor);
    const extra = incoming.length
      ? await this.db.query(
          "SELECT kind,payload FROM records WHERE kind IN ('timeline-grant','space-grant') AND owner IN (" +
            incoming.map(() => '?').join(',') +
            ') ORDER BY id',
          incoming,
        )
      : [];
    const allGrants = [
      ...new Map(
        [
          ...grants,
          ...extra.map((r) => ({
            ...decode<TimelineGrant>(r.payload),
            recordKind: r.kind as TimelineGrant['recordKind'],
          })),
        ].map((g) => [g.id, g]),
      ).values(),
    ];
    const people = [
      ...new Set([actor, ...allGrants.flatMap((g) => [g.timelineOwner, g.memberId])]),
    ].sort();
    const rows = await this.db.query(
      'SELECT r.kind,r.id,r.owner,r.payload,d.owner AS deleted_owner FROM records r LEFT JOIN account_deletions d ON d.owner=r.owner WHERE r.owner IN (' +
        people.map(() => '?').join(',') +
        ") AND r.kind IN ('account','profile','timeline-space') ORDER BY r.kind,r.id",
      people,
    );
    const accounts = new Map(
      rows
        .filter((r) => r.kind === 'account' && !r.deleted_owner)
        .map((r) => [String(r.owner), decode<Account>(r.payload)]),
    );
    const live = (id: string) => {
      const account = accounts.get(id);
      return !!account && !account.deletingAt;
    };
    const profiles = new Map(
      rows
        .filter((r) => r.kind === 'profile' && r.id === r.owner)
        .map((r) => [
          String(r.owner),
          decode<import('./profile-view.js').StoredProfile>(r.payload),
        ]),
    );
    const profile = (id: string, fallback: string) => {
      const p = profiles.get(id);
      return {
        displayName: p?.displayName || fallback,
        profileRevision: p?.revision ?? -1,
        ...(p?.avatar ? { avatarUrl: '/api/profiles/' + id + '/avatar?v=' + p.avatar.id } : {}),
      };
    };
    const metadata = new Map(
      rows
        .filter((r) => r.kind === 'timeline-space')
        .map((r) => [
          String(r.id),
          { ...decode<{ title: string; revision?: number }>(r.payload), ownerId: String(r.owner) },
        ]),
    );
    const visible = grants
      .filter((g) => live(g.timelineOwner) && live(g.memberId))
      .map((grant) => {
        const owner = profile(grant.timelineOwner, grant.ownerLabel),
          member = profile(grant.memberId, grant.memberLabel);
        return {
          ...grant,
          spaceId: grantSpace(grant),
          spaceTitle: metadata.get(grantSpace(grant))?.title || 'Không gian chung',
          ownerLabel: owner.displayName,
          memberLabel: member.displayName,
          ...(grant.state === 'active'
            ? { ownerAvatarUrl: owner.avatarUrl, memberAvatarUrl: member.avatarUrl }
            : {}),
        };
      });
    const ids = [
      ...new Set([
        ...visible.filter((g) => g.memberId === actor && g.state === 'active').map(grantSpace),
        ...primary
          .filter((r) => r.kind === 'timeline-space' && r.owner === actor)
          .map((r) => String(r.id)),
        ...visible.filter((g) => g.timelineOwner === actor).map(grantSpace),
      ]),
    ];
    const spaces: TimelineSpace[] = ids.sort().map((id) => {
      const meta = metadata.get(id),
        owner = meta?.ownerId || visible.find((g) => grantSpace(g) === id)?.timelineOwner || id;
      return {
        id,
        title: meta?.title || 'Không gian chung',
        ownerId: owner,
        revision: meta?.revision ?? 0,
        shared: true,
        members: [
          ...new Set([
            owner,
            ...allGrants
              .filter((g) => grantSpace(g) === id && g.state === 'active' && live(g.memberId))
              .map((g) => g.memberId),
          ]),
        ]
          .sort()
          .map((id) => ({ id, ...profile(id, 'Thành viên') })),
      };
    });
    spaces.unshift({
      id: privateSpaceId(actor),
      title: 'Không gian riêng',
      shared: false,
      members: [{ id: actor, ...profile(actor, 'Bạn') }],
    });
    if (await this.deletion.blocked(actor)) throw new NotFoundException();
    return { ownId: actor, grants: visible, spaces };
  }

  async space(actor: string, id: string): Promise<TimelineSpace> {
    if (id === privateSpaceId(actor)) {
      await this.access(actor, actor);
      return {
        id,
        title: 'Không gian riêng',
        shared: false,
        members: [{ id: actor, ...(await profileView(this.db, actor, 'Bạn')) }],
      };
    }
    const owner = await this.spaceOwner(id);
    await this.access(actor, owner, id);
    const active = (await this.grantsFor(owner)).filter(
      (g) => grantSpace(g) === id && g.state === 'active',
    );
    const ids = [owner];
    for (const grant of active) if (await this.account(grant.memberId)) ids.push(grant.memberId);
    const members = await Promise.all(
      [...new Set(ids)].sort().map(async (member) => ({
        id: member,
        ...(await profileView(this.db, member, 'Thành viên')),
      })),
    );
    const metadata = await this.db.owned<{ title: string; revision?: number }>(
      'timeline-space',
      id,
      owner,
    );
    return {
      id,
      ownerId: owner,
      revision: metadata?.revision ?? 0,
      title: metadata?.title || 'Không gian chung',
      shared: true,
      members,
    };
  }
  async profileAccess(actor: string, owner: string) {
    if ((await this.deletion.blocked(actor)) || (await this.deletion.blocked(owner)))
      throw new NotFoundException();
    if (actor === owner) return;
    if (!(await this.account(actor)) || !(await this.account(owner))) throw new NotFoundException();
    const [a, b] = await Promise.all([this.state(actor), this.state(owner)]);
    if (
      !(a.spaces || []).some(
        (x) => x.shared && (b.spaces || []).some((y) => y.shared && y.id === x.id),
      )
    )
      throw new NotFoundException();
  }
  async invite(actor: string, body: unknown) {
    const { email, spaceId = actor } = z
      .object({
        spaceId: z.uuid().optional(),
        email: z
          .email()
          .max(254)
          .transform((s) => s.trim().toLowerCase()),
      })
      .parse(body);
    if ((await this.spaceOwner(spaceId)) !== actor)
      throw new ForbiddenException('Chỉ người quản lý được gửi lời mời.');
    const inviter = await this.verified(actor),
      recipient = await this.db.get<Account>('account', authHash(email));
    if (
      !recipient?.emailVerifiedAt ||
      recipient.deletingAt ||
      (await this.deletion.blocked(recipient.id))
    )
      throw new BadRequestException(
        'Chưa thể mời email này. Người nhận cần có tài khoản Little Days đã xác minh email.',
      );
    if (recipient.id === actor) throw new BadRequestException('Bạn đã là chủ dòng thời gian này.');
    const operations: string[] = [];
    try {
      for (const owner of [actor, recipient.id].sort())
        operations.push(await this.deletion.begin(owner));
      return await this.db.transaction(async () => {
        await this.lock(actor, recipient.id);
        await this.verified(actor);
        await this.verified(recipient.id);
        const grants = (await this.grantsFor(actor)).filter((g) => grantSpace(g) === spaceId),
          previous = grants.find((g) => g.memberId === recipient.id);
        if (previous) return previous;
        if (grants.length >= 10)
          throw new BadRequestException('Tối đa 10 lời mời và thành viên cho mỗi dòng thời gian.');
        if (
          (await this.db.list('timeline-member-index', recipient.id)).length +
            (await this.db.list('space-member-index', recipient.id)).length >=
          100
        )
          throw new BadRequestException(
            'Người nhận đã có quá nhiều dòng thời gian và lời mời. Hãy thử lại sau.',
          );
        const recordKind = spaceId === actor ? 'timeline-grant' : 'space-grant';
        const grant: TimelineGrant = {
          spaceId,
          recordKind,
          id: randomUUID(),
          timelineOwner: actor,
          memberId: recipient.id,
          ownerLabel: inviter.email,
          memberLabel: recipient.email,
          state: 'pending',
          showOnCalendar: true,
          revision: 0,
          createdAt: new Date().toISOString(),
        };
        await freezeLegacyPrivate(this.db, actor);
        await this.db.insert(recordKind, grant.id, actor, grant);
        await this.db.insert('timeline-space', spaceId, actor, {
          id: spaceId,
          ownerId: actor,
          revision: 0,
          title: 'Không gian chung',
        });
        await this.db.insert(
          recordKind === 'space-grant' ? 'space-member-index' : 'timeline-member-index',
          grant.id,
          recipient.id,
          { id: grant.id },
        );
        return grant;
      });
    } finally {
      for (const operation of operations.reverse()) await this.deletion.end(operation);
    }
  }
  async getGrant(id: string) {
    const old = await this.db.get<TimelineGrant>('timeline-grant', id);
    if (old) return { ...old, recordKind: 'timeline-grant' as const };
    const next = await this.db.get<TimelineGrant>('space-grant', id);
    return next ? { ...next, recordKind: 'space-grant' as const } : undefined;
  }
  async change(actor: string, id: string, body: unknown, remove = false) {
    const input = z
      .object({
        expectedRevision: z.number().int().nonnegative(),
        action: z.enum(['accept', 'calendar']).optional(),
        showOnCalendar: z.boolean().optional(),
      })
      .parse(body);
    const original = await this.getGrant(id);
    if (!original || (original.timelineOwner !== actor && original.memberId !== actor))
      throw new NotFoundException();
    const operations: string[] = [];
    try {
      for (const owner of [original.timelineOwner, original.memberId].sort())
        operations.push(await this.deletion.begin(owner));
      return await this.db.transaction(async () => {
        await this.lock(original.timelineOwner, original.memberId);
        const current = await this.getGrant(id);
        if (!current) throw new NotFoundException();
        if (current.revision !== input.expectedRevision)
          throw new ConflictException('Lời mời vừa thay đổi. Hãy tải lại.');
        if (remove) {
          await this.db.remove(
            current.recordKind === 'space-grant' ? 'space-member-index' : 'timeline-member-index',
            id,
          );
          await this.db.remove(current.recordKind || 'timeline-grant', id);
          return { ok: true };
        }
        if (current.memberId !== actor)
          throw new ForbiddenException(
            'Chỉ người nhận được chấp nhận lời mời hoặc đổi lịch cá nhân.',
          );
        await this.verified(actor);
        await this.verified(current.timelineOwner);
        if (
          !input.action ||
          (input.action === 'calendar' &&
            (current.state !== 'active' || input.showOnCalendar === undefined))
        )
          throw new BadRequestException('Thao tác không hợp lệ.');
        const next: TimelineGrant = {
          ...current,
          ...(input.action === 'accept' && current.state === 'pending'
            ? { acceptedAt: new Date().toISOString() }
            : {}),
          state: 'active',
          showOnCalendar:
            input.action === 'calendar' ? input.showOnCalendar! : current.showOnCalendar,
          revision: current.revision + 1,
        };
        if (
          !(await this.db.compareAndSwap(
            current.recordKind || 'timeline-grant',
            id,
            current.timelineOwner,
            input.expectedRevision,
            next,
          ))
        )
          throw new ConflictException('Lời mời vừa thay đổi. Hãy tải lại.');
        return next;
      });
    } finally {
      for (const operation of operations.reverse()) await this.deletion.end(operation);
    }
  }
}
