import { chromium, expect, type BrowserContext } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdir, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import type { JournalEntry } from '../packages/domain/journal.js';

const origin = process.env.SMOKE_UI_ORIGIN!;
if (!origin || new URL(origin).hostname !== '127.0.0.1' || !process.env.AUTH_UI_DATA_DIR)
  throw new Error('Use isolated QA runner with local email fixtures');
const outbox = path.join(process.env.AUTH_UI_DATA_DIR, 'mail');
await mkdir('test-results', { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.BROWSER_EXECUTABLE,
  headless: true,
});
async function register(context: BrowserContext, email: string) {
  await context.request.get(origin + '/api/session');
  const r = await context.request.post(origin + '/api/auth/register', {
    data: { email, password: 'Fixture-password-123!' },
  });
  assert.equal(r.status(), 201);
  const messages = await Promise.all(
    (await readdir(outbox))
      .filter((f) => f.endsWith('.json'))
      .map(async (f) => JSON.parse(await readFile(path.join(outbox, f), 'utf8'))),
  );
  const mail = messages.find((m) => m.to === email && m.subject.includes('Xác minh'));
  assert.ok(mail);
  const token = new URLSearchParams(new URL(mail.text.match(/http[^\s]+/)[0]).hash.slice(1)).get(
    'token',
  );
  assert.ok(token);
  assert.equal(
    (await context.request.post(origin + '/api/auth/verify-email', { data: { token } })).status(),
    201,
  );
}
try {
  for (const mobile of [false, true]) {
    const viewport = mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 };
    const owner = await browser.newContext({ viewport }),
      member = await browser.newContext({ viewport });
    try {
      const suffix = crypto.randomUUID();
      await register(owner, 'space-owner-' + suffix + '@fixture.test');
      await register(member, 'space-member-' + suffix + '@fixture.test');
      const page = await owner.newPage(),
        peer = await member.newPage(),
        errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      peer.on('pageerror', (e) => errors.push(e.message));
      await page.goto(origin + '/timeline');
      await page.getByRole('button', { name: 'Chia sẻ dòng thời gian', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Chia sẻ dòng thời gian', exact: true });
      const title = dialog.getByLabel('Tên không gian mới', { exact: true });
      await title.fill('Nhóm mình và An');
      await dialog.getByRole('button', { name: 'Tạo không gian', exact: true }).click();
      await expect(dialog.getByLabel('Tên không gian', { exact: true })).toHaveValue(
        'Nhóm mình và An',
      );
      const state = await (await owner.request.get(origin + '/api/timeline-sharing')).json();
      const first = state.spaces.find((s: any) => s.title === 'Nhóm mình và An');
      assert.ok(first?.id);
      await dialog.getByLabel('Tên không gian', { exact: true }).fill('Nhóm mình và An 💛');
      await dialog.getByRole('button', { name: 'Lưu tên', exact: true }).click();
      await expect(dialog.getByLabel('Chọn không gian để quản lý')).toHaveValue(first.id);
      await dialog
        .getByLabel('Email người cùng xây dựng')
        .fill('space-member-' + suffix + '@fixture.test');
      await dialog.getByRole('button', { name: 'Mời cùng chỉnh sửa', exact: true }).click();
      await expect(dialog.getByText('Đang chờ chấp nhận', { exact: true })).toBeVisible();
      await dialog.getByText('Tạo thêm không gian', { exact: true }).click();
      await title.fill('Nhóm bạn thân');
      await dialog.getByRole('button', { name: 'Tạo không gian', exact: true }).click();
      await expect(dialog.getByLabel('Tên không gian', { exact: true })).toHaveValue(
        'Nhóm bạn thân',
      );
      await expect(dialog.getByText('Đang chờ chấp nhận', { exact: true })).toHaveCount(0);
      const second = (
        await (await owner.request.get(origin + '/api/timeline-sharing')).json()
      ).spaces.find((s: any) => s.title === 'Nhóm bạn thân');
      const create = async (spaceId: string, title: string) => {
        const response = await owner.request.post(origin + '/api/journal', {
          data: {
            timelineId: spaceId,
            title,
            date: '2026-12-14',
            note: 'Fixture riêng từng không gian',
            kind: 'memory',
            annual: false,
          },
        });
        assert.equal(response.status(), 201);
        return response.json();
      };
      await create(first.id, 'Kỉ niệm của An');
      await create(second.id, 'Kỉ niệm của nhóm bạn');
      await page.screenshot({ path: 'test-results/independent-spaces-manager-' + mobile + '.png' });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await dialog.getByRole('button', { name: 'Xong', exact: true }).click();
      // These fixture milestones were inserted outside the browser session.
      await page.goto(origin + '/timeline');
      await page.getByLabel('Chọn dòng thời gian', { exact: true }).selectOption(second.id);
      await expect(
        page.getByRole('heading', { name: 'Kỉ niệm của nhóm bạn', exact: true }),
      ).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Kỉ niệm của An', exact: true })).toHaveCount(
        0,
      );
      await peer.goto(origin + '/timeline');
      await peer
        .getByRole('button', { name: 'Chia sẻ dòng thời gian', exact: false })
        .first()
        .click();
      const pd = peer.getByRole('dialog', { name: 'Chia sẻ dòng thời gian', exact: true });
      await pd.getByRole('button', { name: /Chấp nhận lời mời/ }).click();
      await expect(pd.getByLabel('Hiện trên lịch của tôi', { exact: true })).toBeChecked();
      await expect(pd.getByLabel('Chọn không gian để quản lý')).toHaveValue(first.id);
      await expect(pd.getByLabel('Tên không gian', { exact: true })).toHaveCount(0);
      await expect(pd.getByLabel('Email người cùng xây dựng')).toHaveCount(0);
      await pd.getByRole('button', { name: 'Xong', exact: true }).click();
      await peer.getByLabel('Chọn dòng thời gian', { exact: true }).selectOption(first.id);
      await expect(
        peer.getByRole('heading', { name: 'Kỉ niệm của An', exact: true }),
      ).toBeVisible();
      await expect(
        peer.getByRole('heading', { name: 'Kỉ niệm của nhóm bạn', exact: true }),
      ).toHaveCount(0);
      await expect(
        peer
          .getByLabel('Chọn dòng thời gian', { exact: true })
          .locator('option')
          .filter({ hasText: 'Nhóm bạn thân' }),
      ).toHaveCount(0);
      await peer.screenshot({
        path: 'test-results/independent-spaces-timeline-' + mobile + '.png',
      });
      assert.deepEqual(errors, []);
    } finally {
      await owner.close();
      await member.close();
    }
  }
  console.log(
    'PASS independent spaces: desktop/mobile create, rename, scoped invites, accept, calendar, switch and isolation',
  );
} finally {
  await browser.close();
}
