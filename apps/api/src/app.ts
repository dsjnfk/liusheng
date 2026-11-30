import './config.ts';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { PrismaClient, Prisma } from '@prisma/client';
import { randomBytes, createHash, randomUUID } from 'node:crypto';
import { mkdir, writeFile, unlink, stat, readdir } from 'node:fs/promises';
import { createReadStream, existsSync } from 'node:fs';
import path from 'node:path';
import argon2 from 'argon2';
import { fileTypeFromBuffer } from 'file-type';
import sharp from 'sharp';
import { parseBuffer } from 'music-metadata';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createRequire } from 'node:module';
import { z, ZodError } from 'zod';
import {
  authSchema,
  collectionSchema,
  entrySchema,
  mediaUpdateSchema,
  limits,
  password,
  username,
  memoryEntry,
  readingDate,
} from '@journal/shared';
import { config } from './config.ts';

declare module 'fastify' {
  interface FastifyRequest {
    account: { id: string; username: string };
    sessionHash: string;
    csrf: string;
  }
}
const hash = (v: string) => createHash('sha256').update(v).digest('hex');
const token = () => randomBytes(32).toString('base64url');
const include = { media: { orderBy: { createdAt: 'asc' as const } }, collection: true };
const fail = (status: number, message: string) =>
  Object.assign(new Error(message), { statusCode: status });
const uuid = (value: unknown) => z.string().uuid().parse(value);
const publicUser = (u: { id: string; username: string }) => ({ id: u.id, username: u.username });
const passwordHash = (value: string) =>
  argon2.hash(value, { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 });
export async function buildApp(
  options: { db?: PrismaClient; mediaDir?: string; logger?: boolean } = {},
) {
  const db = options.db || new PrismaClient();
  const mediaDir = options.mediaDir || config.mediaDir;
  await mkdir(mediaDir, { recursive: true });
  const app = Fastify({
    logger: options.logger ?? true,
    bodyLimit: 1024 * 1024,
    trustProxy:
      process.env.TRUST_PROXY === '1' ? (_address: string, hop: number) => hop < 1 : false,
  });
  await app.register(cookie);
  await app.register(rateLimit, { global: false });
  await app.register(multipart, { limits: { fileSize: limits.audioBytes, files: 1, fields: 10 } });
  app.decorateRequest('account', null!);
  app.decorateRequest('sessionHash', '');
  app.decorateRequest('csrf', '');
  app.addHook('onRequest', async (req, reply) => {
    reply
      .header('X-Content-Type-Options', 'nosniff')
      .header('Referrer-Policy', 'same-origin')
      .header('X-Frame-Options', 'DENY');
    if (!req.url.startsWith('/api/')) return;
    reply.header('Cache-Control', 'no-store');
    if (
      ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) &&
      req.headers.origin !== config.origin
    )
      throw fail(403, '请求来源无效，请刷新页面后重试');
    if (
      req.url === '/api/health' ||
      ['/api/auth/login', '/api/auth/register', '/api/auth/recover'].includes(req.url.split('?')[0])
    )
      return;
    const raw = req.cookies.session;
    if (!raw) throw fail(401, '请先登录');
    const s = await db.session.findUnique({
      where: { tokenHash: hash(raw) },
      include: { user: true },
    });
    if (!s || s.expiresAt.getTime() < Date.now()) throw fail(401, '登录已过期，请重新登录');
    req.account = publicUser(s.user);
    req.sessionHash = s.tokenHash;
    req.csrf = s.csrf;
    if (
      ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) &&
      req.headers['x-csrf-token'] !== s.csrf
    )
      throw fail(403, '安全令牌已过期，请刷新页面');
  });
  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ZodError)
      return reply.code(400).send({ message: err.issues[0]?.message || '输入格式不正确' });
    if (err instanceof Prisma.PrismaClientKnownRequestError) {
      if (err.code === 'P2002')
        return reply.code(409).send({ message: '名称或记录已存在，请刷新后重试' });
      if (err.code === 'P2034')
        return reply
          .code(409)
          .send({ message: '记录刚刚发生变化，你的草稿已保留，请重新获取云端版本' });
    }
    const e = err as Error & { statusCode?: number };
    const status = e.statusCode || 500;
    if (status >= 500) req.log.error({ err }, 'Request failed');
    reply
      .code(status)
      .send({ message: status >= 500 ? '暂时无法完成操作，请稍后重试' : e.message });
  });
  const session = async (user: { id: string; username: string }, reply: any) => {
    const raw = token(),
      csrf = token();
    await db.session.create({
      data: {
        tokenHash: hash(raw),
        csrf,
        userId: user.id,
        expiresAt: new Date(Date.now() + 30 * 86400000),
      },
    });
    reply.setCookie('session', raw, {
      path: '/',
      httpOnly: true,
      sameSite: 'strict',
      secure: config.secure,
      maxAge: 30 * 86400,
    });
    return { user: publicUser(user), csrf };
  };
  const authLimit = { config: { rateLimit: { max: 10, timeWindow: '15 minutes' } } };
  app.get('/api/health', async () => {
    await db.$queryRaw`SELECT 1`;
    return { ok: true };
  });
  app.post('/api/auth/register', authLimit, async (req, reply) => {
    const data = authSchema.parse(req.body),
      recoveryCode = token();
    const user = await db.user.create({
      data: {
        username: data.username,
        passwordHash: await passwordHash(data.password),
        recoveryHash: hash(recoveryCode),
      },
    });
    return { ...(await session(user, reply)), recoveryCode };
  });
  const dummyHash = await passwordHash(token());
  app.post('/api/auth/login', authLimit, async (req, reply) => {
    const data = authSchema.parse(req.body),
      user = await db.user.findUnique({ where: { username: data.username } });
    const valid = await argon2.verify(user?.passwordHash || dummyHash, data.password);
    if (!user || !valid) throw fail(401, '用户名或密码不正确');
    return session(user, reply);
  });
  app.post('/api/auth/recover', authLimit, async (req, reply) => {
    const data = z
      .object({ username, recoveryCode: z.string().min(20).max(100), password })
      .parse(req.body);
    const recoveryCode = token();
    const user = await db.$transaction(async (tx) => {
      const u = await tx.user.findUnique({ where: { username: data.username } });
      if (!u || u.recoveryHash !== hash(data.recoveryCode.trim()))
        throw fail(400, '用户名或恢复码不正确');
      const changed = await tx.user.updateMany({
        where: { id: u.id, recoveryHash: u.recoveryHash },
        data: { passwordHash: await passwordHash(data.password), recoveryHash: hash(recoveryCode) },
      });
      if (!changed.count) throw fail(409, '恢复码已使用');
      await tx.session.deleteMany({ where: { userId: u.id } });
      return u;
    });
    return { ...(await session(user, reply)), recoveryCode };
  });
  app.get('/api/auth/me', async (req) => ({ user: req.account, csrf: req.csrf }));
  app.post('/api/auth/logout', async (req, reply) => {
    await db.session.deleteMany({ where: { tokenHash: req.sessionHash } });
    reply.clearCookie('session', { path: '/' });
    return { ok: true };
  });
  app.post('/api/auth/password', authLimit, async (req, reply) => {
    const data = z.object({ currentPassword: z.string(), password }).parse(req.body);
    await db.$transaction(async (tx) => {
      const user = await tx.user.findUniqueOrThrow({ where: { id: req.account.id } });
      if (!(await argon2.verify(user.passwordHash, data.currentPassword)))
        throw fail(400, '当前密码不正确');
      const changed = await tx.user.updateMany({
        where: { id: user.id, passwordHash: user.passwordHash },
        data: { passwordHash: await passwordHash(data.password) },
      });
      if (!changed.count) throw fail(409, '密码已变更，请重新登录');
      await tx.session.deleteMany({ where: { userId: user.id } });
    });
    return session(req.account, reply);
  });
  app.get('/api/collections', async (req) => {
    const rows = await db.collection.findMany({
      where: { userId: req.account.id },
      orderBy: { updatedAt: 'desc' },
      include: {
        entries: {
          select: { date: true, progress: true },
          orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
        },
      },
    });
    return rows.map(({ entries, ...c }) => ({
      ...c,
      count: entries.length,
      firstDate: entries.at(-1)?.date || null,
      latestProgress: entries[0]?.progress || '',
    }));
  });
  app.post('/api/collections', async (req) =>
    db.collection.create({ data: { ...collectionSchema.parse(req.body), userId: req.account.id } }),
  );
  app.post('/api/collections/quick', async (req) =>
    db.collection.upsert({
      where: { quickKey: req.account.id },
      create: {
        title: '随手读到',
        kind: 'quotes',
        userId: req.account.id,
        quickKey: req.account.id,
      },
      update: { archived: false },
    }),
  );
  app.patch('/api/collections/:id', async (req) => {
    const id = uuid((req.params as any).id),
      data = collectionSchema.parse(req.body);
    const result = await db.collection.updateMany({ where: { id, userId: req.account.id }, data });
    if (!result.count) throw fail(404, '主题不存在');
    return db.collection.findUnique({ where: { id } });
  });
  app.delete('/api/collections/:id', async (req) => {
    const id = uuid((req.params as any).id);
    const removed = await db.$transaction(async (tx) => {
      const col = await tx.collection.findFirst({ where: { id, userId: req.account.id } });
      if (!col) throw fail(404, '主题不存在');
      const entries = await tx.entry.findMany({
        where: { collectionId: id, userId: req.account.id },
        include: { media: true },
      });
      const entryIds = entries.map((e) => e.id);
      const media = entries.flatMap((e) => e.media);
      if (entryIds.length) {
        await tx.media.deleteMany({ where: { entryId: { in: entryIds }, userId: req.account.id } });
        await tx.entry.deleteMany({ where: { id: { in: entryIds }, userId: req.account.id } });
      }
      await tx.collection.delete({ where: { id } });
      return media;
    });
    await Promise.all(removed.map((m) => unlink(path.join(mediaDir, m.id)).catch(() => {})));
    return { ok: true };
  });
  app.get('/api/entries', async (req) => {
    const q = z
      .object({
        collectionId: z.string().uuid().optional(),
        month: z
          .string()
          .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
          .optional(),
      })
      .parse(req.query);
    return db.entry.findMany({
      where: {
        userId: req.account.id,
        ...(q.collectionId ? { collectionId: q.collectionId } : {}),
        ...(q.month ? { date: { startsWith: q.month } } : {}),
      },
      include,
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
    });
  });
  app.get('/api/entries/:id', async (req) => {
    const row = await db.entry.findFirst({
      where: { id: uuid((req.params as any).id), userId: req.account.id },
      include,
    });
    if (!row) throw fail(404, '日记不存在');
    return row;
  });
  app.put('/api/entries/:id', async (req, reply) => {
    const data = entrySchema.parse(req.body),
      id = uuid((req.params as any).id);
    if (id !== data.id || new Set(data.mediaIds).size !== data.mediaIds.length)
      throw fail(400, '记录或附件编号不正确');
    const result = await db.$transaction(
      async (tx) => {
        const collection = await tx.collection.findFirst({
          where: { id: data.collectionId, userId: req.account.id },
        });
        if (!collection) throw fail(404, '主题不存在');
        const old = await tx.entry.findUnique({ where: { id }, include });
        if (old && old.userId !== req.account.id) throw fail(404, '日记不存在');
        if (old?.mutationId === data.mutationId) return { entry: old, removed: [] };
        if ((old?.version || 0) !== data.version) return { conflict: old };
        const media = await tx.media.findMany({
          where: {
            id: { in: data.mediaIds },
            userId: req.account.id,
            OR: [{ entryId: null }, { entryId: id }],
          },
        });
        if (media.length !== data.mediaIds.length) throw fail(400, '附件不可用，请重新上传');
        if (
          media.filter((m) => m.kind === 'image').length > limits.images ||
          media.filter((m) => m.kind === 'audio').length > limits.audios
        )
          throw fail(400, '附件数量超过限制');
        const values = {
          collectionId: data.collectionId,
          date: data.date,
          progress: data.progress,
          quotes: data.quotes.filter(Boolean),
          reflection: data.reflection,
          mutationId: data.mutationId,
        };
        if (old)
          await tx.entry.update({ where: { id }, data: { ...values, version: { increment: 1 } } });
        else await tx.entry.create({ data: { ...values, id, userId: req.account.id } });
        const removed =
          old?.media.filter((m) => !data.mediaIds.includes(m.id)).map((m) => m.id) || [];
        await tx.media.updateMany({
          where: { id: { in: data.mediaIds }, userId: req.account.id },
          data: { entryId: id },
        });
        await tx.media.deleteMany({ where: { id: { in: removed }, userId: req.account.id } });
        await tx.collection.update({
          where: { id: data.collectionId },
          data: { updatedAt: new Date() },
        });
        return { entry: await tx.entry.findUniqueOrThrow({ where: { id }, include }), removed };
      },
      { isolationLevel: 'Serializable' },
    );
    if ('conflict' in result)
      return reply
        .code(409)
        .send({ message: '这条日记已在另一台设备更新，你的草稿已保留', current: result.conflict });
    await Promise.all(result.removed.map((id) => unlink(path.join(mediaDir, id)).catch(() => {})));
    return result.entry;
  });
  app.delete('/api/entries/:id', async (req) => {
    const id = uuid((req.params as any).id),
      version = z.coerce
        .number()
        .int()
        .positive()
        .parse((req.query as any).version);
    const removed = await db.$transaction(
      async (tx) => {
        const row = await tx.entry.findFirst({
          where: { id, userId: req.account.id },
          include: { media: true },
        });
        if (!row) throw fail(404, '日记不存在');
        if (row.version !== version) throw fail(409, '日记已更新，请刷新后再删除');
        await tx.media.deleteMany({ where: { entryId: id, userId: req.account.id } });
        await tx.entry.delete({ where: { id } });
        return row.media;
      },
      { isolationLevel: 'Serializable' },
    );
    await Promise.all(removed.map((m) => unlink(path.join(mediaDir, m.id)).catch(() => {})));
    return { ok: true };
  });
  app.get('/api/revisit', async (req) => {
    const today = readingDate.parse((req.query as any).today);
    const rows = await db.entry.findMany({
      where: { userId: req.account.id },
      include,
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
    });
    return { memory: memoryEntry(rows as any, today) };
  });
  app.post('/api/media', async (req) => {
    const file = await req.file();
    if (!file) throw fail(400, '请选择文件');
    let buffer = await file.toBuffer();
    if (!buffer.length) throw fail(400, '文件为空');
    const detected = await fileTypeFromBuffer(buffer);
    const imageTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
    const audioTypes = [
      'audio/mpeg',
      'audio/wav',
      'audio/x-wav',
      'audio/ogg',
      'audio/flac',
      'audio/mp4',
      'video/mp4',
      'audio/webm',
      'video/webm',
      'audio/aac',
      'audio/x-m4a',
    ];
    const kind =
      detected && imageTypes.includes(detected.mime)
        ? 'image'
        : detected && audioTypes.includes(detected.mime)
          ? 'audio'
          : null;
    if (!kind) throw fail(400, '不支持这个文件格式，请使用常见图片或音频文件');
    if (buffer.length > (kind === 'image' ? limits.imageBytes : limits.audioBytes))
      throw fail(413, '文件过大');
    let mime = detected!.mime,
      duration: number | null = null;
    const id = randomUUID(),
      target = path.join(mediaDir, id);
    try {
      if (kind === 'image') {
        buffer = await sharp(buffer, { limitInputPixels: 40_000_000 })
          .rotate()
          .resize({ width: 2400, height: 2400, fit: 'inside', withoutEnlargement: true })
          .webp({ quality: 88 })
          .toBuffer();
        mime = 'image/webp';
      }
      await writeFile(target, buffer, { flag: 'wx' });
      if (kind === 'audio') {
        const metadata = await parseBuffer(buffer, { mimeType: mime }, { duration: true }).catch(
          () => null,
        );
        duration = metadata?.format.numberOfChannels ? metadata.format.duration || null : null;
        // MediaRecorder WebM often lacks a duration header; inspect packet timestamps.
        if (!duration || !Number.isFinite(duration)) {
          const ffprobe = createRequire(import.meta.url)('ffprobe-static').path as string;
          const { stdout } = await promisify(execFile)(
            ffprobe,
            [
              '-v',
              'error',
              '-select_streams',
              'a:0',
              '-show_entries',
              'packet=pts_time,duration_time',
              '-of',
              'json',
              target,
            ],
            { timeout: 30000, maxBuffer: 16 * 1024 * 1024, windowsHide: true },
          );
          const packets = JSON.parse(stdout).packets || [];
          duration = Math.max(
            0,
            ...packets.map((p: any) => Number(p.pts_time || 0) + Number(p.duration_time || 0)),
          );
        }
        if (!duration || !Number.isFinite(duration) || duration > limits.audioSeconds + 1)
          throw fail(400, '音频无法读取或超过 10 分钟');
        mime = mime === 'video/webm' ? 'audio/webm' : mime === 'video/mp4' ? 'audio/mp4' : mime;
      }
      return await db.media.create({
        data: {
          id,
          userId: req.account.id,
          kind,
          mime,
          size: buffer.length,
          duration,
          name: file.filename.slice(0, 200),
        },
      });
    } catch (err) {
      await unlink(target).catch(() => {});
      if ((err as any).statusCode) throw err;
      throw fail(400, '无法处理这个文件，请换一个文件重试');
    }
  });
  app.patch('/api/media/:id', async (req) => {
    const id = uuid((req.params as any).id),
      data = mediaUpdateSchema.parse(req.body);
    const result = await db.media.updateMany({ where: { id, userId: req.account.id }, data });
    if (!result.count) throw fail(404, '附件不存在');
    return db.media.findUnique({ where: { id } });
  });
  app.get('/api/media/:id', async (req, reply) => {
    const m = await db.media.findFirst({
      where: { id: uuid((req.params as any).id), userId: req.account.id },
    });
    if (!m) throw fail(404, '附件不存在');
    const file = path.join(mediaDir, m.id),
      info = await stat(file).catch(() => null);
    if (!info) throw fail(404, '附件文件暂不可用');
    reply
      .type(m.mime)
      .header('Accept-Ranges', 'bytes')
      .header('Content-Disposition', `inline; filename="${m.id}"`);
    if (req.headers.range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
      if (!match || (!match[1] && !match[2]))
        return reply.code(416).header('Content-Range', `bytes */${info.size}`).send();
      const start = match[1] ? Number(match[1]) : Math.max(0, info.size - Number(match[2]));
      const end = match[1] && match[2] ? Math.min(Number(match[2]), info.size - 1) : info.size - 1;
      if (start > end || start >= info.size)
        return reply.code(416).header('Content-Range', `bytes */${info.size}`).send();
      return reply
        .code(206)
        .header('Content-Range', `bytes ${start}-${end}/${info.size}`)
        .header('Content-Length', end - start + 1)
        .send(createReadStream(file, { start, end }));
    }
    return reply.header('Content-Length', info.size).send(createReadStream(file));
  });
  const cleanup = async () => {
    const cutoff = new Date(Date.now() - 86400000);
    // Serializable deletion cannot race attachment to a newly saved entry.
    const removed = await db.$transaction(
      async (tx) => {
        const rows = await tx.media.findMany({
          where: { entryId: null, createdAt: { lt: cutoff } },
        });
        await tx.media.deleteMany({ where: { id: { in: rows.map((m) => m.id) }, entryId: null } });
        return rows;
      },
      { isolationLevel: 'Serializable' },
    );
    await Promise.all(removed.map((m) => unlink(path.join(mediaDir, m.id)).catch(() => {})));
    await db.session.deleteMany({ where: { expiresAt: { lt: new Date() } } });
    for (const name of await readdir(mediaDir)) {
      if (!z.string().uuid().safeParse(name).success) continue;
      const info = await stat(path.join(mediaDir, name)).catch(() => null);
      if (info && info.mtime < cutoff && !(await db.media.findUnique({ where: { id: name } })))
        await unlink(path.join(mediaDir, name)).catch(() => {});
    }
  };
  const interval = setInterval(() => void cleanup().catch((e) => app.log.error(e)), 3600000);
  interval.unref();
  app.addHook('onClose', async () => {
    clearInterval(interval);
    if (!options.db) await db.$disconnect();
  });
  if (existsSync(config.webDir)) {
    await app.register(fastifyStatic, { root: config.webDir, prefix: '/' });
    app.setNotFoundHandler((req, reply) =>
      req.url.startsWith('/api/')
        ? reply.code(404).send({ message: '接口不存在' })
        : reply.sendFile('index.html'),
    );
  }
  return app;
}
