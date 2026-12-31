import fs from 'node:fs';
import path from 'node:path';
const src = 'src/main/preload.cjs';
const dst = 'dist/src/main/preload.cjs';
fs.mkdirSync(path.dirname(dst), { recursive: true });
fs.copyFileSync(src, dst);
console.log('copied', dst);
