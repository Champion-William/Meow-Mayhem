// 打包 Worker：cards + engine + room-core（IIFE 掛 globalThis）+ worker 入口（ES module）
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const parts = [
  readFileSync(join(root, 'js/cards.js'), 'utf8'),
  readFileSync(join(root, 'js/engine.js'), 'utf8'),
  readFileSync(join(here, 'room-core.js'), 'utf8'),
  readFileSync(join(here, 'worker.js'), 'utf8')
];
writeFileSync(join(here, 'dist-worker.js'), parts.join('\n;\n'));
console.log('built worker/dist-worker.js', parts.join('').length, 'bytes');
