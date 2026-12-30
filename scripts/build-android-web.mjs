import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const webDir = path.join(root, 'apps', 'web');
const viteBin = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js');

const result = spawnSync(
  process.execPath,
  [viteBin, 'build', '--mode', 'mobile', '--outDir', 'dist-mobile'],
  {
    cwd: webDir,
    stdio: 'inherit',
    env: { ...process.env, VITE_ANDROID_NATIVE: '1' },
  },
);

if (result.status !== 0) {
  process.exit(result.status ?? 1);
}
