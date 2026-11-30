import '../apps/api/src/config.ts';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
execFileSync(
  process.execPath,
  [
    fileURLToPath(new URL('../node_modules/prisma/build/index.js', import.meta.url)),
    'migrate',
    'deploy',
    '--schema',
    fileURLToPath(new URL('../apps/api/prisma/schema.prisma', import.meta.url)),
  ],
  { stdio: 'inherit', env: process.env, windowsHide: true },
);
