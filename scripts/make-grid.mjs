import sharp from 'sharp';

const imgPath = 'C:/Users/mike1/.gemini/antigravity/brain/16bf827c-f1ad-4096-ad44-c90e7cdc2218/.user_uploaded/media_1793895029232_301426af.png';
const outPath = 'C:/Users/mike1/.gemini/antigravity/brain/16bf827c-f1ad-4096-ad44-c90e7cdc2218/scratch/ref_with_grid.png';

const cropped = await sharp(imgPath)
  .extract({ left: 48, top: 19, width: 148, height: 177 })
  .resize(156 * 3, 190 * 3)
  .toBuffer();

let gridLines = '';
for (let i = 40; i <= 200; i += 5) {
  const p = i * 3;
  const isMajor = i % 10 === 0;
  gridLines += `<line x1="${p}" y1="0" x2="${p}" y2="720" stroke="${isMajor ? 'rgba(220,0,0,0.45)' : 'rgba(220,0,0,0.2)'}" stroke-width="${isMajor ? 1.2 : 0.7}"/>`;
  if (isMajor) {
    gridLines += `<text x="${p + 2}" y="14" fill="#b00" font-size="11" font-weight="bold" font-family="monospace">${i}</text>`;
    gridLines += `<text x="${p + 2}" y="714" fill="#b00" font-size="11" font-weight="bold" font-family="monospace">${i}</text>`;
  }
}
for (let j = 20; j <= 220; j += 5) {
  const p = j * 3;
  const isMajor = j % 10 === 0;
  gridLines += `<line x1="0" y1="${p}" x2="720" y2="${p}" stroke="${isMajor ? 'rgba(0,70,220,0.45)' : 'rgba(0,70,220,0.2)'}" stroke-width="${isMajor ? 1.2 : 0.7}"/>`;
  if (isMajor) {
    gridLines += `<text x="3" y="${p - 2}" fill="#0044b0" font-size="11" font-weight="bold" font-family="monospace">${j}</text>`;
    gridLines += `<text x="695" y="${p - 2}" fill="#0044b0" font-size="11" font-weight="bold" font-family="monospace">${j}</text>`;
  }
}

const gridSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="720" height="720">${gridLines}</svg>`;

await sharp({
  create: { width: 720, height: 720, channels: 4, background: { r: 246, g: 245, b: 242, alpha: 1 } }
})
  .composite([
    { input: cropped, left: 42 * 3, top: 24 * 3 },
    { input: Buffer.from(gridSvg), left: 0, top: 0 }
  ])
  .png()
  .toFile(outPath);

console.log('Saved ref_with_grid.png');
