import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { mediaBinary } from './audio.js';
import {
  MAX_CLIP_BYTES,
  MAX_CLIP_SECONDS,
  MAX_STORED_CLIP_BYTES,
} from '../../../packages/domain/journal-clips.js';
const execute = promisify(execFile);
let busy = false;
export class InvalidClipError extends Error {}
export class ClipBusyError extends Error {}
export async function normalizeClip(input: Buffer) {
  if (!input.length || input.length > MAX_CLIP_BYTES)
    throw new InvalidClipError('Clip tối đa 20 MB.');
  if (busy) throw new ClipBusyError('Đang tối ưu một clip khác. Hãy thử lại sau.');
  busy = true;
  const deadline = Date.now() + 100000;
  let root: string | undefined;
  try {
    root = await mkdtemp(path.join(tmpdir(), 'little-days-clip-'));
    const source = path.join(root, 'input'),
      output = path.join(root, 'clip.mp4'),
      poster = path.join(root, 'poster.png');
    await writeFile(source, input, { flag: 'wx' });
    const { stdout } = await execute(
      mediaBinary('ffprobe'),
      [
        '-v',
        'error',
        '-protocol_whitelist',
        'file,pipe',
        '-format_whitelist',
        'mov,matroska,webm',
        '-show_format',
        '-show_streams',
        '-of',
        'json',
        source,
      ],
      {
        timeout: Math.max(1, Math.min(20000, deadline - Date.now())),
        maxBuffer: 256 * 1024,
        windowsHide: true,
      },
    );
    const info = JSON.parse(stdout),
      video = info.streams?.find(
        (s: any) => s.codec_type === 'video' && !s.disposition?.attached_pic,
      );
    const duration = Number(info.format?.duration);
    if (
      !video ||
      !Number.isFinite(duration) ||
      duration < 1 ||
      duration > MAX_CLIP_SECONDS + 0.05 ||
      !Number.isFinite(video.width) ||
      !Number.isFinite(video.height) ||
      video.width * video.height > 8400000 ||
      video.width <= 0 ||
      video.height <= 0
    )
      throw new InvalidClipError('Chọn video MP4/MOV/WebM từ 1–10 giây, tối đa 4K và 20 MB.');
    await execute(
      mediaBinary('ffmpeg'),
      [
        '-v',
        'error',
        '-nostdin',
        '-threads',
        '1',
        '-filter_threads',
        '1',
        '-protocol_whitelist',
        'file,pipe',
        '-format_whitelist',
        'mov,matroska,webm',
        '-i',
        source,
        '-map',
        '0:' + video.index,
        '-map',
        '0:a:0?',
        '-map_metadata',
        '-1',
        '-sn',
        '-dn',
        '-t',
        '10',
        '-vf',
        "scale=w='min(720,iw)':h='min(720,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
        '-r',
        '24',
        '-c:v',
        'libx264',
        '-threads',
        '1',
        '-preset',
        'ultrafast',
        '-crf',
        '28',
        '-pix_fmt',
        'yuv420p',
        '-maxrate',
        '1600k',
        '-bufsize',
        '3200k',
        '-c:a',
        'aac',
        '-b:a',
        '64k',
        '-movflags',
        '+faststart',
        '-y',
        output,
      ],
      {
        timeout: Math.max(1, Math.min(120000, deadline - Date.now())),
        maxBuffer: 256 * 1024,
        windowsHide: true,
      },
    );
    await execute(
      mediaBinary('ffmpeg'),
      [
        '-v',
        'error',
        '-nostdin',
        '-threads',
        '1',
        '-filter_threads',
        '1',
        '-i',
        output,
        '-frames:v',
        '1',
        '-vf',
        'scale=480:480:force_original_aspect_ratio=decrease',
        '-c:v',
        'png',
        '-y',
        poster,
      ],
      {
        timeout: Math.max(1, Math.min(20000, deadline - Date.now())),
        maxBuffer: 256 * 1024,
        windowsHide: true,
      },
    );
    const bytes = await readFile(output),
      cover = await sharp(await readFile(poster))
        .webp({ quality: 70 })
        .toBuffer();
    if (bytes.length > MAX_STORED_CLIP_BYTES)
      throw new InvalidClipError('Clip sau tối ưu còn quá lớn. Chọn clip ngắn hơn.');
    const { stdout: normalized } = await execute(
      mediaBinary('ffprobe'),
      ['-v', 'error', '-show_streams', '-of', 'json', output],
      {
        timeout: Math.max(1, Math.min(10000, deadline - Date.now())),
        maxBuffer: 256 * 1024,
        windowsHide: true,
      },
    );
    const stream = JSON.parse(normalized).streams.find((s: any) => s.codec_type === 'video');
    const dimensions = await sharp(cover).metadata();
    if (!dimensions.width || !stream?.width || !stream?.height)
      throw new InvalidClipError('Chưa tạo được ảnh bìa clip.');
    return {
      bytes,
      poster: cover,
      width: Number(stream.width),
      height: Number(stream.height),
      duration: Math.min(MAX_CLIP_SECONDS, duration),
    };
  } catch (error) {
    if (error instanceof InvalidClipError) throw error;
    throw new InvalidClipError(
      'Video chưa đọc được hoặc tối ưu quá lâu. Chọn MP4/MOV/WebM 1–10 giây.',
    );
  } finally {
    try {
      if (root) {
        const resolved = path.resolve(root);
        if (
          path.dirname(resolved) !== path.resolve(tmpdir()) ||
          !path.basename(resolved).startsWith('little-days-clip-')
        )
          throw Error('Unsafe clip workspace');
        await rm(resolved, { recursive: true, force: true });
      }
    } finally {
      busy = false;
    }
  }
}
