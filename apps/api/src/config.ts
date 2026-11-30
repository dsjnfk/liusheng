import dotenv from 'dotenv';
import path from 'node:path';
dotenv.config({ path: path.resolve(process.cwd(), '.env'), quiet: true });
dotenv.config({ path: path.resolve(process.cwd(), '../../.env'), quiet: true });
export const config = {
  origin: process.env.APP_ORIGIN || 'http://localhost:5173',
  port: Number(process.env.PORT || 3001),
  host: process.env.HOST || '127.0.0.1',
  mediaDir: path.resolve(process.env.MEDIA_DIR || './data/media'),
  secure: process.env.COOKIE_SECURE === 'true',
  webDir: path.resolve(process.env.WEB_DIR || '../web/dist'),
};
