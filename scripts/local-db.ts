import EmbeddedPostgres from 'embedded-postgres';
import { existsSync } from 'node:fs';
import path from 'node:path';
const databaseDir = path.resolve('.local-db');
const pg = new EmbeddedPostgres({
  databaseDir,
  user: 'journal',
  password: 'journal_local_only',
  port: 55432,
  persistent: true,
  authMethod: 'scram-sha-256',
  postgresFlags: ['-h', '127.0.0.1'],
  initdbFlags: ['--encoding=UTF8', '--locale=C'],
  onLog: () => {},
  onError: (message) => {
    if (String(message).includes('FATAL')) console.error(message);
  },
});
if (!existsSync(path.join(databaseDir, 'PG_VERSION'))) await pg.initialise();
await pg.start();
const client = pg.getPgClient();
await client.connect();
if (!(await client.query("SELECT 1 FROM pg_database WHERE datname = 'journal'")).rowCount)
  await client.query('CREATE DATABASE journal');
await client.end();
console.log(
  'PostgreSQL ready on 127.0.0.1:55432. Run npm run db:migrate, then npm run dev. Ctrl+C stops the database.',
);
const hold = setInterval(() => {}, 60000);
for (const signal of ['SIGINT', 'SIGTERM'])
  process.on(signal, () => {
    clearInterval(hold);
    void pg.stop().then(() => process.exit(0));
  });
