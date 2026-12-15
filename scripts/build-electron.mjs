import esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const outDir = path.join(root, 'dist-electron');

fs.mkdirSync(outDir, { recursive: true });

await Promise.all([
  esbuild.build({
    entryPoints: [path.join(root, 'electron', 'main.ts')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    outfile: path.join(outDir, 'main.cjs'),
    external: ['electron', 'node:sqlite', 'chokidar', 'mammoth'],
    sourcemap: true,
  }),
  esbuild.build({
    entryPoints: [path.join(root, 'electron', 'preload.ts')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    outfile: path.join(outDir, 'preload.cjs'),
    external: ['electron'],
    sourcemap: true,
  }),
  esbuild.build({
    entryPoints: [path.join(root, 'mcp', 'server.ts')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    outfile: path.join(outDir, 'mcp-server.cjs'),
    external: ['node:sqlite', 'mammoth'],
    sourcemap: true,
  }),
  esbuild.build({
    entryPoints: [path.join(root, 'mcp', 'cli.ts')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    outfile: path.join(outDir, 'cli.cjs'),
    external: ['node:sqlite', 'mammoth'],
    sourcemap: true,
  }),
]);

console.log('✓ Built Electron main, preload, MCP server, and CLI bundles into dist-electron/');
