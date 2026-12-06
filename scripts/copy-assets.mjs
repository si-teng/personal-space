import { mkdirSync, copyFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * 把静态图标资源复制到构建输出目录。
 * 输出目录默认 docs/，可通过 OUTPUT_DIR 覆盖（例如本地预览使用 dist/）。
 */
const outRoot = process.env.OUTPUT_DIR || 'docs';
const files = ['favicon.svg', 'favicon-32.png', 'apple-touch-icon.png'];
const outDir = resolve(outRoot, 'assets');

mkdirSync(outDir, { recursive: true });
for (const file of files) {
  copyFileSync(resolve('assets', file), resolve(outDir, file));
}
console.log(`[copy-assets] ${files.length} icon files -> ${outRoot}/assets`);
