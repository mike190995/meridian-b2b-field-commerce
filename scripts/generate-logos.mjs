import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

/**
 * Generates the 30-degree isometric polygon group for the MERIDIAN Cube M + Compass Arrow icon,
 * calibrated directly against the 5px/10px coordinate grid of the reference lockup.
 * Every isometric cube line is locked to exact +/-30.0° (slope = +/- 0.57735).
 */
function buildMeridianIconGroup({
  strokeColor = '#121413',
  strokeWidth = 2.8,
  roofTopLeft = '#1B6E53',
  roofTopRight = '#145A43',
  roofInnerWallLeft = '#0B3B2B',
  roofInnerWallRight = '#0E4835',
  frontFaceLeft = '#145E46',
  frontFaceRight = '#0F4D39',
  mBevelLeft = '#1D7558',
  mBevelRight = '#17644B',
  winWallLeft = '#0B3B2B',
  winWallRight = '#17644B',
  winShelfLeft = '#1B6E53',
  winShelfRight = '#145A43',
  winStrutTopLeft = '#1B6E53',
  winStrutTopRight = '#145A43',
  winStrutSideLeft = '#0B3B2B',
  winStrutSideRight = '#093023',
  winUnderVLeft = '#0B3B2B',
  winUnderVRight = '#093023',
  arrowLeft = '#E0652C',
  arrowRight = '#BD4C1B'
}) {
  return `<g stroke="${strokeColor}" stroke-width="${strokeWidth}" stroke-linejoin="round" stroke-linecap="round">
    <!-- 1. Top-Left & Top-Right Isometric Roof Bars (All edges exact +/-30.0°) -->
    <polygon points="43,77.5 114.5,36.2 106,53.1 63.5,77.7 73.5,83.5 63.5,89.3" fill="${roofTopLeft}"/>
    <polygon points="197,77.5 125.5,36.2 134,53.1 176.5,77.7 166.5,83.5 176.5,89.3" fill="${roofTopRight}"/>

    <!-- 2. Inner Vertical Shadow Walls of Top Roof Bars (Parallel +30°/-30° 4-point strips) -->
    <polygon points="63.5,77.7 106,53.1 99.5,68.5 73.5,83.5" fill="${roofInnerWallLeft}"/>
    <polygon points="176.5,77.7 134,53.1 140.5,68.5 166.5,83.5" fill="${roofInnerWallRight}"/>

    <!-- 3. 3D Inner Bevel Strips of the Steep M-Arms (Collinear landing at 97.5,130.8 on rising M-shoulder) -->
    <polygon points="63.5,89.3 73.5,83.5 97.5,130.8 88.5,138.5" fill="${mBevelLeft}"/>
    <polygon points="176.5,89.3 166.5,83.5 142.5,130.8 151.5,138.5" fill="${mBevelRight}"/>

    <!-- 4. Lower-Left Window Inner Depth Planes (All isometric edges locked to exact +30.0° / -30.0°) -->
    <polygon points="54.5,99.5 64.5,119.3 64.5,158.0 54.5,163.8" fill="${winWallLeft}"/>
    <polygon points="54.5,163.8 64.5,158.0 108.5,183.4 108.5,195.0" fill="${winShelfLeft}"/>
    <polygon points="64.5,141.5 74.7,135.6 79.0,144.1 64.5,152.5" fill="${winStrutTopLeft}"/>
    <polygon points="64.5,152.5 79.0,144.1 83.2,152.7 69.3,160.8 64.5,158.0" fill="${winStrutSideLeft}"/>
    <polygon points="85.5,161.0 108.5,139.0 108.5,148.5" fill="${winUnderVLeft}"/>

    <!-- 5. Lower-Right Window Inner Depth Planes (Symmetrical around x = 120, exact -30.0° / +30.0°) -->
    <polygon points="185.5,99.5 175.5,119.3 175.5,158.0 185.5,163.8" fill="${winWallRight}"/>
    <polygon points="185.5,163.8 175.5,158.0 131.5,183.4 131.5,195.0" fill="${winShelfRight}"/>
    <polygon points="175.5,141.5 165.3,135.6 161.0,144.1 175.5,152.5" fill="${winStrutTopRight}"/>
    <polygon points="175.5,152.5 161.0,144.1 156.8,152.7 170.7,160.8 175.5,158.0" fill="${winStrutSideRight}"/>
    <polygon points="154.5,161.0 131.5,139.0 131.5,148.5" fill="${winUnderVRight}"/>

    <!-- 6. Continuous Coplanar Front-Left M-Face (Parallel steep M-arm & parallel rising M-shoulder) -->
    <path fill-rule="evenodd" clip-rule="evenodd"
      d="M43,77.5 L63.5,89.3 L88.5,138.5 L108.5,121.5 L120,149 L120,215.5 L43,171 Z M54.5,99.5 L85.5,161.0 L108.5,139.0 L108.5,195.0 L54.5,163.8 Z"
      fill="${frontFaceLeft}"/>

    <!-- 7. Continuous Coplanar Front-Right M-Face -->
    <path fill-rule="evenodd" clip-rule="evenodd"
      d="M197,77.5 L176.5,89.3 L151.5,138.5 L131.5,121.5 L120,149 L120,215.5 L197,171 Z M185.5,99.5 L154.5,161.0 L131.5,139.0 L131.5,195.0 L185.5,163.8 Z"
      fill="${frontFaceRight}"/>

    <!-- 8. Central Faceted Upward Compass Arrow -->
    <polygon points="120,25 89,93 108.5,86 108.5,121.5 120,149" fill="${arrowLeft}"/>
    <polygon points="120,25 151,93 131.5,86 131.5,121.5 120,149" fill="${arrowRight}"/>
  </g>`;
}

// Variation 1: Primary Full-Color Isometric Emblem
const svgPrimary = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" fill="none">
  <rect width="240" height="240" rx="48" fill="#F6F5F2"/>
  <rect x="6" y="6" width="228" height="228" rx="42" stroke="#E4E1DA" stroke-width="2"/>
  ${buildMeridianIconGroup({})}
</svg>`;

// Variation 2: Horizontal Brand Lockup
const svgHorizontal = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 780 220" fill="none">
  <rect width="780" height="220" rx="28" fill="#F6F5F2"/>
  <rect x="4" y="4" width="772" height="212" rx="24" stroke="#E4E1DA" stroke-width="2"/>
  <g transform="translate(22, -10)">
    ${buildMeridianIconGroup({})}
  </g>
  <text x="252" y="116" fill="#0F523E" font-family="'Plus Jakarta Sans', 'Inter', system-ui, sans-serif" font-size="68" font-weight="800" letter-spacing="4">MERIDIAN</text>
  <rect x="254" y="134" width="176" height="36" rx="18" fill="#D95D24"/>
  <text x="342" y="158" text-anchor="middle" fill="#FFFFFF" font-family="'JetBrains Mono', monospace" font-size="17" font-weight="700" letter-spacing="2.5">TRADE OS</text>
  <text x="446" y="157" fill="#525856" font-family="'JetBrains Mono', monospace" font-size="12.5" font-weight="600" letter-spacing="0.8">B2B WHOLESALE &amp; FIELD INVENTORY</text>
</svg>`;

// Variation 3: Inverted Dark Mode App Icon
const svgDark = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" fill="none">
  <rect width="240" height="240" rx="48" fill="#121413"/>
  <rect x="6" y="6" width="228" height="228" rx="42" stroke="#2A2E2C" stroke-width="2"/>
  ${buildMeridianIconGroup({
    strokeColor: '#121413',
    strokeWidth: 2.8,
    roofTopLeft: '#FFFFFF',
    roofTopRight: '#E5E2DA',
    roofInnerWallLeft: '#A8A49B',
    roofInnerWallRight: '#BEB9B0',
    frontFaceLeft: '#F6F5F2',
    frontFaceRight: '#DCD8CE',
    mBevelLeft: '#FFFFFF',
    mBevelRight: '#E5E2DA',
    winWallLeft: '#A8A49B',
    winWallRight: '#E5E2DA',
    winShelfLeft: '#FFFFFF',
    winShelfRight: '#DCD8CE',
    winStrutTopLeft: '#FFFFFF',
    winStrutTopRight: '#DCD8CE',
    winStrutSideLeft: '#A8A49B',
    winStrutSideRight: '#969289',
    winUnderVLeft: '#A8A49B',
    winUnderVRight: '#969289',
    arrowLeft: '#E0652C',
    arrowRight: '#BD4C1B'
  })}
</svg>`;

// Variation 4: Monochrome Ink Stamp
const svgMonoInk = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" fill="none">
  <rect width="240" height="240" rx="36" fill="#FAF8F3"/>
  <rect x="6" y="6" width="228" height="228" rx="30" stroke="#121413" stroke-width="3"/>
  ${buildMeridianIconGroup({
    strokeColor: '#121413',
    strokeWidth: 2.8,
    roofTopLeft: '#FAF8F3',
    roofTopRight: '#FAF8F3',
    roofInnerWallLeft: '#FAF8F3',
    roofInnerWallRight: '#FAF8F3',
    frontFaceLeft: '#FAF8F3',
    frontFaceRight: '#FAF8F3',
    mBevelLeft: '#FAF8F3',
    mBevelRight: '#FAF8F3',
    winWallLeft: '#FAF8F3',
    winWallRight: '#FAF8F3',
    winShelfLeft: '#FAF8F3',
    winShelfRight: '#FAF8F3',
    winStrutTopLeft: '#FAF8F3',
    winStrutTopRight: '#FAF8F3',
    winStrutSideLeft: '#FAF8F3',
    winStrutSideRight: '#FAF8F3',
    winUnderVLeft: '#FAF8F3',
    winUnderVRight: '#FAF8F3',
    arrowLeft: '#FAF8F3',
    arrowRight: '#FAF8F3'
  })}
</svg>`;

// Variation 5: White Knockout Stamp
const svgMonoWhite = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" fill="none">
  <rect width="240" height="240" rx="36" fill="#0F523E"/>
  <rect x="6" y="6" width="228" height="228" rx="30" stroke="rgba(255,255,255,0.35)" stroke-width="2.5"/>
  ${buildMeridianIconGroup({
    strokeColor: '#FFFFFF',
    strokeWidth: 2.8,
    roofTopLeft: '#0F523E',
    roofTopRight: '#0F523E',
    roofInnerWallLeft: '#0F523E',
    roofInnerWallRight: '#0F523E',
    frontFaceLeft: '#0F523E',
    frontFaceRight: '#0F523E',
    mBevelLeft: '#0F523E',
    mBevelRight: '#0F523E',
    winWallLeft: '#0F523E',
    winWallRight: '#0F523E',
    winShelfLeft: '#0F523E',
    winShelfRight: '#0F523E',
    winStrutTopLeft: '#0F523E',
    winStrutTopRight: '#0F523E',
    winStrutSideLeft: '#0F523E',
    winStrutSideRight: '#0F523E',
    winUnderVLeft: '#0F523E',
    winUnderVRight: '#0F523E',
    arrowLeft: '#0F523E',
    arrowRight: '#0F523E'
  })}
</svg>`;

const brandDir = path.resolve('public/assets/brand');
const artifactDir = 'C:/Users/mike1/.gemini/antigravity/brain/16bf827c-f1ad-4096-ad44-c90e7cdc2218';

const files = [
  ['meridian-logo-primary.svg', svgPrimary],
  ['meridian-lockup-horizontal.svg', svgHorizontal],
  ['meridian-logo-dark.svg', svgDark],
  ['meridian-logo-mono-ink.svg', svgMonoInk],
  ['meridian-logo-mono-white.svg', svgMonoWhite]
];

for (const [name, content] of files) {
  fs.writeFileSync(path.join(brandDir, name), content, 'utf8');
  fs.writeFileSync(path.join(artifactDir, name), content, 'utf8');
}

await sharp(Buffer.from(svgPrimary)).resize(480, 480).png().toFile(path.join(artifactDir, 'scratch/preview_v1_primary.png'));
await sharp(Buffer.from(svgHorizontal)).resize(780, 220).png().toFile(path.join(artifactDir, 'scratch/preview_v2_horizontal.png'));
await sharp(Buffer.from(svgDark)).resize(480, 480).png().toFile(path.join(artifactDir, 'scratch/preview_v3_dark.png'));
await sharp(Buffer.from(svgMonoInk)).resize(480, 480).png().toFile(path.join(artifactDir, 'scratch/preview_v4_mono_ink.png'));
await sharp(Buffer.from(svgMonoWhite)).resize(480, 480).png().toFile(path.join(artifactDir, 'scratch/preview_v5_mono_white.png'));
console.log('Generated grid-calibrated 30-degree isometric SVGs and PNG previews.');
