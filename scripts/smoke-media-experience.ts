import { chromium, expect } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import sharp from 'sharp';
import { mediaBinary } from '../apps/api/src/audio.js';
import { todayIn } from '../packages/domain/index.js';
const origin = process.env.SMOKE_UI_ORIGIN!;
if (!origin || new URL(origin).hostname !== '127.0.0.1') throw Error('Local QA only');
const root = path.resolve('test-results/media-experience');
await mkdir(root, { recursive: true });
const frame = path.join(root, 'frame.png'),
  video = path.join(root, 'clip.mp4');
await sharp({ create: { width: 960, height: 720, channels: 3, background: '#c7978a' } })
  .png()
  .toFile(frame);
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
    frame,
    '-t',
    '2',
    '-r',
    '24',
    '-c:v',
    'libx264',
    '-threads',
    '1',
    '-pix_fmt',
    'yuv420p',
    '-y',
    video,
  ],
  { windowsHide: true },
);
const browser = await chromium.launch({
  executablePath: process.env.BROWSER_EXECUTABLE,
  headless: true,
});
const report: object[] = [];
try {
  for (const width of [1440, 390, 320]) {
    const context = await browser.newContext({
        viewport: { width, height: width === 320 ? 640 : 900 },
      }),
      page = await context.newPage();
    try {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.route('https://tile.openstreetmap.org/**', (route) =>
        route.fulfill({ contentType: 'image/png', path: frame }),
      );
      await page.goto(origin + '/today', { waitUntil: 'domcontentloaded', timeout: 60000 });
      await expect(
        page.getByRole('heading', { name: 'Hôm nay của bạn', exact: true }),
      ).toBeVisible();
      await page.getByRole('button', { name: 'Thêm dấu mốc', exact: true }).first().click();
      const dialog = page.getByRole('dialog', { name: 'Thêm dấu mốc', exact: true });
      await dialog.getByLabel('Tên dấu mốc', { exact: true }).fill('Một buổi chiều có chuyển động');
      await dialog.getByLabel('Ảnh dấu mốc', { exact: true }).setInputFiles([frame, frame, frame]);
      await dialog.getByLabel('Clip dấu mốc', { exact: true }).setInputFiles(video);
      await dialog.getByRole('button', { name: 'Lưu dấu mốc', exact: true }).click();
      await expect(dialog).not.toBeVisible({ timeout: 60000 });
      const card = page
        .locator('.journal-entry')
        .filter({ has: page.getByText('Một buổi chiều có chuyển động', { exact: true }) })
        .first();
      // Find via the media component so layout wrappers remain free to evolve.
      const tiles = page.locator('.journal-media').first();
      await tiles.scrollIntoViewIfNeeded();
      await expect(tiles.locator('.journal-photo-button')).toHaveCount(3);
      await expect(tiles.locator('video')).toHaveCount(1);
      await tiles.locator('video').scrollIntoViewIfNeeded();
      await expect
        .poll(() => tiles.locator('video').evaluate((v) => (v as HTMLVideoElement).muted))
        .toBe(true);
      await expect
        .poll(() => tiles.locator('video').evaluate((v) => !(v as HTMLVideoElement).paused))
        .toBe(true);
      await tiles.getByRole('button', { name: 'Tạm dừng clip', exact: true }).click();
      await expect
        .poll(() => tiles.locator('video').evaluate((v) => (v as HTMLVideoElement).paused))
        .toBe(true);
      await tiles.getByRole('button', { name: 'Tiếp tục phát clip', exact: true }).click();
      await expect
        .poll(() => tiles.locator('video').evaluate((v) => !(v as HTMLVideoElement).paused))
        .toBe(true);
      const requests: string[] = [];
      page.on('request', (r) => {
        if (r.url().includes('/assets/')) requests.push(r.url());
      });
      await tiles.locator('.journal-photo-button').first().click();
      const lightbox = page.getByRole('dialog', { name: 'Xem ảnh kỉ niệm', exact: true });
      await expect(lightbox).toBeVisible();
      await expect
        .poll(() => tiles.locator('video').evaluate((v) => (v as HTMLVideoElement).paused))
        .toBe(true);
      await expect(
        lightbox.locator('.lightbox-image.is-current > img:not(.lightbox-placeholder)'),
      ).toBeVisible();
      await expect
        .poll(() => requests.filter((u) => u.endsWith('?preview=1')).length)
        .toBeGreaterThanOrEqual(2);
      const displayImages = lightbox.locator('.lightbox-image');
      assert.ok((await displayImages.count()) <= 3);
      await lightbox.getByRole('button', { name: 'Ảnh sau', exact: true }).click();
      await expect(
        lightbox.locator('.lightbox-image.is-current > img:not(.lightbox-placeholder)'),
      ).toBeVisible();
      assert.ok(
        requests.every((u) => u.includes('?preview=1') || u.includes('?thumbnail=1')),
        'Popup must not fetch originals automatically',
      );
      assert.ok(
        await lightbox.evaluate(
          (n) => n.scrollHeight <= n.clientHeight + 1 && n.scrollWidth <= n.clientWidth + 1,
        ),
        'Lightbox must fit the viewport',
      );
      await page.screenshot({ path: path.join(root, 'lightbox-' + width + '.png') });
      await lightbox.getByRole('button', { name: 'Xem ảnh gốc', exact: true }).click();
      await expect.poll(() => requests.filter((u) => !u.includes('?')).length).toBe(1);
      await lightbox.getByRole('button', { name: 'Ảnh sau', exact: true }).click();
      await expect(
        lightbox.getByRole('button', { name: 'Xem ảnh gốc', exact: true }),
      ).toBeVisible();
      assert.equal(
        requests.filter((u) => !u.includes('?')).length,
        1,
        'Original toggle belongs only to the chosen image',
      );
      await lightbox.getByRole('button', { name: 'Đóng ảnh', exact: true }).click();
      await tiles.getByRole('button', { name: 'Mở clip', exact: true }).click();
      await expect(lightbox.locator('video')).toBeVisible();
      const src = await lightbox.locator('video').getAttribute('src');
      assert.ok(src);
      const range = await context.request.get(origin + src, { headers: { Range: 'bytes=0-63' } });
      assert.equal(range.status(), 206);
      assert.equal((await range.body()).length, 64);
      assert.match(range.headers()['content-range'], /^bytes 0-63\//);
      const invalid = await context.request.get(origin + src, {
        headers: { Range: 'bytes=999999999-' },
      });
      assert.equal(invalid.status(), 416);
      const outsider = await browser.newContext();
      try {
        await outsider.request.get(origin + '/api/session');
        assert.equal((await outsider.request.get(origin + src)).status(), 404);
      } finally {
        await outsider.close();
      }
      await lightbox.getByRole('button', { name: 'Đóng ảnh', exact: true }).click();
      await tiles.locator('video').scrollIntoViewIfNeeded();
      await expect
        .poll(() => tiles.locator('video').evaluate((v) => !(v as HTMLVideoElement).paused))
        .toBe(true);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await expect
        .poll(() => tiles.locator('video').evaluate((v) => (v as HTMLVideoElement).paused))
        .toBe(true);
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
        'No page horizontal overflow',
      );
      await page.screenshot({ path: path.join(root, 'card-' + width + '.png') });
      for (const name of ['Lịch của mình', 'Dòng thời gian']) {
        await page
          .getByRole('button', { name: new RegExp('^' + name) })
          .first()
          .click();
        const gallery = page.locator('.journal-media:visible').first();
        await gallery.scrollIntoViewIfNeeded();
        await expect(gallery.locator('.journal-photo-button')).toHaveCount(3);
        const style = await gallery
          .locator('.journal-photos img')
          .first()
          .evaluate((n) => {
            const s = getComputedStyle(n);
            return {
              fit: s.objectFit,
              position: s.objectPosition,
              border: s.borderTopWidth,
              padding: s.paddingTop,
            };
          });
        assert.deepEqual(style, {
          fit: 'cover',
          position: '50% 50%',
          border: '0px',
          padding: '0px',
        });
        assert.equal(
          await gallery.locator('.journal-photos').evaluate((n) => getComputedStyle(n).paddingTop),
          '0px',
        );
        await page.screenshot({
          path: path.join(
            root,
            (name === 'Lịch của mình' ? 'calendar-' : 'timeline-') + width + '.png',
          ),
        });
      }
      const one = await context.request.post(origin + '/api/journal', {
        data: {
          title: 'Một ảnh ở chính giữa',
          date: todayIn('Asia/Ho_Chi_Minh'),
          note: '',
          kind: 'memory',
          annual: false,
        },
      });
      assert.equal(one.status(), 201);
      const single = await one.json();
      const portrait = await sharp(
        Buffer.from(
          '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="1200"><rect width="600" height="1200" fill="#e7bfc7"/><rect y="420" width="600" height="360" fill="#538f9c"/><circle cx="300" cy="600" r="115" fill="#f7ddac"/><text x="300" y="615" text-anchor="middle" font-size="48" fill="#305960">CENTER</text></svg>',
        ),
      )
        .png()
        .toBuffer();
      assert.equal(
        (
          await context.request.post(origin + '/api/journal/' + single.id + '/assets', {
            multipart: { file: { name: 'portrait.png', mimeType: 'image/png', buffer: portrait } },
          })
        ).status(),
        201,
      );
      await page.goto(origin + '/calendar?date=' + todayIn('Asia/Ho_Chi_Minh'), {
        waitUntil: 'domcontentloaded',
        timeout: 60000,
      });
      const singleCard = page
        .locator('.journal-entry')
        .filter({ has: page.getByRole('heading', { name: 'Một ảnh ở chính giữa', exact: true }) });
      const singleGallery = singleCard.locator('.journal-photos'),
        singleButton = singleGallery.locator('button');
      await expect(singleButton).toHaveCount(1);
      await singleButton.scrollIntoViewIfNeeded();
      const bounds = await singleGallery.boundingBox(),
        tile = await singleButton.boundingBox();
      assert.ok(
        bounds && tile && Math.abs(bounds.width - tile.width) <= 1 && tile.height >= 100,
        'One photo fills the gallery width, without an empty second column',
      );
      await expect(singleButton.locator('img')).toHaveCSS('object-position', '50% 50%');
      await expect(singleButton.locator('img')).toHaveCSS('border-top-width', '0px');
      await page.screenshot({ path: path.join(root, 'calendar-single-' + width + '.png') });
      assert.deepEqual(errors, []);
      report.push({
        width,
        range: 206,
        automaticOriginals: 0,
        previewRequests: requests.filter((u) => u.endsWith('?preview=1')).length,
        passed: true,
      });
    } catch (e) {
      await page.screenshot({ path: path.join(root, 'failed-' + width + '.png') });
      console.log(
        await page.locator('video').evaluateAll((vs) =>
          vs.map((v) => ({
            src: v.getAttribute('src'),
            error: v.error?.message,
            paused: v.paused,
            ready: v.readyState,
            bounds: v.getBoundingClientRect().toJSON(),
          })),
        ),
      );
      throw e;
    } finally {
      await context.close();
    }
  }
  await writeFile(path.join(root, 'report.json'), JSON.stringify(report, null, 2));
  console.log('Media experience passed', JSON.stringify(report));
} finally {
  await browser.close();
}
