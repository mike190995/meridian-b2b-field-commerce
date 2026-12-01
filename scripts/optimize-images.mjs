import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const ASSETS_DIR = path.resolve(process.cwd(), 'public', 'assets');

async function walkDir(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await walkDir(fullPath)));
    } else if (/\.(png|jpg|jpeg)$/i.test(entry.name)) {
      files.push(fullPath);
    }
  }
  return files;
}

async function run() {
  try {
    const files = await walkDir(ASSETS_DIR);
    let convertedCount = 0;
    for (const file of files) {
      const webpPath = file.replace(/\.(png|jpg|jpeg)$/i, '.webp');
      await sharp(file)
        .webp({ quality: 86, effort: 4 })
        .toFile(webpPath);
      convertedCount++;
    }
    console.log(`[MERIDIAN Media Pipeline] Optimized ${convertedCount} raster assets to .webp in public/assets/`);
  } catch (err) {
    console.error('[MERIDIAN Media Pipeline] Error optimizing images:', err);
    process.exit(1);
  }
}

run();
