import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isAndroidNative = process.env.VITE_ANDROID_NATIVE === '1';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: isAndroidNative
      ? {
          '@huggingface/transformers': path.resolve(__dirname, 'src/transformers-android-stub.ts'),
        }
      : {},
  },
  server: { proxy: { '/api': 'http://127.0.0.1:3001' } },
});
