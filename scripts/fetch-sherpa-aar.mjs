import { createWriteStream, existsSync, mkdirSync, renameSync, statSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const SHERPA_VERSION = '2.0.4';
const AAR_URL = `https://github.com/k2-fsa/sherpa-onnx/releases/download/v${SHERPA_VERSION}/sherpa-onnx-static-link-onnxruntime-${SHERPA_VERSION}.aar`;
const MIN_BYTES = 20 * 1024 * 1024;

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const libsDir = path.join(root, 'apps', 'web', 'android', 'app', 'libs');
const target = path.join(libsDir, 'sherpa-onnx.aar');

mkdirSync(libsDir, { recursive: true });

if (existsSync(target) && statSync(target).size >= MIN_BYTES) {
  console.log(`Sherpa-ONNX AAR already cached (${Math.round(statSync(target).size / 1024 / 1024)} MB).`);
  process.exit(0);
}

console.log(`Downloading Sherpa-ONNX v${SHERPA_VERSION} Android AAR...`);
const res = await fetch(AAR_URL, { redirect: 'follow' });
if (!res.ok || !res.body) {
  throw new Error(`Failed to download Sherpa-ONNX AAR: HTTP ${res.status}`);
}

const tmp = target + '.part';
try {
  await pipeline(Readable.fromWeb(res.body), createWriteStream(tmp));
  const size = statSync(tmp).size;
  if (size < MIN_BYTES) throw new Error(`Downloaded AAR too small (${size} bytes)`);
  renameSync(tmp, target);
  console.log(`Saved Sherpa-ONNX AAR (${Math.round(size / 1024 / 1024)} MB) -> ${target}`);
} catch (err) {
  if (existsSync(tmp)) unlinkSync(tmp);
  throw err;
}
