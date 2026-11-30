import { buildApp } from './app.ts';
import { config } from './config.ts';
const app = await buildApp();
await app.listen({ port: config.port, host: config.host });
for (const signal of ['SIGINT', 'SIGTERM'])
  process.on(signal, () => void app.close().then(() => process.exit(0)));
