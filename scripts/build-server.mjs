import esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const outDir = path.join(root, 'dist-server');

fs.mkdirSync(outDir, { recursive: true });

await esbuild.build({
  entryPoints: [path.join(root, 'server', 'index.ts')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  outfile: path.join(outDir, 'index.mjs'),
  external: ['node:sqlite', 'express', 'multer', 'chokidar', 'mammoth', 'jszip'],
  sourcemap: true,
});

console.log('✓ Built standalone Web server bundle into dist-server/index.mjs');
