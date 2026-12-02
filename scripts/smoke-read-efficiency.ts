import { chromium, expect, type BrowserContext } from '@playwright/test';
import assert from 'node:assert/strict';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { todayIn } from '../packages/domain/index.js';
const origin = process.env.SMOKE_UI_ORIGIN!,
  root = process.env.AUTH_UI_DATA_DIR!;
if (
  !origin ||
  new URL(origin).hostname !== '127.0.0.1' ||
  !root ||
  !path.resolve(root).startsWith(path.resolve('test-results') + path.sep)
)
  throw Error('Isolated fixture only');
const baseline = process.env.QA_READ_BASELINE === '1';
const browser = await chromium.launch({
  executablePath: process.env.BROWSER_EXECUTABLE,
  headless: true,
});
const reports: object[] = [];
async function account(context: BrowserContext) {
  const email = crypto.randomUUID() + '@fixture.test';
  await context.request.get(origin + '/api/session');
  assert.equal(
    (
      await context.request.post(origin + '/api/auth/register', {
        data: { email, password: 'Fixture-password-123!' },
      })
    ).status(),
    201,
  );
  let token = '';
  for (const file of await readdir(path.join(root, 'mail'))) {
    const mail = JSON.parse(await readFile(path.join(root, 'mail', file), 'utf8'));
    if (mail.to === email)
      token =
        new URLSearchParams(new URL(mail.text.match(/http[^\s]+/)[0]).hash.slice(1)).get('token') ||
        '';
  }
  assert.equal(
    (await context.request.post(origin + '/api/auth/verify-email', { data: { token } })).status(),
    201,
  );
  return { email, ...(await (await context.request.get(origin + '/api/session')).json()) };
}
try {
  for (const width of [1440, 390]) {
    const context = await browser.newContext({
        viewport: { width, height: 900 },
        timezoneId: 'Asia/Ho_Chi_Minh',
      }),
      other = await browser.newContext();
    try {
      const a = await account(context),
        b = await account(other);
      const grant = await (
        await context.request.post(origin + '/api/timeline-sharing', { data: { email: b.email } })
      ).json();
      assert.equal(
        (
          await other.request.patch(origin + '/api/timeline-sharing/' + grant.id, {
            data: { expectedRevision: 0, action: 'accept' },
          })
        ).status(),
        200,
      );
      for (const [title, latitude, longitude] of [
        ['London fixture', 51.5074, -0.1278],
        ['Tokyo fixture', 35.6762, 139.6503],
        ['Fiji fixture', -17.7134, 178.065],
        ['Samoa fixture', -13.759, -172.1046],
      ] as const) {
        assert.equal(
          (
            await context.request.post(origin + '/api/journal', {
              data: {
                title,
                date: todayIn('Asia/Ho_Chi_Minh'),
                kind: 'memory',
                annual: false,
                note: '',
                visibility: 'shared',
                location: { label: title, latitude, longitude },
              },
            })
          ).status(),
          201,
        );
      }
      const page = await context.newPage(),
        counts: Record<string, number> = {},
        errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.route('https://tile.openstreetmap.org/**', (r) =>
        r.fulfill({
          status: 200,
          contentType: 'image/png',
          body: Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=',
            'base64',
          ),
        }),
      );
      page.on('request', (r) => {
        const p = new URL(r.url());
        if (r.method() === 'GET' && p.pathname.startsWith('/api/')) {
          const key = p.pathname + (p.pathname === '/api/albums' ? p.search : '');
          counts[key] = (counts[key] || 0) + 1;
        }
      });
      const start = performance.now();
      await page.goto(origin + '/');
      await expect(page).toHaveURL(/\/today$/);
      await expect(page.getByText('Samoa fixture', { exact: true }).first()).toBeVisible();
      await expect(page.locator('.weekly-recap .week-tape')).toBeVisible({ timeout: 15000 });
      await page.waitForLoadState('networkidle');
      const initial = { ...counts },
        readyMs = Math.round(performance.now() - start);
      await page.getByRole('button', { name: 'Thêm dấu mốc', exact: true }).click();
      await expect(page.getByRole('dialog', { name: 'Thêm dấu mốc', exact: true })).toBeVisible();
      await page.getByRole('button', { name: 'Đóng dấu mốc', exact: true }).click();
      await page.waitForLoadState('networkidle');
      const popup = { ...counts };
      if (!baseline) {
        assert.equal(initial['/api/journal'], 1, 'root redirect mounts dashboard once');
        assert.equal(initial['/api/albums?summary=1'], 1);
        assert.ok((initial['/api/timeline-sharing'] || 0) <= 1);
        assert.ok(
          (initial['/api/journal-state'] || 0) <= 2,
          'dashboard and recap each validate access without duplicate waves',
        );
        assert.deepEqual(
          popup,
          initial,
          'opening/closing a local form must not refetch dashboard metadata',
        );
      }
      await page.getByRole('button', { name: 'Dòng thời gian', exact: true }).click();
      await expect(page.locator('.timeline-map-panel .leaflet-container')).toBeVisible();
      await page.getByRole('button', { name: 'Mở rộng bản đồ', exact: true }).click();
      const map = page.getByRole('dialog', { name: 'Bản đồ kỉ niệm', exact: true });
      if (!baseline)
        await expect(
          map.getByRole('tab', { name: 'Bản đồ địa điểm', exact: true }),
        ).toHaveAttribute('aria-selected', 'true');
      await map.getByRole('tab', { name: 'Bản đồ địa điểm', exact: true }).click();
      await expect(map.locator('.memory-photo-pin')).toHaveCount(4);
      if (!baseline) {
        const zoom = map.getByLabel('Mức thu phóng', { exact: true });
        for (let i = Number(await zoom.textContent()); i > 0; i--)
          await map.getByRole('button', { name: 'Thu nhỏ bản đồ', exact: true }).click();
        await map.locator('.memory-map').focus();
        for (let i = 0; i < 12; i++) await page.keyboard.press('ArrowRight');
        await expect
          .poll(async () =>
            map.locator('.memory-map').evaluate((e) => {
              const box = e.getBoundingClientRect();
              return [...e.querySelectorAll('.memory-photo-pin')].every((marker) => {
                const p = marker.getBoundingClientRect();
                return p.x + p.width / 2 >= box.left - 2 && p.x + p.width / 2 <= box.right + 2;
              });
            }),
          )
          .toBe(true);
        await map.getByRole('button', { name: 'Xem toàn bộ vị trí', exact: true }).click();
        const row = await map.locator('.world-map-search').evaluate((e) => {
          const icon = e.querySelector('svg')!.getBoundingClientRect(),
            input = e.querySelector('input')!.getBoundingClientRect();
          return { iconY: icon.y + icon.height / 2, inputY: input.y + input.height / 2 };
        });
        assert.ok(Math.abs(row.iconY - row.inputY) < 3, 'search icon and input stay on one row');
      }
      const marker = map.locator('.memory-photo-pin[title="London fixture"]');
      await marker.click();
      await expect(map.locator('.leaflet-popup-content')).toContainText('London fixture');
      if (!baseline) {
        const london = map.locator('.world-map-place').filter({ hasText: 'London fixture' });
        const centered = () =>
          marker.evaluate((e) => {
            const point = e.getBoundingClientRect(),
              box = e.closest('.memory-map')!.getBoundingClientRect();
            return Math.abs(point.x + point.width / 2 - (box.x + box.width / 2));
          });
        await london.click();
        await expect.poll(centered).toBeLessThan(3);
        await map.locator('.memory-map').focus();
        await page.keyboard.press('ArrowRight');
        await expect.poll(centered).toBeGreaterThan(20);
        await london.click();
        await expect.poll(centered).toBeLessThan(3);
        await map.getByRole('button', { name: 'Xem toàn bộ vị trí', exact: true }).click();
      }
      assert.ok(
        await map.evaluate((e) => e.scrollHeight <= e.clientHeight + 2),
        'map dialog itself stays within viewport',
      );
      await page.screenshot({ path: `test-results/read-map-${width}.png` });
      if (!baseline) {
        await map.getByRole('tab', { name: 'Dấu chân Việt Nam', exact: true }).click();
        await map.locator('.vietnam-svg-map > path[aria-label="Hà Nội"]').click();
        await map.getByRole('button', { name: 'Thêm kỉ niệm tại Hà Nội', exact: true }).click();
        const form = page.getByRole('dialog', { name: 'Thêm dấu mốc', exact: true });
        await expect(form.getByText(/tâm khu vực chưa được lưu/)).toBeVisible();
        await expect(form.getByRole('button', { name: 'Bỏ địa điểm', exact: true })).toHaveCount(0);
        await form.getByLabel('Tên dấu mốc', { exact: true }).fill('Chưa chọn ghim fixture');
        await form.getByRole('button', { name: 'Lưu dấu mốc', exact: true }).click();
        await expect(form).not.toBeVisible();
        const entries = await (await context.request.get(origin + '/api/journal')).json();
        assert.ok(
          !entries.find((e: any) => e.title === 'Chưa chọn ghim fixture').location,
          'province center is a viewport hint, never an automatically saved location',
        );
        // An older API ignores the hydration query and returns fingerprints only.
        // The new frontend must retain its single, permission-checked fallback.
        await page.route('**/api/journal-state?sharing=1', async (route) => {
          const response = await route.fetch();
          const value = await response.json();
          delete value.sharing;
          await route.fulfill({ response, json: value });
        });
        const previous = counts['/api/timeline-sharing'] || 0;
        await page.reload();
        await expect(page.locator('.timeline-map-panel .leaflet-container')).toBeVisible();
        await page.waitForLoadState('networkidle');
        assert.equal((counts['/api/timeline-sharing'] || 0) - previous, 1);
      }
      reports.push({
        width,
        initial,
        popup,
        readyMs,
        baseline,
        limits:
          'Local isolated HTTP/tile/mail fixture. Excludes production network, Render cold start and Cloudinary.',
      });
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
      await other.close();
    }
  }
} finally {
  await browser.close();
}
await writeFile(
  `test-results/read-efficiency-${baseline ? 'before' : 'after'}.json`,
  JSON.stringify(reports, null, 2),
);
console.log(
  'PASS read efficiency: root bootstrap, popup request counts and global map at desktop/mobile.',
);
