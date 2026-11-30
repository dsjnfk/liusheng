import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { mkdir, readFile, stat, writeFile, copyFile } from 'node:fs/promises';
import path from 'node:path';
import { buildApp } from '../apps/api/src/app';
import { config } from '../apps/api/src/config';
const db = new PrismaClient(),
  ids: string[] = [],
  mediaDir = path.resolve('../../work/test-media-' + Date.now());
let app: Awaited<ReturnType<typeof buildApp>>,
  address = 1;
type Session = {
  cookie: string;
  csrf: string;
  user: { id: string; username: string };
  recoveryCode?: string;
};
async function request(
  method: any,
  url: string,
  body?: unknown,
  s?: Session,
  extra: Record<string, string> = {},
) {
  return app.inject({
    method,
    url,
    payload: body as any,
    remoteAddress: '127.0.0.' + ((address++ % 240) + 1),
    headers: {
      origin: config.origin,
      ...(s ? { cookie: s.cookie, 'x-csrf-token': s.csrf } : {}),
      ...extra,
    },
  });
}
function session(r: any): Session {
  return { ...r.json(), cookie: r.headers['set-cookie'].split(';')[0] };
}
async function register() {
  const r = await request('POST', '/api/auth/register', {
    username: 'test_' + randomUUID().slice(0, 12).replaceAll('-', ''),
    password: 'testing-password-123',
  });
  expect(r.statusCode).toBe(200);
  const s = session(r);
  ids.push(s.user.id);
  return s;
}
async function collection(s: Session) {
  const r = await request(
    'POST',
    '/api/collections',
    { title: '偶然读到的一句话', kind: 'quotes' },
    s,
  );
  expect(r.statusCode).toBe(200);
  return r.json();
}
const draft = (collectionId: string, overrides: object = {}) => ({
  id: randomUUID(),
  collectionId,
  date: '2026-09-10',
  progress: '',
  quotes: ['我用自己的步调，慢慢读。'],
  reflection: '',
  mediaIds: [],
  version: 0,
  mutationId: randomUUID(),
  ...overrides,
});
async function upload(s: Session, buffer: Buffer, name: string, type: string) {
  const boundary = 'test' + randomUUID();
  return request(
    'POST',
    '/api/media',
    Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${type}\r\n\r\n`,
      ),
      buffer,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]),
    s,
    { 'content-type': 'multipart/form-data; boundary=' + boundary },
  );
}
function wav(seconds: number) {
  const samples = 8000 * seconds,
    b = Buffer.alloc(44 + samples * 2);
  b.write('RIFF');
  b.writeUInt32LE(b.length - 8, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24);
  b.writeUInt32LE(16000, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++)
    b.writeInt16LE(Math.sin((i * 2 * Math.PI * 440) / 8000) * 2000, 44 + i * 2);
  return b;
}
beforeAll(async () => {
  await mkdir(mediaDir, { recursive: true });
  await db.$connect();
  app = await buildApp({ db, mediaDir, logger: false });
});
afterAll(async () => {
  for (const id of ids) await db.user.deleteMany({ where: { id } });
  await app?.close();
  await db.$disconnect();
});
describe('真实 PostgreSQL 接口', () => {
  it('注册、独立设备登录、空账号无虚构内容、CSRF 与来源校验', async () => {
    const a = await register();
    expect((await request('GET', '/api/entries', undefined, a)).json()).toEqual([]);
    const c = await collection(a);
    const e = draft(c.id);
    expect((await request('PUT', '/api/entries/' + e.id, e, a)).statusCode).toBe(200);
    const login = await request('POST', '/api/auth/login', {
      username: a.user.username,
      password: 'testing-password-123',
    });
    const b = session(login);
    expect((await request('GET', '/api/entries/' + e.id, undefined, b)).json().quotes).toEqual(
      e.quotes,
    );
    expect(
      (await request('POST', '/api/collections', { title: 'bad' }, a, { 'x-csrf-token': 'wrong' }))
        .statusCode,
    ).toBe(403);
    expect(
      (
        await request('POST', '/api/auth/login', {}, undefined, {
          origin: 'https://foreign.example',
        })
      ).statusCode,
    ).toBe(403);
  });
  it('只摘抄、只感受、同日多条与补记日期均可保存；空白和伪日期不可保存', async () => {
    const a = await register(),
      c = await collection(a);
    for (const changes of [
      {},
      { quotes: [], reflection: '今天有一点平静' },
      { date: '2024-02-29' },
    ]) {
      const e = draft(c.id, changes);
      expect((await request('PUT', '/api/entries/' + e.id, e, a)).statusCode).toBe(200);
    }
    for (const changes of [{ quotes: [], reflection: '' }, { date: '2026-02-30' }]) {
      const e = draft(c.id, changes);
      expect((await request('PUT', '/api/entries/' + e.id, e, a)).statusCode).toBe(400);
    }
    expect((await request('GET', '/api/entries', undefined, a)).json()).toHaveLength(3);
  });
  it('重复提交幂等；两个设备修改不静默覆盖', async () => {
    const a = await register(),
      c = await collection(a),
      e = draft(c.id);
    const first = await request('PUT', '/api/entries/' + e.id, e, a);
    expect(first.json().version).toBe(1);
    expect((await request('PUT', '/api/entries/' + e.id, e, a)).json().version).toBe(1);
    const v2 = { ...e, version: 1, mutationId: randomUUID(), reflection: '设备一保存' };
    expect((await request('PUT', '/api/entries/' + e.id, v2, a)).json().version).toBe(2);
    const conflict = await request(
      'PUT',
      '/api/entries/' + e.id,
      { ...v2, mutationId: randomUUID(), reflection: '设备二草稿' },
      a,
    );
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json().current.reflection).toBe('设备一保存');
    expect(
      (await request('DELETE', '/api/entries/' + e.id + '?version=1', undefined, a)).statusCode,
    ).toBe(409);
  });
  it('跨账号不能读写日记、主题或媒体，不能引用他人附件', async () => {
    const a = await register(),
      b = await register(),
      c = await collection(a),
      bc = await collection(b),
      e = draft(c.id);
    await request('PUT', '/api/entries/' + e.id, e, a);
    expect((await request('GET', '/api/entries/' + e.id, undefined, b)).statusCode).toBe(404);
    expect(
      (await request('PATCH', '/api/collections/' + c.id, { title: '改名' }, b)).statusCode,
    ).toBe(404);
    expect(
      (
        await request(
          'PUT',
          '/api/entries/' + e.id,
          { ...e, collectionId: bc.id, version: 1, mutationId: randomUUID() },
          b,
        )
      ).statusCode,
    ).toBe(404);
    expect(
      (await request('DELETE', '/api/entries/' + e.id + '?version=1', undefined, b)).statusCode,
    ).toBe(404);
    const m = (await upload(a, wav(1), 'voice.wav', 'audio/wav')).json();
    expect(m.id).toBeTruthy();
    expect((await request('GET', '/api/media/' + m.id, undefined, b)).statusCode).toBe(404);
    const other = draft(bc.id, { mediaIds: [m.id] });
    expect((await request('PUT', '/api/entries/' + other.id, other, b)).statusCode).toBe(400);
  });
  it('恢复码仅一次有效、轮换并注销旧会话，旧密码不能登录', async () => {
    const a = await register();
    const r = await request('POST', '/api/auth/recover', {
      username: a.user.username,
      recoveryCode: a.recoveryCode,
      password: 'new-password-123',
    });
    expect(r.statusCode).toBe(200);
    const next = session(r);
    expect(next.recoveryCode).not.toBe(a.recoveryCode);
    expect((await request('GET', '/api/auth/me', undefined, a)).statusCode).toBe(401);
    expect(
      (
        await request('POST', '/api/auth/recover', {
          username: a.user.username,
          recoveryCode: a.recoveryCode,
          password: 'new-password-456',
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await request('POST', '/api/auth/login', {
          username: a.user.username,
          password: 'testing-password-123',
        })
      ).statusCode,
    ).toBe(401);
    const p = await request(
      'POST',
      '/api/auth/password',
      { currentPassword: 'new-password-123', password: 'another-password-123' },
      next,
    );
    expect(p.statusCode).toBe(200);
    expect((await request('GET', '/api/auth/me', undefined, next)).statusCode).toBe(401);
  });
  it('验证媒体内容、音频时长、Range、纯音频保存和删除清理', async () => {
    const a = await register(),
      c = await collection(a);
    expect((await upload(a, Buffer.from('not-an-image'), 'x.png', 'image/png')).statusCode).toBe(
      400,
    );
    expect((await upload(a, wav(602), 'long.wav', 'audio/wav')).statusCode).toBe(400);
    const r = await upload(a, wav(1), 'voice.wav', 'audio/wav');
    expect(r.statusCode).toBe(200);
    const m = r.json();
    expect(m.duration).toBeCloseTo(1);
    const range = await request('GET', '/api/media/' + m.id, undefined, a, { range: 'bytes=0-43' });
    expect(range.statusCode).toBe(206);
    expect(range.rawPayload.length).toBe(44);
    expect(
      (await request('GET', '/api/media/' + m.id, undefined, a, { range: 'bytes=999999999-' }))
        .statusCode,
    ).toBe(416);
    const suffix = await request('GET', '/api/media/' + m.id, undefined, a, { range: 'bytes=-20' });
    expect(suffix.rawPayload.length).toBe(20);
    const e = draft(c.id, { quotes: [], mediaIds: [m.id] });
    expect((await request('PUT', '/api/entries/' + e.id, e, a)).statusCode).toBe(200);
    expect(
      (await request('DELETE', '/api/entries/' + e.id + '?version=1', undefined, a)).statusCode,
    ).toBe(200);
    expect((await request('GET', '/api/media/' + m.id, undefined, a)).statusCode).toBe(404);
    await expect(stat(path.join(mediaDir, m.id))).rejects.toThrow();
  });
  it('图片真实解码、去元数据并转 WebP，附件移除即清理', async () => {
    const a = await register(),
      c = await collection(a);
    const png = await sharp({
      create: { width: 80, height: 60, channels: 3, background: '#aabbcc' },
    })
      .png()
      .toBuffer();
    const r = await upload(a, png, 'image.png', 'image/png');
    expect(r.statusCode).toBe(200);
    const m = r.json();
    expect(m.mime).toBe('image/webp');
    const e = draft(c.id, { mediaIds: [m.id] });
    await request('PUT', '/api/entries/' + e.id, e, a);
    expect(
      (
        await request(
          'PUT',
          '/api/entries/' + e.id,
          { ...e, version: 1, mutationId: randomUUID(), mediaIds: [] },
          a,
        )
      ).statusCode,
    ).toBe(200);
    expect((await request('GET', '/api/media/' + m.id, undefined, a)).statusCode).toBe(404);
  });
  it('随手读到入口不重复创建，归档后可重新打开', async () => {
    const a = await register();
    const one = await request('POST', '/api/collections/quick', undefined, a),
      two = await request('POST', '/api/collections/quick', undefined, a);
    expect(one.json().id).toBe(two.json().id);
    await request(
      'PATCH',
      '/api/collections/' + one.json().id,
      { ...one.json(), archived: true },
      a,
    );
    expect((await request('POST', '/api/collections/quick', undefined, a)).json().archived).toBe(
      false,
    );
  });
  it('数据库与媒体联合快照恢复后，可重新登录并读取相同录音', async () => {
    const a = await register(),
      c = await collection(a);
    const m = (await upload(a, wav(1), 'restore.wav', 'audio/wav')).json();
    const e = draft(c.id, { mediaIds: [m.id], reflection: '备份应保存文字和声音' });
    await request('PUT', '/api/entries/' + e.id, e, a);
    const snapshot = await db.$transaction(
      async (tx) => ({
        users: await tx.user.findMany({ where: { id: a.user.id } }),
        collections: await tx.collection.findMany({ where: { userId: a.user.id } }),
        entries: await tx.entry.findMany({ where: { userId: a.user.id } }),
        media: await tx.media.findMany({ where: { userId: a.user.id } }),
      }),
      { isolationLevel: 'RepeatableRead' },
    );
    const restoreDir = path.join(mediaDir, 'restore'),
      backup = path.join(mediaDir, 'snapshot.json');
    await mkdir(restoreDir, { recursive: true });
    await writeFile(backup, JSON.stringify(snapshot));
    await copyFile(path.join(mediaDir, m.id), path.join(restoreDir, m.id));
    const schema = 'restore_' + randomUUID().replaceAll('-', '');
    // Only the generated, isolated test schema is created and later dropped.
    if (!/^restore_[a-f0-9]{32}$/.test(schema)) throw new Error('Unexpected schema');
    await db.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
    const url = new URL(process.env.DATABASE_URL!);
    url.searchParams.set('schema', schema);
    const restored = new PrismaClient({ datasources: { db: { url: url.toString() } } });
    let restoredApp: Awaited<ReturnType<typeof buildApp>> | undefined;
    try {
      const sql = await readFile(
        path.resolve('apps/api/prisma/migrations/202609100001_initial/migration.sql'),
        'utf8',
      );
      for (const statement of sql.split(';').filter((s) => s.trim()))
        await restored.$executeRawUnsafe(statement);
      const data = JSON.parse(await readFile(backup, 'utf8'));
      await restored.$transaction(async (tx) => {
        await tx.user.createMany({ data: data.users });
        await tx.collection.createMany({ data: data.collections });
        await tx.entry.createMany({ data: data.entries });
        await tx.media.createMany({ data: data.media });
      });
      restoredApp = await buildApp({ db: restored, mediaDir: restoreDir, logger: false });
      const login = await restoredApp.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { origin: config.origin },
        payload: { username: a.user.username, password: 'testing-password-123' },
      });
      expect(login.statusCode).toBe(200);
      const auth = session(login);
      const entry = await restoredApp.inject({
        method: 'GET',
        url: '/api/entries/' + e.id,
        headers: { cookie: auth.cookie },
      });
      expect(entry.json().reflection).toBe(e.reflection);
      const sound = await restoredApp.inject({
        method: 'GET',
        url: '/api/media/' + m.id,
        headers: { cookie: auth.cookie },
      });
      expect(sound.rawPayload.equals(await readFile(path.join(mediaDir, m.id)))).toBe(true);
    } finally {
      await restoredApp?.close();
      await restored.$disconnect();
      await db.$executeRawUnsafe(`DROP SCHEMA "${schema}" CASCADE`);
    }
  });
});
