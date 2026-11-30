import { test, expect } from '@playwright/test';
import sharp from 'sharp';
import fs from 'node:fs/promises';
import { unzipSync, zipSync } from 'fflate';

test('离线录音、后台结束、草稿刷新、备份跨设备恢复和损坏拒绝', async ({ page, browser }) => {
  const requests: string[] = [],
    errors: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/api/')) requests.push(r.url());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await expect(page.getByRole('button', { name: '随手记一页' })).toBeVisible();
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'onLine', { get: () => false, configurable: true });
    window.dispatchEvent(new Event('offline'));
  });
  await page.getByRole('button', { name: '随手记一页' }).click();
  await page.getByLabel('摘抄 1', { exact: true }).fill('不联网，也能留住今天。');
  await page.getByLabel('阅读日期').fill('2026-08-01');
  await page.getByLabel('此刻的感受', { exact: true }).fill('这份日记只保存在我的手机。');
  await page.getByRole('button', { name: '录一段声音' }).click();
  await page.getByRole('button', { name: '开始录音', exact: true }).click();
  await expect(page.locator('.record-time')).not.toHaveText('00:00');
  await page.getByRole('button', { name: '暂停', exact: true }).click();
  await page.getByRole('button', { name: '继续', exact: true }).click();
  await page.evaluate(() => window.dispatchEvent(new Event('journal-background')));
  await expect(page.locator('audio')).toHaveCount(1);

  const png = await sharp({
    create: { width: 240, height: 180, channels: 3, background: '#9aa98a' },
  })
    .png()
    .toBuffer();
  await page.locator('.editor-paper').evaluate((element, bytes) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array(bytes)], 'pasted.png', { type: 'image/png' }));
    element.dispatchEvent(
      new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: transfer }),
    );
  }, Array.from(png));
  await expect(page.getByRole('status')).toContainText('本机草稿已保留');
  await page.reload();
  await expect(page.getByLabel('摘抄 1', { exact: true })).toHaveValue('不联网，也能留住今天。');
  await expect(page.locator('audio')).toHaveCount(1);
  await expect(page.locator('.image-grid img')).toHaveCount(1);
  await page.getByRole('button', { name: '保存这一页', exact: true }).click();
  await expect(page).toHaveURL(/\/entries\/[a-f0-9-]+$/);
  const entryUrl = page.url();
  await expect(page.locator('audio')).toHaveJSProperty('readyState', 4);
  await page.locator('audio').evaluate((a: HTMLAudioElement) => a.play());
  await expect(page.locator('audio')).toHaveJSProperty('paused', false);

  await page.getByRole('button', { name: '设置与备份', exact: true }).click();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出完整备份' }).click();
  const download = await downloadPromise,
    backup = await fs.readFile((await download.path())!);
  const files = unzipSync(backup);
  expect(Object.keys(files).filter((k) => k.startsWith('media/'))).toHaveLength(2);

  const context = await browser.newContext({ viewport: { width: 390, height: 844 } }),
    second = await context.newPage();
  await second.goto('/');
  await second.getByRole('button', { name: '设置与备份', exact: true }).click();
  await second
    .locator('input[accept=".zip,application/zip"]')
    .setInputFiles({ name: 'backup.zip', mimeType: 'application/zip', buffer: backup });
  await expect(second.getByRole('heading', { name: '恢复这份日记备份' })).toBeVisible();
  await second.getByRole('button', { name: '确认替换并恢复' }).click();
  await expect(second).toHaveURL('http://127.0.0.1:4188/');
  await expect(second.getByText('不联网，也能留住今天。').first()).toBeVisible();
  await second.goto(entryUrl);
  await expect(second.getByText('不联网，也能留住今天。')).toBeVisible();
  await expect(second.locator('audio')).toHaveJSProperty('readyState', 4);
  await expect(second.locator('.image-grid img')).toHaveJSProperty('naturalWidth', 240);
  await second.locator('audio').evaluate((a: HTMLAudioElement) => a.play());
  await expect(second.locator('audio')).toHaveJSProperty('paused', false);

  await second.getByRole('button', { name: '设置与备份', exact: true }).click();
  const mediaKey = Object.keys(files).find((k) => k.startsWith('media/'))!;
  files[mediaKey][0] ^= 255;
  await second
    .locator('input[accept=".zip,application/zip"]')
    .setInputFiles({
      name: 'damaged.zip',
      mimeType: 'application/zip',
      buffer: Buffer.from(zipSync(files)),
    });
  await expect(second.getByRole('alert')).toContainText('校验失败');
  await second.getByRole('button', { name: '关闭', exact: true }).click();
  await expect(second.getByText('不联网，也能留住今天。')).toBeVisible();
  expect(requests).toEqual([]);
  expect(errors).toEqual([]);
  await context.close();
});

test('空日记校验、仅摘抄、同日多条及本地删除', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '随手记一页' }).click();
  await page.getByRole('button', { name: '保存这一页', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('留下一点');
  await page.getByLabel('摘抄 1', { exact: true }).fill('第一句。');
  await page.getByRole('button', { name: '保存这一页', exact: true }).click();
  await expect(page).toHaveURL(/\/entries\/[a-f0-9-]+$/);
  const first = page.url();
  await page.getByRole('link', { name: '今日', exact: true }).click();
  await page.getByRole('button', { name: '随手记一页' }).click();
  await expect(page.getByLabel('摘抄 1', { exact: true })).toHaveValue('');
  await page.getByLabel('此刻的感受', { exact: true }).fill('同一天的第二次阅读。');
  await page.getByRole('button', { name: '保存这一页', exact: true }).click();
  await expect(page).toHaveURL(/\/entries\/[a-f0-9-]+$/);
  expect(page.url()).not.toBe(first);
  await page.goto(first);
  await expect(page.getByText('第一句。')).toBeVisible();
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: '删除日记' }).click();
  await expect(page).toHaveURL(/\/shelf\/[a-f0-9-]+$/);
  await expect(page.getByText('同一天的第二次阅读。')).toBeVisible();
  await expect(page.getByText('第一句。')).toHaveCount(0);
});

test('V2 核心验收：单页录制 6 段声音、录音下方文字与译文、单段下载、导出 Markdown、回望筛选同步与删除主题', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  // Mock free translation endpoint so E2E is deterministic even without external network
  await page.route('https://api.mymemory.translated.net/**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        responseStatus: 200,
        responseData: { translatedText: 'The quiet river carries every echo.' },
      }),
    });
  });

  await page.goto('/shelf');
  await page.getByRole('button', { name: '添加阅读主题' }).click();
  await page.getByPlaceholder('书名、文章，或「让我停下来的句子」').fill('瓦尔登湖');
  await page.getByRole('button', { name: '放进我的书架' }).click();
  await page.getByRole('link', { name: /瓦尔登湖/ }).click();
  await page.getByRole('link', { name: '写今天的日记' }).click();

  // Record 6 consecutive audio clips in a single page (proving the 5-clip limit bug is fixed)
  for (let i = 1; i <= 6; i++) {
    await page.getByRole('button', { name: '录一段声音' }).click();
    await page.getByRole('button', { name: '开始录音', exact: true }).click();
    await expect(page.locator('.record-time')).not.toHaveText('00:00');
    await page.getByRole('button', { name: '结束并保留', exact: true }).click();
    await expect(page.locator('.audio-attachments audio')).toHaveCount(i);
  }
  await expect(page.getByText('已录 6 / 50 段')).toBeVisible();

  // Add transcript and run one-click translation under the first recording
  const firstCard = page.locator('.audio-attachments .audio-card').first();
  await firstCard.getByRole('button', { name: '手动补充' }).click();
  await firstCard.getByLabel('语音文字（原文）').fill('安静的河水载着每一段回声。');
  await firstCard.getByRole('button', { name: '保存文字' }).click();
  await expect(firstCard.getByText('安静的河水载着每一段回声。')).toBeVisible();

  await firstCard.getByRole('button', { name: '一键翻译' }).click();
  await expect(firstCard.getByText('The quiet river carries every echo.')).toBeVisible();

  // Save the entry and verify ALL 6 recordings + transcript + translation appear on EntryPage
  await page.getByRole('button', { name: '保存这一页', exact: true }).click();
  await expect(page).toHaveURL(/\/entries\/[a-f0-9-]+$/);
  await expect(page.locator('article.entry-card audio')).toHaveCount(6);
  await expect(page.getByText('安静的河水载着每一段回声。')).toBeVisible();
  await expect(page.getByText('The quiet river carries every echo.')).toBeVisible();

  // Test single audio download
  const audioDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: '下载这段音频' }).first().click();
  const downloadedAudio = await audioDownload;
  expect(downloadedAudio.suggestedFilename()).toMatch(/\.(webm|m4a|ogg|mp3|wav)$/i);

  // Back to collection: export Markdown & verify contents
  await page.getByRole('link', { name: '回到阅读主题' }).click();
  const mdDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出 Markdown' }).click();
  const mdFile = await mdDownload;
  const mdText = await fs.readFile((await mdFile.path())!, 'utf-8');
  expect(mdText).toContain('# 瓦尔登湖');
  expect(mdText).toContain('安静的河水载着每一段回声。');
  expect(mdText).toContain('The quiet river carries every echo.');

  // Verify Revisit URL filter sync bug fix
  await page.getByRole('link', { name: '回望这段阅读' }).click();
  await expect(page).toHaveURL(/\/revisit\?collection=/);
  await expect(page.getByLabel('筛选阅读主题')).not.toHaveValue('');
  await page.getByRole('link', { name: '回望', exact: true }).click();
  await expect(page).toHaveURL(/\/revisit$/);
  await expect(page.getByLabel('筛选阅读主题')).toHaveValue('');

  // Verify blank editor does NOT create a sticky empty draft
  await page.goto('/shelf');
  await page.getByRole('link', { name: /瓦尔登湖/ }).click();
  await page.getByRole('link', { name: '写今天的日记' }).click();
  await page.waitForTimeout(1200);
  await expect(page.getByRole('status')).toContainText('内容仅你可见');
  await page.getByRole('link', { name: /瓦尔登湖/ }).click();

  // Test deleting the collection
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: '删除主题' }).click();
  await expect(page).toHaveURL(/\/shelf$/);
  await expect(page.getByText('瓦尔登湖')).toHaveCount(0);
  expect(errors).toEqual([]);
});
