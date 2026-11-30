import sharp from 'sharp';
import { test, expect } from '@playwright/test';
test('完整阅读日记、草稿刷新、跨设备回听和回望', async ({ page, browser }) => {
  const username = 'reader_' + Date.now();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await page.getByRole('button', { name: '第一次来？创建账号' }).click();
  await page.getByLabel('用户名', { exact: true }).fill(username);
  await page.getByLabel('密码', { exact: true }).fill('testing-password-123');
  await page.getByRole('button', { name: '创建我的日记' }).click();
  await expect(page.locator('.recovery-code')).toBeVisible();
  await page.getByRole('button', { name: '我已妥善保存，进入日记' }).click();
  await expect(page.getByText('让喜欢的文字，')).toBeVisible();
  await page.getByRole('link', { name: '我的书架', exact: true }).click();
  await page.getByRole('button', { name: '添加阅读主题', exact: true }).click();
  await page.getByLabel('给它一个名字').fill('日常里的小小发现');
  await page.getByLabel('这是什么').selectOption('quotes');
  await page.getByRole('button', { name: '放进我的书架' }).click();
  await page.getByRole('heading', { name: '日常里的小小发现' }).click();
  await page.getByRole('link', { name: '写今天的日记' }).click();
  await page.getByLabel('摘抄 1', { exact: true }).fill('慢慢来，也是一种抵达。');
  await page
    .getByLabel('此刻的感受', { exact: true })
    .fill('今天读出这句话的时候，比上次更从容了一点。');
  await expect(page.getByRole('status')).toContainText('本机草稿已保留');
  await page.reload();
  await expect(page.getByLabel('摘抄 1', { exact: true })).toHaveValue('慢慢来，也是一种抵达。');
  const png = await sharp({
    create: { width: 320, height: 240, channels: 3, background: '#b4bea1' },
  })
    .png()
    .toBuffer();
  await page
    .locator('input[type=file][accept^="image"]')
    .setInputFiles({ name: 'memory.png', mimeType: 'image/png', buffer: png });
  const wav = Buffer.alloc(16044);
  wav.write('RIFF');
  wav.writeUInt32LE(16036, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(16000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(16000, 40);
  await page
    .locator('input[type=file][accept^="audio"]')
    .setInputFiles({ name: 'voice.wav', mimeType: 'audio/wav', buffer: wav });
  await page.getByRole('button', { name: '保存这一页', exact: true }).click();
  await expect(page).toHaveURL(/\/entries\/[a-f0-9-]+$/);
  await expect(page.getByText('慢慢来，也是一种抵达。')).toBeVisible();
  await expect(page.locator('audio')).toHaveCount(1);
  await expect(page.locator('.image-grid img')).toHaveCount(1);
  const url = page.url();
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const phone = await context.newPage();
  await phone.goto('/');
  await phone.getByLabel('用户名', { exact: true }).fill(username);
  await phone.getByLabel('密码', { exact: true }).fill('testing-password-123');
  await phone.getByRole('button', { name: '走进我的日记' }).click();
  await expect(phone.locator('.sidebar')).toBeVisible();
  await phone.goto(url);
  await expect(phone.getByText('今天读出这句话的时候，比上次更从容了一点。')).toBeVisible();
  await expect(phone.locator('audio')).toHaveJSProperty('readyState', 4);
  await phone.locator('audio').evaluate((a: HTMLAudioElement) => a.play());
  await expect(phone.locator('audio')).toHaveJSProperty('paused', false);
  await phone.screenshot({ path: '../../work/mobile-entry.png', fullPage: true });
  await page.getByRole('link', { name: '回望', exact: true }).click();
  await expect(page.getByRole('heading', { name: '回望', exact: true })).toBeVisible();
  await expect(page.getByText('慢慢来，也是一种抵达。')).toBeVisible();
  expect(errors).toEqual([]);
  await context.close();
});
test('拒绝麦克风权限时保留编辑能力，断网重试不重复创建', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '第一次来？创建账号' }).click();
  await page.getByLabel('用户名', { exact: true }).fill('offline_' + Date.now());
  await page.getByLabel('密码', { exact: true }).fill('testing-password-123');
  await page.getByRole('button', { name: '创建我的日记' }).click();
  await page.getByRole('button', { name: '我已妥善保存，进入日记' }).click();
  await page.getByRole('button', { name: '随手记一页' }).click();
  await page.getByLabel('摘抄 1', { exact: true }).fill('草稿不会随断网消失。');
  await page.addInitScript(() => {
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      value: async () => {
        throw new DOMException('denied', 'NotAllowedError');
      },
    });
  });
  await page.reload();
  await page.getByRole('button', { name: '录一段声音' }).click();
  await page.getByRole('button', { name: '开始录音', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('麦克风权限未开启');
  await page.getByRole('button', { name: '关闭', exact: true }).click();
  await page.route('**/api/entries/*', (route) =>
    route.request().method() === 'PUT' ? route.abort() : route.continue(),
  );
  await page.getByRole('button', { name: '保存这一页', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('网络暂时不可用');
  await page.unroute('**/api/entries/*');
  await page.getByRole('button', { name: '保存这一页', exact: true }).click();
  await expect(page).toHaveURL(/\/entries\/[a-f0-9-]+$/);
  await expect(page.getByText('草稿不会随断网消失。')).toBeVisible();
});

test('浏览器真实录音编码、暂停继续、离开保护、图片粘贴和上传回放', async ({ page }) => {
  await page.context().grantPermissions(['microphone']);
  await page.goto('/');
  await page.getByRole('button', { name: '第一次来？创建账号' }).click();
  await page.getByLabel('用户名', { exact: true }).fill('voice_' + Date.now());
  await page.getByLabel('密码', { exact: true }).fill('testing-password-123');
  await page.getByRole('button', { name: '创建我的日记' }).click();
  await page.getByRole('button', { name: '我已妥善保存，进入日记' }).click();
  await page.getByRole('button', { name: '随手记一页' }).click();
  await expect(page).toHaveURL(/\/write\/[a-f0-9-]+$/);
  const editUrl = page.url();
  await page.getByRole('button', { name: '录一段声音' }).click();
  await page.getByRole('button', { name: '开始录音', exact: true }).click();
  await expect(page.locator('.record-time')).not.toHaveText('00:00');
  await page.evaluate(() => history.back());
  await expect(page).toHaveURL(editUrl);
  await page.getByRole('button', { name: '暂停', exact: true }).click();
  await expect(page.getByText('暂停一下，也很好。')).toBeVisible();
  await page.getByRole('button', { name: '继续', exact: true }).click();
  await page.getByRole('button', { name: '结束并保留' }).click();
  await expect(page.locator('.audio-attachments audio')).toHaveCount(1);
  const png = await sharp({
    create: { width: 400, height: 260, channels: 3, background: '#9aa98a' },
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
  await expect(page.locator('.image-grid img')).toHaveCount(1);
  await page.getByRole('button', { name: '保存这一页', exact: true }).click();
  await expect(page).toHaveURL(/\/entries\/[a-f0-9-]+$/);
  await expect(page.locator('audio')).toHaveJSProperty('readyState', 4);
  await page.locator('audio').evaluate((a: HTMLAudioElement) => a.play());
  await expect(page.locator('audio')).toHaveJSProperty('paused', false);
});

test('浏览器存储不可用时仍可保存云端', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '第一次来？创建账号' }).click();
  await page.getByLabel('用户名', { exact: true }).fill('storage_' + Date.now());
  await page.getByLabel('密码', { exact: true }).fill('testing-password-123');
  await page.getByRole('button', { name: '创建我的日记' }).click();
  await page.getByRole('button', { name: '我已妥善保存，进入日记' }).click();
  await page.addInitScript(() =>
    Object.defineProperty(window, 'indexedDB', {
      get() {
        throw new DOMException('blocked', 'SecurityError');
      },
    }),
  );
  await page.reload();
  await page.getByRole('button', { name: '随手记一页' }).click();
  await page.getByLabel('此刻的感受', { exact: true }).fill('本机存储不可用，也能留在云端。');
  await page.getByRole('button', { name: '保存这一页', exact: true }).click();
  await expect(page).toHaveURL(/\/entries\/[a-f0-9-]+$/);
  await expect(page.getByText('本机存储不可用，也能留在云端。')).toBeVisible();
});

test('两个编辑窗口发生冲突时另存草稿，退出后清除本机草稿', async ({ page, browser }) => {
  const username = 'conflict_' + Date.now();
  await page.goto('/');
  await page.getByRole('button', { name: '第一次来？创建账号' }).click();
  await page.getByLabel('用户名', { exact: true }).fill(username);
  await page.getByLabel('密码', { exact: true }).fill('testing-password-123');
  await page.getByRole('button', { name: '创建我的日记' }).click();
  await page.getByRole('button', { name: '我已妥善保存，进入日记' }).click();
  await page.getByRole('button', { name: '随手记一页' }).click();
  await page.getByLabel('此刻的感受', { exact: true }).fill('最初的日记');
  await page.getByRole('button', { name: '保存这一页', exact: true }).click();
  await expect(page).toHaveURL(/\/entries\/[a-f0-9-]+$/);
  const original = page.url();
  await page.getByRole('link', { name: '编辑这一页' }).click();
  const otherContext = await browser.newContext(),
    other = await otherContext.newPage();
  await other.goto('/');
  await other.getByLabel('用户名', { exact: true }).fill(username);
  await other.getByLabel('密码', { exact: true }).fill('testing-password-123');
  await other.getByRole('button', { name: '走进我的日记' }).click();
  await expect(other.locator('.sidebar')).toBeVisible();
  await other.goto(original + '/edit');
  await expect(other.getByLabel('此刻的感受', { exact: true })).toHaveValue('最初的日记');
  await page.getByLabel('此刻的感受', { exact: true }).fill('设备一的更新');
  await page.getByRole('button', { name: '保存这一页', exact: true }).click();
  await expect(page).toHaveURL(original);
  await other.getByLabel('此刻的感受', { exact: true }).fill('设备二想保留的草稿');
  await other.getByRole('button', { name: '保存这一页', exact: true }).click();
  await expect(other.getByRole('heading', { name: '这一页有了新的变化' })).toBeVisible();
  await other.getByRole('button', { name: '把我的草稿另存为一页' }).click();
  await other.getByRole('button', { name: '保存这一页', exact: true }).click();
  await expect(other).toHaveURL(/\/entries\/[a-f0-9-]+$/);
  expect(other.url()).not.toBe(original);
  await other.goto(original);
  await expect(other.getByText('设备一的更新')).toBeVisible();
  await otherContext.close();
  await page.getByRole('link', { name: '今日', exact: true }).click();
  await page.getByRole('button', { name: '随手记一页' }).click();
  await page.getByLabel('此刻的感受', { exact: true }).fill('退出前的本机草稿');
  await expect(page.getByRole('status')).toContainText('本机草稿已保留');
  await page.locator('.account-button').click();
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: '退出登录', exact: true }).click();
  await expect(page.getByRole('button', { name: '走进我的日记' })).toBeVisible();
  const count = await page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const req = indexedDB.open('reading-journal-drafts');
        req.onsuccess = () => {
          const request = req.result.transaction('drafts').objectStore('drafts').count();
          request.onsuccess = () => {
            resolve(request.result);
            req.result.close();
          };
          request.onerror = () => reject(request.error);
        };
        req.onerror = () => reject(req.error);
      }),
  );
  expect(count).toBe(0);
});
