import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const testsDir = path.join(root, 'tests');
const outDir = path.join(root, '.tmp-tests');
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

const testFiles = fs
  .readdirSync(testsDir)
  .filter((f) => f.endsWith('.test.ts'))
  .map((f) => path.join(testsDir, f));

try {
  const builtFiles = [];
  for (const file of testFiles) {
    const outFile = path.join(outDir, path.basename(file).replace(/\.ts$/, '.mjs'));
    await esbuild.build({
      entryPoints: [file],
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: 'node22',
      outfile: outFile,
      external: ['node:sqlite', 'node:test', 'node:assert/strict', 'mammoth', 'chokidar', 'jszip', 'katex'],
    });
    builtFiles.push(outFile);
  }

  const res = spawnSync(process.execPath, ['--test', ...builtFiles], {
    stdio: 'inherit',
  });
  process.exitCode = res.status ?? 1;
} finally {
  fs.rmSync(outDir, { recursive: true, force: true });
}
