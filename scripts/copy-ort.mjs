import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const srcDir = path.join(root, 'node_modules', 'onnxruntime-web', 'dist');
const dstDir = path.join(root, 'apps', 'web', 'public', 'ort');

const files = [
  'ort-wasm-simd-threaded.asyncify.mjs',
  'ort-wasm-simd-threaded.asyncify.wasm',
];

mkdirSync(dstDir, { recursive: true });
for (const name of files) {
  const from = path.join(srcDir, name);
  if (!existsSync(from)) {
    throw new Error(`Missing ONNX Runtime asset: ${from}. Run npm ci first.`);
  }
  copyFileSync(from, path.join(dstDir, name));
}
console.log(`Copied ${files.length} ONNX Runtime assets to apps/web/public/ort`);
