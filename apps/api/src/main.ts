import { migrateIndependentSpaces } from './independent-spaces.js';
import { longInvitation } from '../../../packages/domain/long-invitation.js';
import { personalArchive } from './personal-archive.js';
import { ArchiveImporter } from './archive-import.js';
import { importMemoryStorage } from './import-storage.js';
import 'reflect-metadata';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpException,
  HttpStatus,
  HttpCode,
  Inject,
  Module,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  UnauthorizedException,
  UploadedFile,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import type { Request, Response, NextFunction } from 'express';
import cookieParser from 'cookie-parser';
import express from 'express';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import { z, ZodError } from 'zod';
import {
  type Album,
  albumContentSchema,
  type AudioAsset,
  type VideoConfig,
  type LayoutTemplate,
  layoutTemplateSchema,
  type ExportJob,
  type JobView,
  createAlbumContent,
  defaultPresentation,
  saveAlbumSchema,
  videoConfigSchema,
  todayIn,
  createPage,
} from '../../../packages/domain/index.js';
import { Repository } from './database.js';
import { AccountDeletion, UPLOAD_TIMEOUT_MS } from './account-deletion.js';
import {
  AccountSecurity,
  AuthError,
  passwordHash,
  passwordMatches,
  type Account,
  type Session,
} from './auth.js';
import { createMailer } from './mail.js';
import { AlbumHistory, VERSION_LIMIT } from './history.js';
import { normalizeAudio, MAX_AUDIO_BYTES, InvalidAudioError, byteRange } from './audio.js';
import { RenderQueue } from './render.js';
import { JobRepository } from './jobs.js';
import { ResourcePolicy } from './resource-policy.js';
import { MaintenanceService } from './maintenance.js';
import { Observability, logEvent, errorDiagnostics } from './observability.js';
import { OpsMonitor } from './ops-monitor.js';
import { BackupLock, backupSafeStore } from './backup-lock.js';
import { JournalService } from './journal.js';
import { SharedActivity } from './shared-activity.js';
import { JournalAlbumService } from './journal-album.js';
import { WeeklyRecaps } from './weekly-recap.js';
import { normalizePhoto } from './images.js';
import { UploadReceipts, type UploadCommit } from './upload-receipts.js';
import { LibraryService } from './library.js';
import { ImagePreviews } from './image-previews.js';
import { MediaBytes } from './media-bytes.js';
import { clipKeys } from '../../../packages/domain/journal-clips.js';
import { ReminderService } from './reminders.js';
import { holidaysForYear } from './holidays.js';
import { timingSafeEqual } from 'node:crypto';
import { ActivityMail } from './activity-mail.js';
import { ProfileService } from './profiles.js';
import { JournalSocial } from './journal-social.js';
import { CoupleRituals } from './couple-rituals.js';
import { profileView } from './profile-view.js';
import { builtInTemplates, templatePage } from '../../../packages/domain/templates.js';
import { videoDurationFrames } from '../../../packages/domain/video.js';
import { createMediaStore, ObjectNotFoundError } from './storage.js';

const dataDir = path.resolve(process.env.DATA_DIR || 'data');
const repository = new Repository();
const jobs = new JobRepository(repository);
const history = new AlbumHistory(repository);
const store = backupSafeStore(repository, createMediaStore(dataDir));
const backupLock = new BackupLock(repository);
const resources = new ResourcePolicy(repository, store, dataDir);
const observability = new Observability();
const maintenance = new MaintenanceService(repository, resources, dataDir, () =>
  backupLock.paused(),
);
const mailer = createMailer(dataDir);
const opsMonitor = new OpsMonitor(repository, mailer);
const deletion = new AccountDeletion(repository, jobs, store, dataDir, () => backupLock.paused());
const journal = new JournalService(repository, store, resources, deletion);
const reminders = new ReminderService(
  repository,
  journal,
  deletion,
  mailer,
  process.env.APP_ORIGIN || 'http://127.0.0.1:5173',
);
const reminderCronToken = process.env.REMINDER_CRON_TOKEN?.trim();
if (reminderCronToken && !/^[A-Za-z0-9_-]{32,256}$/.test(reminderCronToken))
  throw new Error('REMINDER_CRON_TOKEN cần 32–256 ký tự chữ/số/_/-.');
const uploadReceipts = new UploadReceipts(repository, deletion);
const library = new LibraryService(repository, journal);
const imagePreviews = new ImagePreviews(store);
const clipBytes = new MediaBytes(store, 12 * 1048576, 30000, 6 * 1048576);
const profiles = new ProfileService(repository, store, resources, deletion, journal.sharing);
const journalSocial = new JournalSocial(repository, journal);
const coupleRituals = new CoupleRituals(repository, journal, deletion, resources, store);
const sharedActivity = new SharedActivity(repository, journal, deletion);
const journalAlbums = new JournalAlbumService(repository, store, resources, deletion, journal);
const weeklyRecaps = new WeeklyRecaps(repository, journal, journalAlbums);
const archiveImporter = new ArchiveImporter(repository, deletion, resources, store, journal);
const security = new AccountSecurity(
  repository,
  mailer,
  process.env.APP_ORIGIN || 'http://127.0.0.1:5173',
  deletion,
);
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const activityMail = new ActivityMail(repository, deletion, mailer, security.origin);
// Call only after current ownership/membership and asset existence have been checked.
function privateImageFresh(req: UserRequest, res: Response, identity: string) {
  const etag = `"${hash(identity)}"`;
  res.setHeader('Cache-Control', 'private, no-cache');
  res.setHeader('ETag', etag);
  res.vary('Cookie');
  if (
    (req.headers['if-none-match'] || '')
      .split(',')
      .some((value) => value.trim().replace(/^W\//, '') === etag)
  ) {
    res.status(304).end();
    return true;
  }
  return false;
}
type UserRequest = Request & {
  userId: string;
  archiveRelease?: () => void;
  archiveRunning?: boolean;
  archiveReceived?: () => void;
};
const credentialSchema = z.object({
  email: z
    .string()
    .trim()
    .email()
    .max(200)
    .transform((v) => v.toLowerCase()),
  password: z.string().min(10).max(200),
});
const cookieOptions = {
  httpOnly: true,
  sameSite: 'strict' as const,
  secure: process.env.COOKIE_SECURE === 'true',
  maxAge: 30 * 86400000,
  path: '/',
};
async function issueSession(res: Response, userId: string, credentialVersion = 0) {
  const token = randomBytes(32).toString('hex');
  await repository.put('session', hash(token), userId, {
    userId,
    credentialVersion,
    expires: Date.now() + cookieOptions.maxAge,
  });
  res.cookie('scrapbook_session', token, cookieOptions);
}
function publicJob(job: ExportJob): JobView {
  const { snapshot: _, assetData: __, outputKey: ___, audioAsset: ____, ...view } = job;
  return view;
}
async function streamObject(res: Response, key: string, type: string, filename?: string) {
  const object = await store.get(key);
  res.type(type);
  if (object.size !== undefined) res.setHeader('Content-Length', String(object.size));
  if (filename) res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  await pipeline(object.stream, res);
}
async function serveClip(
  req: UserRequest,
  res: Response,
  keys: readonly [string, string],
  poster: boolean,
) {
  const key = keys[poster ? 1 : 0];
  if (privateImageFresh(req, res, 'journal-clip-v1:' + key)) return;
  if (poster) return streamObject(res, key, 'image/webp');
  const bytes = await clipBytes.get(key);
  res.type('video/mp4').set('Accept-Ranges', 'bytes');
  let range: ReturnType<typeof byteRange>;
  try {
    range = byteRange(
      req.headers['if-range'] && req.headers['if-range'] !== res.getHeader('ETag')
        ? undefined
        : req.headers.range,
      bytes.length,
    );
  } catch {
    res
      .status(416)
      .set('Content-Range', 'bytes */' + bytes.length)
      .end();
    return;
  }
  if (range)
    res
      .status(206)
      .set('Content-Range', `bytes ${range.start}-${range.end}/${bytes.length}`)
      .send(bytes.subarray(range.start, range.end + 1));
  else res.send(bytes);
}
async function ownedAlbum(req: UserRequest, id: string): Promise<Album> {
  const album = await repository.owned<Album>('album', id, req.userId);
  if (!album) throw new NotFoundException('Không tìm thấy album.');
  return album;
}
async function ownedAudio(req: UserRequest, albumId: string, audioId: string) {
  await ownedAlbum(req, albumId);
  const audio = await repository.get<AudioAsset>('audio', audioId);
  if (
    !audio ||
    audio.albumId !== albumId ||
    (await repository.owner('audio', audioId)) !== req.userId
  )
    throw new NotFoundException('Không tìm thấy nhạc.');
  return audio;
}
async function validateReferences(album: Album) {
  const ids = new Set(album.assets.map((a) => a.id));
  for (const page of album.pages)
    for (const e of page.elements)
      if (e.type === 'image' && e.assetId && !/^demo-[123]$/.test(e.assetId) && !ids.has(e.assetId))
        throw new BadRequestException('Ảnh không thuộc album.');
  for (const memory of album.memories)
    if (memory.assetId && !ids.has(memory.assetId) && !/^demo-[123]$/.test(memory.assetId))
      throw new BadRequestException('Ảnh kỉ niệm không thuộc album.');
  if (album.presentation?.musicId === 'custom') {
    const audioId = album.presentation.audioId!;
    const audio = await repository.get<AudioAsset>('audio', audioId);
    if (
      !audio ||
      audio.albumId !== album.id ||
      (await repository.owner('audio', audioId)) !== (await repository.owner('album', album.id))
    )
      throw new BadRequestException('Nhạc không thuộc album hoặc đã bị xóa.');
    if (
      (album.presentation.audioStart ?? 0) >= audio.duration ||
      (album.presentation.audioEnd ?? audio.duration) > audio.duration + 0.05
    )
      throw new BadRequestException('Đoạn nhạc nằm ngoài thời lượng bản tải lên.');
  }
}
async function albumWrite<T>(owner: string, action: () => Promise<T>) {
  return repository.transaction(async () => {
    if (repository.driver === 'postgresql')
      await repository.query('SELECT pg_advisory_xact_lock(hashtext(?))', [
        'owner-operation:' + owner,
      ]);
    return action();
  });
}

@Controller('api')
class AppController {
  @Patch('together/:spaceId/question-preferences') async questionPreferences(
    @Req() req: UserRequest,
    @Param('spaceId') spaceId: string,
    @Body() body: unknown,
  ) {
    return coupleRituals.setQuestionPreferences(req.userId, spaceId, body);
  }
  @Get('account/archive') async personalArchive(@Req() req: UserRequest) {
    await security.rateLimit('archive:' + req.userId, 12, 60000);
    const operation = await deletion.begin(req.userId);
    try {
      return await personalArchive(repository, req.userId);
    } finally {
      await deletion.end(operation);
    }
  }
  @Post('account/archive/import')
  @UseInterceptors(
    FilesInterceptor('files', 110, {
      storage: importMemoryStorage(),
      limits: { fileSize: 20 * 1048576, files: 110, fields: 2, fieldSize: 8 * 1048576, parts: 112 },
      preservePath: true,
    }),
  )
  async importArchive(
    @Req() req: UserRequest,
    @Body('record') record: string,
    @Body('actor') actor: string,
    @UploadedFiles() files: Express.Multer.File[],
  ) {
    req.archiveRunning = true;
    req.archiveReceived?.();
    try {
      if (actor !== req.userId)
        throw new ConflictException('Tài khoản đã thay đổi. Mở lại mục tài khoản trước khi nhập.');
      let parsed: unknown;
      try {
        parsed = JSON.parse(record);
      } catch {
        throw new BadRequestException('Nội dung nhập không hợp lệ.');
      }
      return await archiveImporter.restore(req.userId, parsed, files || []);
    } finally {
      req.archiveRelease?.();
    }
  }
  @Get('together/:spaceId/rhythm') async togetherRhythm(
    @Req() req: UserRequest,
    @Param('spaceId') spaceId: string,
  ) {
    return coupleRituals.rhythm(req.userId, spaceId);
  }
  @Get('together/:spaceId') async together(
    @Req() req: UserRequest,
    @Param('spaceId') spaceId: string,
    @Query() query: unknown,
  ) {
    return coupleRituals.state(req.userId, spaceId, query);
  }
  @Post('together/:spaceId/answers') async coupleAnswer(
    @Req() req: UserRequest,
    @Param('spaceId') spaceId: string,
    @Body() body: unknown,
  ) {
    await security.rateLimit('couple-write:' + req.userId, 30, 60000);
    return coupleRituals.answer(req.userId, spaceId, body);
  }
  @Post('together/:spaceId/answers-v2') async catalogAnswer(
    @Req() req: UserRequest,
    @Param('spaceId') spaceId: string,
    @Body() body: unknown,
  ) {
    await security.rateLimit('couple-write:' + req.userId, 30, 60000);
    return coupleRituals.answer(req.userId, spaceId, body, true);
  }
  @Post('together/:spaceId/questions/:id/withdraw') async withdrawAnswer(
    @Req() req: UserRequest,
    @Param('spaceId') spaceId: string,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    await security.rateLimit('couple-write:' + req.userId, 30, 60000);
    return coupleRituals.withdraw(req.userId, spaceId, id, body);
  }
  @Post('together/:spaceId/questions/:id/memory') async questionMemory(
    @Req() req: UserRequest,
    @Param('spaceId') spaceId: string,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    await security.rateLimit('couple-write:' + req.userId, 30, 60000);
    return coupleRituals.saveMemory(req.userId, spaceId, id, body);
  }
  @Post('together/:spaceId/notes') async loveNote(
    @Req() req: UserRequest,
    @Param('spaceId') spaceId: string,
    @Body() body: unknown,
  ) {
    await security.rateLimit('couple-write:' + req.userId, 30, 60000);
    return coupleRituals.addNote(req.userId, spaceId, body);
  }
  @Post('together/:spaceId/draw') async drawLoveNote(
    @Req() req: UserRequest,
    @Param('spaceId') spaceId: string,
  ) {
    await security.rateLimit('couple-draw:' + req.userId, 30, 60000);
    return coupleRituals.draw(req.userId, spaceId);
  }
  @Patch('together/:spaceId/notes/:id') async voteLoveNote(
    @Req() req: UserRequest,
    @Param('spaceId') spaceId: string,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    await security.rateLimit('couple-write:' + req.userId, 30, 60000);
    return coupleRituals.vote(req.userId, spaceId, id, body);
  }
  @Delete('together/:spaceId/notes/:id') async deleteLoveNote(
    @Req() req: UserRequest,
    @Param('spaceId') spaceId: string,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    await security.rateLimit('couple-write:' + req.userId, 30, 60000);
    return coupleRituals.removeNote(req.userId, spaceId, id, body);
  }
  @Post(['together/:spaceId/assets', 'together/:spaceId/notes/upload'])
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 20 * 1024 * 1024, files: 1 },
    }),
  )
  async uploadLoveNotePhoto(
    @Req() req: UserRequest,
    @Param('spaceId') spaceId: string,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    if (!file) throw new BadRequestException('Chọn một ảnh JPEG, PNG hoặc WebP.');
    await security.rateLimit('couple-upload:' + req.userId, 15, 60000);
    return coupleRituals.uploadPhoto(req.userId, spaceId, file, req.headers['x-upload-id']);
  }
  @Get('together/:spaceId/uploads/:uploadId') async lovePhotoStatus(
    @Req() req: UserRequest,
    @Param('spaceId') spaceId: string,
    @Param('uploadId') uploadId: string,
    @Query('sha256') hash: string,
  ) {
    return coupleRituals.uploadPhotoStatus(req.userId, spaceId, uploadId, hash);
  }
  @Get('together/:spaceId/assets/:id')
  async loveNoteAsset(
    @Req() req: UserRequest,
    @Param('spaceId') spaceId: string,
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    const key = await coupleRituals.notePhotoKey(req.userId, spaceId, id);
    res.setHeader('Cache-Control', 'private, no-cache');
    await streamObject(res, key, 'webp');
  }
  @Get('journal-state') async journalState(
    @Req() req: UserRequest,
    @Query('sharing') sharing?: string,
  ) {
    z.enum(['1']).optional().parse(sharing);
    return journal.state(req.userId, sharing === '1');
  }
  @Get('holidays') async holidays(@Query('year') year: unknown) {
    return { items: holidaysForYear(year) };
  }
  @Get('reminder-settings') async reminderSettings(@Req() req: UserRequest) {
    return { ...(await reminders.settings(req.userId)), schedulerConfigured: !!reminderCronToken };
  }
  @Patch('reminder-settings') async reminderPreferences(
    @Req() req: UserRequest,
    @Body() body: unknown,
  ) {
    return reminders.savePreferences(req.userId, body);
  }
  @Get('reminders') async reminderRules(@Req() req: UserRequest) {
    return reminders.rules(req.userId);
  }
  @Post('reminders') async reminderSave(@Req() req: UserRequest, @Body() body: unknown) {
    await security.rateLimit('reminders:' + req.userId, 30, 60000);
    return reminders.saveRule(req.userId, body);
  }
  @Delete('reminders/:id') async reminderRemove(
    @Req() req: UserRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return reminders.removeRule(req.userId, id, body);
  }
  @Get('notifications') async notifications(@Req() req: UserRequest) {
    const [scheduled, activity] = await Promise.all([
      reminders.notifications(req.userId),
      sharedActivity.inbox(req.userId),
    ]);
    const items = [...scheduled.items, ...activity]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
      .slice(0, 200);
    return { items, unread: items.filter((n) => !n.readAt).length };
  }
  @Post('notifications/:id/read') async notificationRead(
    @Req() req: UserRequest,
    @Param('id') id: string,
  ) {
    if (id.startsWith('act-')) return sharedActivity.markRead(req.userId, id);
    const result = await reminders.markRead(req.userId, id);
    if (id === 'all') await sharedActivity.markRead(req.userId, id);
    return result;
  }
  @Post('reminder-cron') @HttpCode(200) async reminderTick(@Req() req: Request) {
    if (!reminderCronToken) throw new HttpException('Lịch nhắc chưa được cấu hình.', 503);
    const incoming = req.headers.authorization?.replace(/^Bearer /, '') || '';
    if (
      !/^[A-Za-z0-9_-]{32,256}$/.test(incoming) ||
      incoming.length !== reminderCronToken.length ||
      !timingSafeEqual(Buffer.from(incoming), Buffer.from(reminderCronToken))
    )
      throw new UnauthorizedException();
    return reminders.runScheduled();
  }
  @Patch('profile') async saveProfile(@Req() req: UserRequest, @Body() body: unknown) {
    return profiles.save(req.userId, body);
  }
  @Post('profile/avatar')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 20 * 1048576, files: 1 },
    }),
  )
  async uploadAvatar(
    @Req() req: UserRequest,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() body: unknown,
  ) {
    await security.rateLimit('profile-upload:' + req.userId, 10, 60000);
    return profiles.upload(req.userId, file, body);
  }
  @Get('profiles/:id/avatar') async avatar(
    @Req() req: UserRequest,
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    await streamObject(res, await profiles.avatar(req.userId, id), 'webp');
  }
  @Post('spaces') async createIndependentSpace(@Req() req: UserRequest, @Body() body: unknown) {
    await security.rateLimit('spaces-create:' + req.userId, 10, 60000);
    return journal.sharing.createSpace(req.userId, body);
  }
  @Patch('spaces/:id') async renameIndependentSpace(
    @Req() req: UserRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return journal.sharing.renameSpace(req.userId, id, body);
  }
  @Get('timeline-sharing') async timelineSharing(@Req() req: UserRequest) {
    return journal.sharing.state(req.userId);
  }
  @Post('timeline-pair') async createPair(@Req() req: UserRequest, @Body() body: unknown) {
    await security.rateLimit('pair-create:' + req.userId, 6, 60000);
    return journal.sharing.createPair(req.userId, body);
  }
  @Delete('timeline-pair') async revokePair(@Req() req: UserRequest, @Body() body: unknown) {
    return journal.sharing.revokePair(req.userId, body);
  }
  @Post('timeline-pair/preview') async previewPair(@Req() req: UserRequest, @Body() body: unknown) {
    await security.rateLimit('pair-preview:' + req.userId, 20, 60000);
    return journal.sharing.pairing(req.userId, body);
  }
  @Post('timeline-pair/accept') async acceptPair(@Req() req: UserRequest, @Body() body: unknown) {
    await security.rateLimit('pair-accept:' + req.userId, 10, 60000);
    return journal.sharing.pairing(req.userId, body, true);
  }
  @Post('timeline-sharing') async inviteTimeline(@Req() req: UserRequest, @Body() body: unknown) {
    await security.rateLimit('timeline-invite:' + req.userId, 10, 60000);
    const grant = await journal.sharing.invite(req.userId, body);
    const emailDelivery = await activityMail.invitation(grant);
    return { ...grant, emailDelivery };
  }
  @Patch('timeline-sharing/:id') async changeTimeline(
    @Req() req: UserRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return journal.sharing.change(req.userId, id, body);
  }
  @Delete('timeline-sharing/:id') async leaveTimeline(
    @Req() req: UserRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return journal.sharing.change(req.userId, id, body, true);
  }
  @Get('timeline-heading') async timelineHeading(@Req() req: UserRequest) {
    return journal.heading(req.userId);
  }
  @Patch('timeline-heading') async saveTimelineHeading(
    @Req() req: UserRequest,
    @Body() body: unknown,
  ) {
    return journal.saveHeading(req.userId, body);
  }
  @Get('journal') async journalList(@Req() req: UserRequest) {
    return journal.list(req.userId);
  }
  @Get('library/feed') async libraryFeed(@Req() req: UserRequest, @Query() query: unknown) {
    return library.page(req.userId, query);
  }
  @Get('library/photos') async libraryPhotos(@Req() req: UserRequest, @Query() query: unknown) {
    return library.page(req.userId, query, true);
  }
  @Get('library/map') async libraryMap(@Req() req: UserRequest, @Query() query: unknown) {
    return library.page(req.userId, query, false, true);
  }
  @Get('journal-trash') async journalTrash(@Req() req: UserRequest) {
    return journal.trash(req.userId);
  }
  @Get('journal/:id') async journalEntry(@Req() req: UserRequest, @Param('id') id: string) {
    return journal.read(req.userId, id);
  }
  @Post('journal/:id/restore') async journalRestore(
    @Req() req: UserRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return journal.restore(req.userId, id, body);
  }
  @Delete('journal-trash/:id') async journalPurge(
    @Req() req: UserRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return journal.purge(req.userId, id, body);
  }
  @Get('journal/:id/history') async journalHistory(
    @Req() req: UserRequest,
    @Param('id') id: string,
  ) {
    return journal.history(req.userId, id);
  }
  @Post('journal/:id/history/:versionId/restore') async journalVersionRestore(
    @Req() req: UserRequest,
    @Param('id') id: string,
    @Param('versionId') versionId: string,
    @Body() body: unknown,
  ) {
    return journal.restore(req.userId, id, body, versionId);
  }
  @Get('journal-history/:id/assets/:assetId') async journalHistoryAsset(
    @Req() req: UserRequest,
    @Param('id') id: string,
    @Param('assetId') assetId: string,
    @Res() res: Response,
    @Query('thumbnail') thumbnail?: string,
    @Query('preview') preview?: string,
  ) {
    const key = await journal.archivedAsset(req.userId, id, assetId, true);
    if (
      privateImageFresh(
        req,
        res,
        key + ':' + (thumbnail === '1' ? 'thumb-v1' : preview === '1' ? 'display-v1' : 'original'),
      )
    )
      return;
    if (thumbnail === '1' || preview === '1') {
      res.type('webp').send(await imagePreviews.get(key, thumbnail === '1' ? 480 : 1280));
      return;
    }
    await streamObject(res, key, 'jpeg');
  }
  @Get('journal-trash/:id/assets/:assetId') async journalTrashAsset(
    @Req() req: UserRequest,
    @Param('id') id: string,
    @Param('assetId') assetId: string,
    @Res() res: Response,
    @Query('thumbnail') thumbnail?: string,
    @Query('preview') preview?: string,
  ) {
    const key = await journal.archivedAsset(req.userId, id, assetId, false);
    if (
      privateImageFresh(
        req,
        res,
        key + ':' + (thumbnail === '1' ? 'thumb-v1' : preview === '1' ? 'display-v1' : 'original'),
      )
    )
      return;
    if (thumbnail === '1' || preview === '1') {
      res.type('webp').send(await imagePreviews.get(key, thumbnail === '1' ? 480 : 1280));
      return;
    }
    await streamObject(res, key, 'jpeg');
  }
  @Get('journal/:id/social') async journalSocialState(
    @Req() req: UserRequest,
    @Param('id') id: string,
  ) {
    return journalSocial.state(req.userId, id);
  }
  @Post('journal/:id/comments') async journalComment(
    @Req() req: UserRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    await security.rateLimit('journal-social:' + req.userId, 30, 60000);
    return journalSocial.comment(req.userId, id, body);
  }
  @Delete('journal/:id/comments/:commentId') async journalCommentRemove(
    @Req() req: UserRequest,
    @Param('id') id: string,
    @Param('commentId') commentId: string,
  ) {
    return journalSocial.removeComment(req.userId, id, commentId);
  }
  @Put('journal/:id/reaction') async journalReact(
    @Req() req: UserRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    await security.rateLimit('journal-social:' + req.userId, 30, 60000);
    return journalSocial.react(req.userId, id, body);
  }
  @Post('journal') async journalCreate(@Req() req: UserRequest, @Body() body: unknown) {
    return journal.create(req.userId, body);
  }
  @Patch('journal/:id') async journalSave(
    @Req() req: UserRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return journal.save(req.userId, id, body);
  }
  @Delete('journal/:id') async journalDelete(
    @Req() req: UserRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return journal.remove(req.userId, id, body);
  }
  @Post('journal/:id/assets')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 20 * 1048576, files: 1 },
    }),
  )
  async journalUpload(
    @Req() req: UserRequest,
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    return journal.upload(req.userId, id, file, req.headers['x-upload-id']);
  }
  @Get('journal/:id/assets/:assetId') async journalAsset(
    @Req() req: UserRequest,
    @Param('id') id: string,
    @Param('assetId') assetId: string,
    @Res() res: Response,
    @Query('thumbnail') thumbnail?: string,
    @Query('preview') preview?: string,
  ) {
    await journal.mediaAccess(req.userId, id, assetId);
    if (
      privateImageFresh(
        req,
        res,
        `journal:${id}:${assetId}:${thumbnail === '1' ? 'thumb-v1' : preview === '1' ? 'display-v1' : 'original'}`,
      )
    )
      return;
    if (thumbnail === '1' || preview === '1')
      return res
        .type('webp')
        .setHeader('Cache-Control', 'private, no-cache')
        .send(
          await imagePreviews.get('journal/' + assetId + '.jpg', thumbnail === '1' ? 480 : 1280),
        );
    await streamObject(res, 'journal/' + assetId + '.jpg', 'jpeg');
  }
  @Post('journal/:id/clips')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 20 * 1048576, files: 1 },
    }),
  )
  async journalClipUpload(
    @Req() req: UserRequest,
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    await security.rateLimit('clip-upload:' + req.userId, 6, 60000);
    return journal.uploadClip(req.userId, id, file, req.headers['x-upload-id']);
  }
  @Get('journal/:id/clip-uploads/:uploadId')
  async journalClipReceipt(
    @Req() req: UserRequest,
    @Param('id') id: string,
    @Param('uploadId') uploadId: string,
    @Query('sha256') hash: string,
  ) {
    return journal.clipStatus(req.userId, id, uploadId, hash);
  }
  @Delete('journal/:id/clips/:clipId')
  async journalClipDelete(
    @Req() req: UserRequest,
    @Param('id') id: string,
    @Param('clipId') clipId: string,
    @Body() body: unknown,
  ) {
    return journal.removeClip(req.userId, id, clipId, body);
  }
  @Get('journal/:id/clips/:clipId')
  async journalClipFile(
    @Req() req: UserRequest,
    @Param('id') id: string,
    @Param('clipId') clipId: string,
    @Query('poster') poster: string | undefined,
    @Res() res: Response,
  ) {
    await journal.mediaAccess(req.userId, id, clipId, true);
    return serveClip(req, res, clipKeys(clipId), poster === '1');
  }
  @Get('journal-history/:id/clips/:clipId')
  async journalHistoryClip(
    @Req() req: UserRequest,
    @Param('id') id: string,
    @Param('clipId') clipId: string,
    @Query('poster') poster: string | undefined,
    @Res() res: Response,
  ) {
    return serveClip(
      req,
      res,
      await journal.archivedClip(req.userId, id, clipId, true),
      poster === '1',
    );
  }
  @Get('journal-trash/:id/clips/:clipId')
  async journalTrashClip(
    @Req() req: UserRequest,
    @Param('id') id: string,
    @Param('clipId') clipId: string,
    @Query('poster') poster: string | undefined,
    @Res() res: Response,
  ) {
    return serveClip(
      req,
      res,
      await journal.archivedClip(req.userId, id, clipId, false),
      poster === '1',
    );
  }
  @Delete('journal/:id/assets/:assetId') async journalRemoveAsset(
    @Req() req: UserRequest,
    @Param('id') id: string,
    @Param('assetId') assetId: string,
    @Body() body: unknown,
  ) {
    return journal.removeAsset(req.userId, id, assetId, body);
  }
  @Get('render-capacity') async renderCapacity() {
    const now = await repository.now();
    const workers = await repository.list<{ lastSeen: number }>('worker');
    return { available: workers.some((worker) => now - worker.lastSeen < 15000) };
  }
  @Get('ops/status') async ops(@Req() req: Request) {
    if (!observability.authorized(req.headers.authorization)) throw new NotFoundException();
    return observability.snapshot(repository);
  }
  @Get('ops/metrics') async metrics(@Req() req: Request, @Res() res: Response) {
    if (!observability.authorized(req.headers.authorization)) throw new NotFoundException();
    res.type('text/plain; version=0.0.4').send(await observability.metrics(repository));
  }
  @Get('usage') async usage(@Req() req: UserRequest) {
    return resources.usage(req.userId);
  }
  @Get('health') async health() {
    const now = await repository.now();
    const workers = await repository.list<{ lastSeen: number }>('worker');
    return {
      status: 'ok',
      database: repository.driver,
      storage: store.kind,
      workers: workers.filter((w) => now - w.lastSeen < 15000).length,
      version: '0.2.0',
      backupProtocol: 1,
    };
  }
  @Get('health/ready') async ready() {
    await repository.now();
    await store.ready();
    return { status: 'ready' };
  }

  @Get('session') async session(
    @Req() req: UserRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (!req.userId) {
      req.userId = randomUUID();
      await issueSession(res, req.userId);
    }
    const account = (await repository.list<Account>('account', req.userId))[0];
    return {
      id: req.userId,
      email: account?.email ?? null,
      emailVerified: !!account?.emailVerifiedAt,
      journalFeatures: 1,
      personalArchiveVersion: 1,
      signatureFeaturesVersion: 1,
      questionCatalogVersion: 1,
      fontCatalogVersion: 1,
      libraryVersion: 1,
      imagePreviewVersion: 1,
      journalClipsVersion: 1,
      remindersVersion: 1,
      coupleRitualsVersion: 1,
      coupleRhythmVersion: 1,
      jarPhotoVersion: 1,
      albumPresentationVersion: 1,
      previewAudioClipVersion: 1,
      weeklyRecapVersion: 1,
      calendarRecurrenceVersion: 1,
      designExperienceVersion: 1,
      sharedPlansVersion: 1,
      spacesVersion: 2,
      independentSpacesVersion: 1,
      designCatalogVersion: 2,
      showHolidays:
        (await repository.get<{ showHolidays: boolean }>('reminder-preferences', req.userId))
          ?.showHolidays ?? true,
      ...(await profileView(
        repository,
        req.userId,
        account?.email.split('@')[0] || 'Góc riêng của bạn',
      )),
    };
  }
  @Post('auth/register') async register(
    @Req() req: UserRequest,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const input = credentialSchema.parse(body);
    const id = req.userId || randomUUID();
    if ((await repository.list<Account>('account', id)).length)
      throw new ConflictException('Bạn đã đăng nhập. Hãy đăng xuất trước khi tạo tài khoản khác.');
    const salt = randomBytes(16).toString('hex');
    const account: Account = {
      id,
      email: input.email,
      salt,
      password: (await passwordHash(input.password, salt)).toString('hex'),
      credentialVersion: 0,
      revision: 0,
    };
    await repository.transaction(async () => {
      if (repository.driver === 'postgresql')
        await repository.query('SELECT pg_advisory_xact_lock(hashtext(?))', ['register:' + id]);
      if (await security.byUser(id))
        throw new ConflictException(
          'Bạn đã đăng nhập. Hãy đăng xuất trước khi tạo tài khoản khác.',
        );
      if (!(await repository.insert('account', hash(input.email), id, account)))
        throw new ConflictException('Email đã được đăng ký.');
    });
    if (req.cookies.scrapbook_session)
      await repository.remove('session', hash(req.cookies.scrapbook_session));
    await issueSession(res, id);
    let verificationEmailSent = true;
    try {
      await security.requestVerification(id);
    } catch {
      verificationEmailSent = false;
    }
    return { id, email: input.email, emailVerified: false, verificationEmailSent };
  }
  @Post('auth/login') async login(
    @Req() req: UserRequest,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const input = credentialSchema.parse(body);
    const account = await repository.get<Account>('account', hash(input.email));
    if (!(await passwordMatches(input.password, account)) || account?.deletingAt)
      throw new UnauthorizedException('Email hoặc mật khẩu chưa đúng.');
    if (req.cookies.scrapbook_session)
      await repository.remove('session', hash(req.cookies.scrapbook_session));
    await issueSession(res, account!.id, account!.credentialVersion ?? 0);
    return { id: account!.id, email: account!.email, emailVerified: !!account!.emailVerifiedAt };
  }
  @Post('auth/request-verification') async requestVerification(@Req() req: UserRequest) {
    if (!req.userId) throw new UnauthorizedException('Đăng nhập để xác minh email.');
    await security.requestVerification(req.userId);
    return { ok: true, message: 'Kiểm tra email để xác minh tài khoản.' };
  }
  @Post('auth/confirm-password') async confirmPassword(
    @Req() req: UserRequest,
    @Body() body: unknown,
  ) {
    await security.rateLimit('device-reset:' + req.userId, 6, 15 * 60000);
    const input = z.object({ actor: z.uuid(), password: z.string().min(1).max(200) }).parse(body);
    if (input.actor !== req.userId)
      throw new ConflictException('Tài khoản đã thay đổi. Đăng nhập lại để đặt lại PIN.');
    const account = (await repository.list<Account>('account', req.userId))[0];
    if (!account || account.deletingAt || !(await passwordMatches(input.password, account)))
      throw new UnauthorizedException('Mật khẩu tài khoản chưa đúng.');
    return repository.transaction(async () => {
      const rows = await repository.query(
        "SELECT payload FROM records WHERE kind='account' AND id=? AND owner=?" +
          (repository.driver === 'postgresql' ? ' FOR UPDATE' : ''),
        [hash(account.email), req.userId],
      );
      const current = rows[0] ? (JSON.parse(String(rows[0].payload)) as Account) : undefined;
      const token = req.cookies.scrapbook_session,
        session = token ? await repository.get<Session>('session', hash(token)) : undefined;
      if (
        !current ||
        current.password !== account.password ||
        current.deletingAt ||
        !(await security.validSession(session))
      )
        throw new UnauthorizedException(
          'Tài khoản hoặc mật khẩu vừa thay đổi. Đăng nhập lại để đặt lại PIN.',
        );
      return { ok: true };
    });
  }
  @Post('auth/verify-email') async verifyEmail(@Body() body: unknown) {
    const input = z.object({ token: z.string().regex(/^[a-f0-9]{64}$/) }).parse(body);
    await security.consume(input.token, 'verify-email');
    return { ok: true, message: 'Email đã được xác minh.' };
  }
  @Post('auth/request-reset') async requestReset(@Body() body: unknown) {
    const input = z.object({ email: credentialSchema.shape.email }).parse(body);
    await security.requestReset(input.email);
    return {
      ok: true,
      message: 'Nếu email đã được đăng ký, liên kết đặt lại mật khẩu sẽ được gửi tới hộp thư đó.',
    };
  }
  @Post('auth/reset-password') async resetPassword(
    @Req() req: UserRequest,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const input = z
      .object({
        token: z.string().regex(/^[a-f0-9]{64}$/),
        password: credentialSchema.shape.password,
      })
      .parse(body);
    const updated = await security.consume(input.token, 'reset-password', input.password);
    await activityMail.passwordChanged(updated);
    if (req.userId === updated.id) res.clearCookie('scrapbook_session', { path: '/' });
    return { ok: true, message: 'Đã đặt lại mật khẩu. Hãy đăng nhập bằng mật khẩu mới.' };
  }
  @Post('auth/change-password') async changePassword(
    @Req() req: UserRequest,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (!req.userId) throw new UnauthorizedException('Đăng nhập để đổi mật khẩu.');
    const input = z
      .object({
        currentPassword: credentialSchema.shape.password,
        newPassword: credentialSchema.shape.password,
      })
      .parse(body);
    const updated = await security.changePassword(
      req.userId,
      input.currentPassword,
      input.newPassword,
    );
    await issueSession(res, updated.id, updated.credentialVersion);
    await activityMail.passwordChanged(updated);
    return { ok: true, message: 'Đã đổi mật khẩu và đăng xuất các phiên khác.' };
  }
  @Delete('auth/account') @HttpCode(202) async deleteAccount(
    @Req() req: UserRequest,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (!req.userId) throw new UnauthorizedException('Đăng nhập để xóa tài khoản.');
    const input = z
      .object({
        password: credentialSchema.shape.password,
        confirmation: z.literal('XÓA TÀI KHOẢN'),
      })
      .parse(body);
    const receipt = await deletion.request(req.userId, input.password, security);
    res.clearCookie('scrapbook_session', { path: '/' });
    void deletion.tick().catch(() => {});
    return {
      accepted: true,
      receipt,
      message: 'Yêu cầu xóa đã được tiếp nhận. Bạn đã được đăng xuất.',
    };
  }
  @Post('auth/deletion-status') async deletionStatus(@Body() body: unknown) {
    const input = z.object({ receipt: z.string().regex(/^[a-f0-9]{64}$/) }).parse(body);
    return deletion.status(input.receipt);
  }
  @Post('auth/logout') async logout(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (req.cookies.scrapbook_session)
      await repository.remove('session', hash(req.cookies.scrapbook_session));
    res.clearCookie('scrapbook_session', { path: '/' });
    return { ok: true };
  }
  @Get('templates') async templates(@Req() req: UserRequest) {
    return (await repository.list<LayoutTemplate>('layout-template', req.userId)).sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt),
    );
  }
  @Post('templates') async createTemplate(@Req() req: UserRequest, @Body() body: unknown) {
    const input = layoutTemplateSchema.parse(body);
    if ((await repository.list('layout-template', req.userId)).length >= 100)
      throw new BadRequestException('Tối đa 100 mẫu cá nhân.');
    const template: LayoutTemplate = {
      ...input,
      id: randomUUID(),
      createdAt: new Date().toISOString(),
      page: { ...input.page, elements: input.page.elements.map((e) => ({ ...e, assetId: null })) },
    };
    await repository.put('layout-template', template.id, req.userId, template);
    return template;
  }
  @Delete('templates/:id') async deleteTemplate(@Req() req: UserRequest, @Param('id') id: string) {
    if ((await repository.owner('layout-template', id)) !== req.userId)
      throw new NotFoundException('Không tìm thấy mẫu.');
    await repository.remove('layout-template', id);
    return { ok: true };
  }
  @Get('albums') async albums(@Req() req: UserRequest, @Query('summary') summary?: string) {
    if (summary === '1') return library.summaries(req.userId);
    return (await repository.list<Album>('album', req.userId)).sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt),
    );
  }
  @Post('albums/from-journal') async fromJournal(@Req() req: UserRequest, @Body() body: unknown) {
    return journalAlbums.create(req.userId, body);
  }
  @Get('weekly-recap') async weekly(@Req() req: UserRequest, @Query() query: unknown) {
    return weeklyRecaps.list(req.userId, query);
  }
  @Post('albums/weekly-recap') async createWeekly(@Req() req: UserRequest, @Body() body: unknown) {
    await security.rateLimit('weekly-recap:' + req.userId, 10, 60000);
    return weeklyRecaps.create(req.userId, body);
  }
  @Post('albums') async create(@Req() req: UserRequest, @Body() body: unknown) {
    const input = z
      .object({
        title: z.string().trim().min(1).max(120).optional(),
        theme: z.enum(['polaroid', 'letter', 'timeline']).optional(),
        documentKind: z.enum(['album', 'invitation']).optional(),
        readingMode: z.enum(['book', 'scroll']).optional(),
        templateId: z.enum(builtInTemplates.map((t) => t.id) as [string, ...string[]]).optional(),
      })
      .parse(body ?? {});
    if ((await repository.list('album', req.userId)).length >= 30)
      throw new BadRequestException('Tối đa 30 album cho bản local.');
    const content = createAlbumContent();
    if (input.documentKind) content.documentKind = input.documentKind;
    if (input.theme) {
      content.theme = input.theme;
      content.pages = [createPage(input.theme)];
    }
    if (input.title) content.title = input.title;
    if (input.templateId) {
      const template = builtInTemplates.find((t) => t.id === input.templateId)!;
      content.theme = template.theme;
      content.pages = [templatePage(template.id)];
      if (template.id.startsWith('invite-')) {
        content.documentKind = 'invitation';
        content.presentation = {
          binding: 'linen',
          transition: 'soft',
          ambience: 'petals',
          musicId: 'none',
          volume: 0.4,
        };
      }
    }
    if (input.readingMode) {
      content.presentation = {
        ...(content.presentation || defaultPresentation),
        readingMode: input.readingMode,
      };
      if (input.readingMode === 'scroll' && content.documentKind === 'invitation')
        content.pages = longInvitation(content.pages[0]);
    }
    const album: Album = {
      ...content,
      id: randomUUID(),
      schemaVersion: 1,
      revision: 0,
      assets: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    await repository.transaction(async () => {
      if (repository.driver === 'postgresql')
        await repository.query('SELECT pg_advisory_xact_lock(hashtext(?))', [
          'owner-operation:' + req.userId,
        ]);
      if ((await repository.list('album', req.userId)).length >= 30)
        throw new BadRequestException('Tối đa 30 album.');
      await repository.put('album', album.id, req.userId, album);
    });
    return album;
  }
  @Get('albums/:id') async album(@Req() req: UserRequest, @Param('id') id: string) {
    return ownedAlbum(req, id);
  }
  @Patch('albums/:id') async save(
    @Req() req: UserRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const { content, expectedRevision } = saveAlbumSchema.parse(body);
    const before = await ownedAlbum(req, id);
    const album: Album = {
      ...before,
      ...content,
      revision: expectedRevision + 1,
      updatedAt: new Date().toISOString(),
    };
    await albumWrite(req.userId, async () => {
      await validateReferences(album);
      if (!(await repository.compareAndSwap('album', id, req.userId, expectedRevision, album)))
        throw new ConflictException(
          'Album đã được sửa ở một phiên khác. Bản nháp của bạn vẫn được giữ.',
        );
    });
    return album;
  }
  @Get('albums/:id/versions') async versions(@Req() req: UserRequest, @Param('id') id: string) {
    const album = await ownedAlbum(req, id);
    return {
      currentRevision: album.revision,
      limit: VERSION_LIMIT,
      versions: await history.list(id, req.userId),
    };
  }
  @Get('albums/:id/versions/:revision') async version(
    @Req() req: UserRequest,
    @Param('id') id: string,
    @Param('revision') revision: string,
  ) {
    await ownedAlbum(req, id);
    const snapshot = await history.get(
      id,
      z.coerce.number().int().nonnegative().parse(revision),
      req.userId,
    );
    if (!snapshot) throw new NotFoundException('Không tìm thấy phiên bản.');
    return snapshot;
  }
  @Post('albums/:id/versions') async checkpoint(
    @Req() req: UserRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    await ownedAlbum(req, id);
    const input = z
      .object({
        expectedRevision: z.number().int().nonnegative(),
        label: z.string().trim().min(1).max(80),
      })
      .parse(body);
    if (!(await history.checkpoint(id, req.userId, input.expectedRevision, input.label)))
      throw new ConflictException('Album đã thay đổi. Tải lại lịch sử trước khi tạo mốc.');
    return this.versions(req, id);
  }
  @Post('albums/:id/versions/:revision/restore') async restoreVersion(
    @Req() req: UserRequest,
    @Param('id') id: string,
    @Param('revision') revision: string,
    @Body() body: unknown,
  ) {
    const input = z.object({ expectedRevision: z.number().int().nonnegative() }).parse(body);
    const before = await ownedAlbum(req, id);
    const snapshot = await history.get(
      id,
      z.coerce.number().int().nonnegative().parse(revision),
      req.userId,
    );
    if (!snapshot) throw new NotFoundException('Không tìm thấy phiên bản.');
    const restored: Album = {
      ...before,
      ...albumContentSchema.parse(snapshot),
      revision: input.expectedRevision + 1,
      updatedAt: new Date().toISOString(),
    };
    await albumWrite(req.userId, async () => {
      await validateReferences(restored);
      if (
        !(await repository.compareAndSwap(
          'album',
          id,
          req.userId,
          input.expectedRevision,
          restored,
        ))
      )
        throw new ConflictException(
          'Album đang được sửa ở phiên khác. Tải lại trước khi khôi phục.',
        );
    });
    return restored;
  }
  @Delete('albums/:id') async removeAlbum(@Req() req: UserRequest, @Param('id') id: string) {
    const album = await ownedAlbum(req, id);
    if (
      (await jobs.list(req.userId)).some(
        (j) => j.albumId === id && !['completed', 'failed', 'canceled'].includes(j.status),
      )
    )
      throw new ConflictException('Hãy đợi hoặc hủy video đang xuất trước khi xóa album.');
    const operation = await deletion.begin(req.userId);
    try {
      const relatedJobs = (await jobs.list(req.userId)).filter((job) => job.albumId === id);
      await deletion.track(operation, [
        ...album.assets.map((asset) => 'uploads/' + asset.id + '.webp'),
        ...relatedJobs.flatMap((job) => (job.outputKey ? [job.outputKey] : [])),
      ]);
      await repository.remove('album', id);
      await repository.remove('video-settings', id);
      for (const share of await repository.list<{ id: string; albumId: string }>(
        'share',
        req.userId,
      ))
        if (share.albumId === id) await repository.remove('share', share.id);
      for (const asset of album.assets) await resources.remove(`uploads/${asset.id}.webp`);
      for (const audio of await repository.list<AudioAsset>('audio', req.userId)) {
        if (audio.albumId !== id) continue;
        await repository.remove('audio', audio.id);
        await resources.remove('audio/' + audio.id + '.mp3');
      }
      for (const job of await jobs.list(req.userId)) {
        if (job.albumId !== id) continue;
        await jobs.remove(job.id, req.userId);
        if (job.outputKey) await resources.remove(job.outputKey);
      }
      return { ok: true };
    } finally {
      await deletion.end(operation);
    }
  }
  @Post('albums/:id/assets')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 20 * 1024 * 1024, files: 1 },
    }),
  )
  async upload(
    @Req() req: UserRequest,
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    await ownedAlbum(req, id);
    if (!file) throw new BadRequestException('Chọn một ảnh JPEG, PNG hoặc WebP.');
    return uploadReceipts.run(
      req.userId,
      'album:' + id,
      req.headers['x-upload-id'],
      file.buffer,
      async (assetId) => {
        const album = await ownedAlbum(req, id);
        return album.assets.some((a) => a.id === assetId) ? album : undefined;
      },
      (commit) => this.uploadAlbum(req, id, file, commit),
    );
  }
  @Get('albums/:id/uploads/:uploadId') async albumUploadStatus(
    @Req() req: UserRequest,
    @Param('id') id: string,
    @Param('uploadId') uploadId: string,
    @Query('sha256') digest: string,
  ) {
    await ownedAlbum(req, id);
    return uploadReceipts.status(req.userId, 'album:' + id, uploadId, digest, async (assetId) => {
      const album = await ownedAlbum(req, id);
      return album.assets.some((a) => a.id === assetId) ? album : undefined;
    });
  }
  @Get('journal/:id/uploads/:uploadId') async journalUploadStatus(
    @Req() req: UserRequest,
    @Param('id') id: string,
    @Param('uploadId') uploadId: string,
    @Query('sha256') digest: string,
  ) {
    await journal.owned(req.userId, id);
    return uploadReceipts.status(req.userId, 'journal:' + id, uploadId, digest, async (assetId) => {
      const entry = await journal.read(req.userId, id);
      return entry.assets.some((a) => a.id === assetId) ? entry : undefined;
    });
  }
  private async uploadAlbum(
    req: UserRequest,
    id: string,
    file: Express.Multer.File,
    commit: UploadCommit,
  ) {
    const started = performance.now();
    const before = await ownedAlbum(req, id);
    if (!file) throw new BadRequestException('Chọn một ảnh JPEG, PNG hoặc WebP.');
    if (before.assets.length >= 100) throw new BadRequestException('Album đã đạt 100 ảnh.');
    let result: Awaited<ReturnType<typeof normalizePhoto>>;
    try {
      result = await normalizePhoto(file.buffer, 'webp');
    } catch {
      throw new BadRequestException('Ảnh không hợp lệ; hỗ trợ JPEG/PNG/WebP tối đa 40 megapixel.');
    }
    const assetId = randomUUID();
    const prepared = performance.now();
    const key = `uploads/${assetId}.webp`;
    const operation = await deletion.begin(req.userId, key);
    try {
      await resources.reserve(req.userId, key, result.data.length);
      await store.put(key, result.data, 'image/webp', AbortSignal.timeout(UPLOAD_TIMEOUT_MS));
      const stored = performance.now();
      for (let attempt = 0; attempt < 5; attempt++) {
        const album = await ownedAlbum(req, id);
        if (album.assets.length >= 100) throw new BadRequestException('Album đã đạt 100 ảnh.');
        album.assets.push({
          id: assetId,
          name: file.originalname.slice(0, 150),
          width: result.info.width,
          height: result.info.height,
          bytes: result.data.length,
          url: `/api/albums/${id}/assets/${assetId}`,
        });
        const expected = album.revision;
        album.revision++;
        album.updatedAt = new Date().toISOString();
        const saved = await commit(assetId, async () =>
          (await repository.compareAndSwap('album', id, req.userId, expected, album))
            ? album
            : null,
        );
        if (saved) {
          logEvent('image_upload_completed', {
            source: 'album',
            bytesReceived: file.size,
            bytesStored: result.data.length,
            prepareMs: Math.round(prepared - started),
            storageMs: Math.round(stored - prepared),
            metadataMs: Math.round(performance.now() - stored),
          });
          return album;
        }
      }
      throw new ConflictException('Album đang thay đổi, vui lòng tải ảnh lại.');
    } catch (e) {
      try {
        // An uncertain COMMIT must not delete an image that is already published.
        const current = await repository.get<Album>('album', id);
        if (!current?.assets.some((asset) => asset.id === assetId)) await resources.remove(key);
      } catch {
        console.error('Deferred image cleanup.');
      }
      throw e;
    } finally {
      await deletion.end(operation);
    }
  }
  @Get('albums/:id/assets/:assetId') async asset(
    @Req() req: UserRequest,
    @Param('id') id: string,
    @Param('assetId') assetId: string,
    @Res() res: Response,
    @Query('thumbnail') thumbnail?: string,
    @Query('preview') preview?: string,
  ) {
    if (!(await library.ownsAlbumAsset(req.userId, id, assetId))) throw new NotFoundException();
    if (
      privateImageFresh(
        req,
        res,
        `album:${id}:${assetId}:${thumbnail === '1' ? 'thumb-v1' : preview === '1' ? 'display-v1' : 'original'}`,
      )
    )
      return;
    if (thumbnail === '1' || preview === '1')
      return res
        .type('webp')
        .setHeader('Cache-Control', 'private, no-cache')
        .send(await imagePreviews.get(`uploads/${assetId}.webp`, thumbnail === '1' ? 480 : 1280));
    await streamObject(res, `uploads/${assetId}.webp`, 'webp');
  }
  @Get('demo/:file') async demo(@Param('file') file: string, @Res() res: Response) {
    if (!/^[123]\.svg$/.test(file)) throw new NotFoundException();
    res.type('svg').sendFile(path.resolve('apps/web/public/illustrations', `demo-${file}`));
  }
  @Get('albums/:id/video-settings') async videoSettings(
    @Req() req: UserRequest,
    @Param('id') id: string,
  ) {
    const album = await ownedAlbum(req, id);
    const saved = await repository.get<VideoConfig>('video-settings', id);
    if (!saved) return { config: null };
    const validIds = saved.pageIds.filter((pageId) => album.pages.some((p) => p.id === pageId));
    const pageIds = validIds.length ? validIds : [album.pages[0].id];
    const config: VideoConfig = {
      ...saved,
      pageIds,
      sceneDurations: saved.sceneDurations
        ? Object.fromEntries(pageIds.map((pageId) => [pageId, saved.sceneDurations![pageId] ?? 5]))
        : undefined,
    };
    if (config.musicId === 'custom') {
      const audio = await repository.get<AudioAsset>('audio', config.audioId!);
      if (
        !audio ||
        audio.albumId !== id ||
        (await repository.owner('audio', audio.id)) !== req.userId
      )
        config.musicId = 'none';
    }
    return { config };
  }
  @Patch('albums/:id/video-settings') async saveVideoSettings(
    @Req() req: UserRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const album = await ownedAlbum(req, id),
      config = videoConfigSchema.parse(body);
    if (config.pageIds.some((pageId) => !album.pages.some((p) => p.id === pageId)))
      throw new BadRequestException('Trang video không tồn tại.');
    if (config.musicId === 'custom') {
      const audio = await ownedAudio(req, id, config.audioId!);
      if (config.audioEnd! > audio.duration + 0.001)
        throw new BadRequestException('Đoạn cắt vượt thời lượng file nhạc.');
    }
    await repository.put('video-settings', id, req.userId, config);
    return { config };
  }
  @Get('albums/:id/audio') async audioList(@Req() req: UserRequest, @Param('id') id: string) {
    await ownedAlbum(req, id);
    return (await repository.list<AudioAsset>('audio', req.userId)).filter((a) => a.albumId === id);
  }
  @Post('albums/:id/audio')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: MAX_AUDIO_BYTES, files: 1 },
    }),
  )
  async uploadAudio(
    @Req() req: UserRequest,
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    await ownedAlbum(req, id);
    if (!file) throw new BadRequestException('Chọn nhạc MP3, WAV hoặc M4A.');
    const list = (await repository.list<AudioAsset>('audio', req.userId)).filter(
      (a) => a.albumId === id,
    );
    if (list.length >= 10)
      throw new BadRequestException('Mỗi album tối đa 10 bản nhạc. Xóa nhạc cũ để thêm bản mới.');
    let result: Awaited<ReturnType<typeof normalizeAudio>>;
    try {
      result = await normalizeAudio(file.buffer);
    } catch (error) {
      if (error instanceof InvalidAudioError) throw new BadRequestException(error.message);
      throw error;
    }
    const audioId = randomUUID(),
      key = 'audio/' + audioId + '.mp3';
    const audio: AudioAsset = {
      waveform: result.waveform,
      id: audioId,
      albumId: id,
      name: file.originalname.slice(0, 150),
      duration: result.duration,
      bytes: result.bytes.length,
      url: '/api/albums/' + id + '/audio/' + audioId,
    };
    const operation = await deletion.begin(req.userId, key);
    try {
      await resources.reserve(req.userId, key, result.bytes.length);
      await store.put(key, result.bytes, 'audio/mpeg', AbortSignal.timeout(UPLOAD_TIMEOUT_MS));
      await ownedAlbum(req, id);
      await repository.put('audio', audioId, req.userId, audio);
      return audio;
    } catch (error) {
      try {
        await resources.remove(key);
      } catch {
        console.error('Deferred audio cleanup.');
      }
      throw error;
    } finally {
      await deletion.end(operation);
    }
  }
  @Get('albums/:id/audio/:audioId') async audioFile(
    @Req() req: UserRequest,
    @Param('id') id: string,
    @Param('audioId') audioId: string,
    @Res() res: Response,
  ) {
    await ownedAudio(req, id, audioId);
    const bytes = await store.read('audio/' + audioId + '.mp3', MAX_AUDIO_BYTES);
    res
      .type('audio/mpeg')
      .set({ 'Cache-Control': 'private, max-age=3600', 'Accept-Ranges': 'bytes' });
    let range: ReturnType<typeof byteRange>;
    try {
      range = byteRange(req.headers.range, bytes.length);
    } catch {
      res
        .status(416)
        .set('Content-Range', 'bytes */' + bytes.length)
        .end();
      return;
    }
    if (range)
      res
        .status(206)
        .set('Content-Range', 'bytes ' + range.start + '-' + range.end + '/' + bytes.length)
        .send(bytes.subarray(range.start, range.end + 1));
    else res.send(bytes);
  }
  @Delete('albums/:id/audio/:audioId') async removeAudio(
    @Req() req: UserRequest,
    @Param('id') id: string,
    @Param('audioId') audioId: string,
  ) {
    const operation = await deletion.begin(req.userId);
    try {
      await albumWrite(req.userId, async () => {
        await ownedAudio(req, id, audioId);
        await deletion.track(operation, ['audio/' + audioId + '.mp3']);
        const album = await ownedAlbum(req, id);
        if (album.presentation?.musicId === 'custom' && album.presentation.audioId === audioId)
          throw new ConflictException(
            'Nhạc đang dùng cho bản chia sẻ. Đổi nhạc trong Thiết lập trước khi xóa.',
          );
        if (
          (await jobs.list(req.userId)).some(
            (j) =>
              j.albumId === id &&
              j.config.audioId === audioId &&
              !['completed', 'failed', 'canceled'].includes(j.status),
          )
        )
          throw new ConflictException(
            'Nhạc đang được dùng để xuất video. Hãy đợi hoặc hủy tác vụ.',
          );
        await repository.remove('audio', audioId);
      });
      await resources.remove('audio/' + audioId + '.mp3');
      return { ok: true };
    } finally {
      await deletion.end(operation);
    }
  }
  @Get('albums/:id/exports') async exports(@Req() req: UserRequest, @Param('id') id: string) {
    await ownedAlbum(req, id);
    return (await jobs.list(req.userId))
      .filter((j) => j.albumId === id)
      .map(publicJob)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  @Post('albums/:id/exports') async createExport(
    @Req() req: UserRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const input = z
      .object({
        expectedRevision: z.number().int(),
        config: videoConfigSchema,
        idempotencyKey: z.string().uuid(),
      })
      .parse(body);
    const album = await ownedAlbum(req, id);
    const existing = await jobs.get(input.idempotencyKey, req.userId);
    if (existing) return publicJob(existing);
    if (album.revision !== input.expectedRevision)
      throw new ConflictException('Lưu bản chỉnh sửa mới nhất trước khi xuất.');
    if (input.config.pageIds.some((p) => !album.pages.some((page) => page.id === p)))
      throw new BadRequestException('Trang video không tồn tại.');
    if (new Set(input.config.pageIds).size !== input.config.pageIds.length)
      throw new BadRequestException('Trang video bị trùng.');
    const pending = await jobs.list();
    if (pending.filter((j) => !['completed', 'failed', 'canceled'].includes(j.status)).length >= 20)
      throw new HttpException('Hàng đợi đang đầy, hãy thử lại sau.', HttpStatus.TOO_MANY_REQUESTS);
    if (
      pending.some(
        (j) => j.albumId === id && !['completed', 'failed', 'canceled'].includes(j.status),
      )
    )
      throw new ConflictException('Album đã có một video đang xuất.');
    await validateReferences(album);
    if (
      album.pages.some(
        (p) =>
          input.config.pageIds.includes(p.id) &&
          p.elements.some(
            (e) =>
              e.visible !== false &&
              (e.photoStyle === 'cutout' ||
                e.photoStyle === 'film-35' ||
                e.decorationId?.startsWith('vn-')),
          ),
      )
    ) {
      const workers = await repository.list<{ lastSeen: number; photoStylesVersion?: number }>(
          'worker',
        ),
        now = await repository.now();
      const live = workers.filter((w) => now - w.lastSeen < 15000);
      const requiredVersion = album.pages.some(
        (p) =>
          input.config.pageIds.includes(p.id) &&
          p.elements.some(
            (e) =>
              e.visible !== false &&
              (e.photoStyle === 'film-35' || e.decorationId?.startsWith('vn-')),
          ),
      )
        ? 2
        : 1;
      if (!live.length || live.some((w) => (w.photoStylesVersion ?? 0) < requiredVersion))
        throw new HttpException(
          'Ảnh tách nền chưa sẵn sàng xuất video. Vui lòng thử lại sau khi bộ xuất được cập nhật.',
          503,
        );
    }
    if (
      ['warm-piano', 'little-waltz', 'evening', 'piano-postcard', 'acoustic-sunday'].includes(
        input.config.musicId,
      )
    ) {
      const workers = await repository.list<{ lastSeen: number; musicCatalogVersion?: number }>(
          'worker',
        ),
        now = await repository.now(),
        live = workers.filter((w) => now - w.lastSeen < 15000);
      const requiredVersion = ['piano-postcard', 'acoustic-sunday'].includes(input.config.musicId)
        ? 2
        : 1;
      if (!live.length || live.some((w) => (w.musicCatalogVersion ?? 0) < requiredVersion))
        throw new HttpException(
          'Bản nhạc này chưa sẵn sàng xuất. Hãy chọn Chuông gió hoặc thử lại sau khi hệ thống xuất video được cập nhật.',
          503,
        );
    }
    if (
      album.pages.some(
        (page) =>
          input.config.pageIds.includes(page.id) &&
          page.elements.some(
            (e) => e.visible !== false && !['serif', 'sans', 'hand'].includes(e.font),
          ),
      )
    ) {
      const workers = await repository.list<{ lastSeen: number; fontCatalogVersion?: number }>(
          'worker',
        ),
        now = await repository.now(),
        live = workers.filter((worker) => now - worker.lastSeen < 15000);
      if (!live.length || live.some((worker) => worker.fontCatalogVersion !== 1))
        throw new HttpException(
          'Font mới chưa sẵn sàng xuất video. Hãy cập nhật bộ xuất hiện có hoặc chọn font cũ.',
          503,
        );
    }
    const audioAsset =
      input.config.musicId === 'custom'
        ? await ownedAudio(req, id, input.config.audioId!)
        : undefined;
    if (audioAsset && input.config.audioEnd! > audioAsset.duration + 0.001)
      throw new BadRequestException('Đoạn cắt vượt thời lượng file nhạc.');
    const job: ExportJob = {
      ...(audioAsset ? { audioAsset } : {}),
      id: input.idempotencyKey,
      albumId: id,
      status: 'queued',
      progress: 0,
      createdAt: new Date().toISOString(),
      snapshot: album,
      config: input.config,
      referenceDate: todayIn(album.timezone),
      assetData: {},
    };
    if (
      !(await resources.createExport(
        job,
        req.userId,
        jobs,
        Math.ceil(videoDurationFrames(job.config) / 30),
      ))
    ) {
      const duplicate = await jobs.get(job.id, req.userId);
      if (duplicate) return publicJob(duplicate);
      throw new ConflictException('Bạn đã có một video đang xuất. Hãy đợi hoặc hủy tác vụ đó.');
    }
    return publicJob((await jobs.get(job.id, req.userId))!);
  }
  @Get('exports/:id') async export(@Req() req: UserRequest, @Param('id') id: string) {
    const job = await jobs.get(id, req.userId);
    if (!job) throw new NotFoundException();
    return publicJob(job);
  }
  @Post('exports/:id/cancel') async cancel(@Req() req: UserRequest, @Param('id') id: string) {
    const job = await jobs.cancel(id, req.userId);
    if (!job) throw new NotFoundException();
    return publicJob(job);
  }
  @Get('exports/:id/download') async download(
    @Req() req: UserRequest,
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    const job = await jobs.get(id, req.userId);
    if (!job) throw new NotFoundException();
    if (job.status !== 'completed' || !job.outputKey)
      throw new BadRequestException('Video chưa sẵn sàng.');
    await streamObject(res, job.outputKey, 'video/mp4', 'ngay-minh-ben-nhau.mp4');
  }
  @Post('albums/:id/share') async share(@Req() req: UserRequest, @Param('id') id: string) {
    await ownedAlbum(req, id);
    const token = randomBytes(24).toString('hex');
    const record = { id: hash(token), albumId: id };
    await repository.put('share', record.id, req.userId, record);
    return { token, id: record.id };
  }
  @Delete('albums/:id/share') async revoke(@Req() req: UserRequest, @Param('id') id: string) {
    await ownedAlbum(req, id);
    for (const share of await repository.list<{ id: string; albumId: string }>('share', req.userId))
      if (share.albumId === id) await repository.remove('share', share.id);
    return { ok: true };
  }
  @Get('shared/:token') async shared(@Param('token') token: string) {
    const share = await repository.get<{ albumId: string }>('share', hash(token));
    const album = share && (await repository.get<Album>('album', share.albumId));
    if (!album) throw new NotFoundException('Link đã được thu hồi hoặc album không còn tồn tại.');
    return {
      ...album,
      ...(album.presentation?.musicId === 'custom' && album.presentation.audioId
        ? {
            previewAudio: { url: `/api/shared/${token}/audio/${album.presentation.audioId}` },
          }
        : {}),
      assets: album.assets.map((a) => ({ ...a, url: `/api/shared/${token}/assets/${a.id}` })),
    };
  }
  @Get('shared/:token/audio/:id') async sharedAudio(
    @Param('token') token: string,
    @Param('id') id: string,
    @Req() req: UserRequest,
    @Res() res: Response,
  ) {
    const album = await this.shared(token);
    if (album.presentation?.musicId !== 'custom' || album.presentation.audioId !== id)
      throw new NotFoundException();
    const audio = await repository.get<AudioAsset>('audio', id);
    if (
      !audio ||
      audio.albumId !== album.id ||
      (await repository.owner('audio', id)) !== (await repository.owner('album', album.id))
    )
      throw new NotFoundException();
    const bytes = await store.read('audio/' + id + '.mp3', MAX_AUDIO_BYTES);
    res.type('audio/mpeg').set({ 'Cache-Control': 'no-store', 'Accept-Ranges': 'bytes' });
    try {
      const range = byteRange(req.headers.range, bytes.length);
      if (range)
        res
          .status(206)
          .set('Content-Range', `bytes ${range.start}-${range.end}/${bytes.length}`)
          .send(bytes.subarray(range.start, range.end + 1));
      else res.send(bytes);
    } catch {
      res
        .status(416)
        .set('Content-Range', 'bytes */' + bytes.length)
        .end();
    }
  }
  @Get('shared/:token/assets/:id') async sharedAsset(
    @Param('token') token: string,
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    const album = await this.shared(token);
    if (!album.assets.some((a) => a.id === id)) throw new NotFoundException();
    res.setHeader('Cache-Control', 'no-store');
    await streamObject(res, `uploads/${id}.webp`, 'webp');
  }
}

@Module({ controllers: [AppController] })
class AppModule {}
await repository.init();
await backupLock.init();
await history.init();
await jobs.init();
await security.init();
await deletion.init();
await resources.init();
await migrateIndependentSpaces(repository, journal.sharing, deletion);
await store.ready();
await resources.reconcile();
await deletion.start();
await mkdir(dataDir, { recursive: true });
const app = await NestFactory.create(AppModule, { logger: ['error', 'warn', 'log'] });
app.use(observability.middleware);
app.use(express.json({ limit: '2mb' }));
app.use(cookieParser());
const proxyHops = Number(process.env.TRUST_PROXY_HOPS || 0);
if (!Number.isInteger(proxyHops) || proxyHops < 0 || proxyHops > 5)
  throw new Error('TRUST_PROXY_HOPS phải từ 0 đến 5.');
app.getHttpAdapter().getInstance().set('trust proxy', proxyHops);
const authRateLimit = Number(process.env.AUTH_RATE_LIMIT_PER_MINUTE || 30);
let archiveImportActive = false;
if (!Number.isInteger(authRateLimit) || authRateLimit < 1 || authRateLimit > 1000)
  throw new Error('AUTH_RATE_LIMIT_PER_MINUTE phải từ 1 đến 1000.');
app.use('/api', async (req: UserRequest, res: Response, next: NextFunction) => {
  try {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    if (
      (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) ||
        req.path === '/session' ||
        req.path.startsWith('/auth/')) &&
      (await backupLock.paused())
    )
      return res.status(503).set('Retry-After', '15').json({
        message: 'Đang sao lưu dữ liệu. Vui lòng thử lưu lại sau ít phút.',
        code: 'BACKUP_IN_PROGRESS',
      });
    const origin = req.headers.origin;
    const allowed = new Set([
      process.env.APP_ORIGIN || 'http://127.0.0.1:5173',
      'http://localhost:5173',
      'http://127.0.0.1:3001',
      'http://localhost:3001',
    ]);
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && origin && !allowed.has(origin))
      return res.status(403).json({ message: 'Nguồn yêu cầu không được phép.' });
    if (req.path.startsWith('/auth/'))
      await security.rateLimit('ip:' + req.ip, authRateLimit, 60000);
    const token = req.cookies.scrapbook_session;
    const session = token && (await repository.get<Session>('session', hash(token)));
    if (await security.validSession(session || undefined)) req.userId = session!.userId;
    const publicPath =
      req.path === '/health' ||
      req.path === '/health/ready' ||
      req.path.startsWith('/ops/') ||
      req.path === '/reminder-cron' ||
      req.path === '/session' ||
      req.path.startsWith('/auth/') ||
      req.path.startsWith('/demo/') ||
      req.path.startsWith('/shared/');
    if (!publicPath && !req.userId)
      return res.status(401).json({ message: 'Phiên đã hết hạn. Hãy tải lại hoặc đăng nhập.' });
    if (req.path === '/account/archive/import' && req.method === 'POST') {
      if (req.headers['x-archive-actor'] !== req.userId)
        return res
          .status(409)
          .json({ message: 'Tài khoản đã thay đổi. Mở lại mục tài khoản trước khi nhập.' });
      const account = (await repository.list<Account>('account', req.userId))[0];
      if (!account || account.deletingAt)
        return res.status(401).json({ message: 'Đăng nhập tài khoản trước khi khôi phục ZIP.' });
      await security.rateLimit('archive-import:' + req.userId, 60, 60000);
      if (archiveImportActive)
        return res
          .status(429)
          .set('Retry-After', '15')
          .json({ message: 'Một gói dữ liệu đang được nhập. Thử lại sau ít phút.' });
      archiveImportActive = true;
      let released = false;
      const timer = setTimeout(() => {
        if (!req.archiveRunning) req.destroy();
      }, 180000);
      timer.unref();
      req.archiveReceived = () => clearTimeout(timer);
      req.archiveRelease = () => {
        if (released) return;
        released = true;
        archiveImportActive = false;
        clearTimeout(timer);
      };
      res.once('finish', req.archiveRelease);
      res.once('close', () => {
        if (!req.archiveRunning) req.archiveRelease?.();
      });
    }
    next();
  } catch (e) {
    if (e instanceof AuthError) {
      res.status(e.status).json({ message: e.message });
      return;
    }
    next(e);
  }
});
app.useGlobalFilters({
  catch(exception: unknown, host) {
    const res = host.switchToHttp().getResponse<Response>();
    if (res.headersSent) {
      res.destroy();
      return;
    }
    if (exception instanceof Error && exception.message.includes('account_deleting'))
      return res.status(401).json({ message: 'Tài khoản đang được xóa.' });
    if (exception instanceof AuthError)
      return res.status(exception.status).json({ message: exception.message });
    if (exception instanceof ObjectNotFoundError)
      return res.status(404).json({ message: exception.message });
    if (exception instanceof ZodError)
      return res.status(400).json({
        message: exception.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
      });
    if (exception instanceof HttpException)
      return res.status(exception.getStatus()).json({
        message:
          typeof exception.getResponse() === 'string'
            ? exception.getResponse()
            : (exception.getResponse() as { message: unknown }).message,
      });
    logEvent('http_error', {
      requestId: String(res.getHeader('X-Request-Id') || ''),
      category: 'unexpected',
      ...errorDiagnostics(exception),
    });
    res.status(500).json({ message: 'Có lỗi xử lý. Vui lòng thử lại.' });
  },
});
if (process.env.NODE_ENV === 'production') {
  app.use(
    '/background-removal',
    express.static(path.resolve('dist/background-removal'), { maxAge: '1y', immutable: true }),
  );
  app.use(express.static(path.resolve('dist')));
  app.use((req: Request, res: Response, next: NextFunction) =>
    req.method === 'GET' && !req.path.startsWith('/api')
      ? res.sendFile(path.resolve('dist/index.html'))
      : next(),
  );
}
const queue = new RenderQueue(repository, jobs, store, dataDir, {
  paused: () => backupLock.paused(),
  operations: deletion,
  resources,
});
if (process.env.RENDER_WORKER_MODE === 'inline' && process.env.DISABLE_RENDER_WORKER !== 'true')
  await queue.start();
maintenance.start();
await opsMonitor.init();
await app.listen(Number(process.env.PORT || 3001), process.env.HOST || '127.0.0.1');
opsMonitor.start();
console.log(`Scrapbook API: http://${process.env.HOST || '127.0.0.1'}:${process.env.PORT || 3001}`);
let shuttingDown = false;
for (const signal of ['SIGTERM', 'SIGINT'] as const)
  process.on(signal, () => {
    if (shuttingDown) return;
    shuttingDown = true;
    void app
      .close()
      .then(() => queue.stop())
      .then(() => deletion.stop())
      .then(() => maintenance.stop())
      .then(() => opsMonitor.stop())
      .then(() => repository.close())
      .then(() => {
        store.close();
        mailer.close();
        process.exit(0);
      });
  });
