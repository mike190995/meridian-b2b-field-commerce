import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createMeridianProdServer } from '../server/prod-server.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

function parseRoundArg() {
  const idx = process.argv.indexOf('--round');
  if (idx !== -1 && process.argv[idx + 1]) {
    return process.argv[idx + 1].trim();
  }
  return 'r01';
}

async function waitForReady(page) {
  await page.waitForLoadState('networkidle');
  await page.evaluate(async () => {
    if (document.fonts?.ready) await document.fonts.ready;
    for (const img of document.querySelectorAll('img')) {
      img.loading = 'eager';
    }
    const imgs = Array.from(document.querySelectorAll('img'));
    await Promise.all(
      imgs.map((img) => {
        if (img.complete && img.naturalWidth > 0) return Promise.resolve();
        return new Promise((resolve) => {
          img.addEventListener('load', resolve, { once: true });
          img.addEventListener('error', resolve, { once: true });
          setTimeout(resolve, 2500);
        });
      })
    );
  });
  await page.waitForTimeout(200);
}

async function hideTransientToast(page) {
  await page.evaluate(() => {
    for (const el of document.querySelectorAll('div.fixed.pointer-events-none')) {
      el.style.display = 'none';
    }
  });
}

async function loginSession(baseUrl, email, password) {
  const res = await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password })
  });
  const json = await res.json();
  if (!res.ok || json.status !== 'ok') {
    throw new Error(`Login failed for ${email}: ${json.message || res.status}`);
  }
  return { token: json.token, user: json.user };
}

async function openAuthedPage(browser, baseUrl, session, viewport, extraLocalStorage = {}) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 2 });
  await context.addInitScript(
    ({ token, user, extra }) => {
      localStorage.setItem('meridian_session_token_v1', token);
      localStorage.setItem('meridian_session_user_v1', JSON.stringify(user));
      for (const [k, v] of Object.entries(extra)) {
        localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v));
      }
    },
    { token: session.token, user: session.user, extra: extraLocalStorage }
  );
  const page = await context.newPage();
  await page.goto(baseUrl, { waitUntil: 'networkidle' });
  await waitForReady(page);
  return { context, page };
}

async function clickMobileTab(page, shortLabel) {
  const dock = page.locator('nav[aria-label="Primary Workspace Navigation"]');
  await dock.getByRole('button', { name: shortLabel }).click();
  await waitForReady(page);
}

async function drawBuyerSignature(page) {
  const canvas = page.locator('canvas').first();
  await canvas.scrollIntoViewIfNeeded();
  const box = await canvas.boundingBox();
  if (!box) return;
  const startX = box.x + box.width * 0.18;
  const startY = box.y + box.height * 0.62;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + 45, startY - 22, { steps: 6 });
  await page.mouse.move(startX + 95, startY + 8, { steps: 6 });
  await page.mouse.move(startX + 155, startY - 16, { steps: 6 });
  await page.mouse.move(startX + 205, startY - 4, { steps: 6 });
  await page.mouse.up();
}

const STAGED_INTAKE_DRAFT = {
  supplierName: 'Guangzhou BreezePro Industrial Electric',
  invoiceNumber: 'SUP-INV-7842',
  invoiceDate: '2026-11-18',
  pdfTruncatedNotice: null,
  lines: [
    {
      lineId: 'staged-line-1',
      matchType: 'EXISTING_SKU',
      matchedSku: 'FAN-12B',
      title: '12" Hurricane High-Velocity Floor Fan',
      category: 'Cooling & HVAC',
      uom: 'UNIT',
      casePackQty: 4,
      billedQty: 24,
      goodReceivedQty: 22,
      damagedReceivedQty: 2,
      damageConditionNotes: 'Crushed outer carton & dented grill on 2 units; hold for supplier claim.',
      unitCostBaseTtd: 166,
      suggestedUnitPriceTtd: 245,
      confidence: 0.98,
      selected: true
    },
    {
      lineId: 'staged-line-2',
      matchType: 'EXISTING_SKU',
      matchedSku: 'LED-FLD-200',
      title: '200W IP66 Architectural Die-Cast Floodlight',
      category: 'Industrial Lighting',
      uom: 'UNIT',
      casePackQty: 4,
      billedQty: 12,
      goodReceivedQty: 12,
      damagedReceivedQty: 0,
      damageConditionNotes: '',
      unitCostBaseTtd: 330,
      suggestedUnitPriceTtd: 490,
      confidence: 0.96,
      selected: true
    }
  ]
};

async function main() {
  const round = parseRoundArg();
  const outDir = path.join(ROOT_DIR, 'cook', 'stills', round);
  fs.mkdirSync(outDir, { recursive: true });

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meridian-cook-capture-'));
  const dbPath = path.join(tmpDir, 'capture-db.json');
  const uploadsDir = path.join(tmpDir, 'uploads');
  fs.mkdirSync(uploadsDir, { recursive: true });

  const server = createMeridianProdServer({
    dbPath,
    uploadsDir,
    skipCloudSync: true,
    allowResetInTest: true
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const browser = await chromium.launch({ headless: true });

  try {
    const mobileVp = { width: 390, height: 844 };
    const desktopVp = { width: 1440, height: 900 };

    // S01: Clean Auth Portal (390x844)
    {
      const ctx = await browser.newContext({ viewport: mobileVp, deviceScaleFactor: 2 });
      const page = await ctx.newPage();
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await waitForReady(page);
      await page.screenshot({ path: path.join(outDir, '01-auth-portal-mobile.png') });
      await ctx.close();
    }

    // S02, S03, S04: Sales Rep Mobile Flows
    {
      const repSession = await loginSession(baseUrl, 'mikerongordon@gmail.com', 'mike32550964');
      const { context, page } = await openAuthedPage(browser, baseUrl, repSession, mobileVp);

      // S02: Sales Rep -> Catalog
      await hideTransientToast(page);
      await page.screenshot({ path: path.join(outDir, '02-rep-catalog-mobile.png') });

      // Pre-load reorder -> switches to Cart; bump first line +1 CASE so cart splits WF1 + WF2
      await page.getByRole('button', { name: 'Pre-Load Reorder' }).click();
      await waitForReady(page);
      await page.locator('.hardware-trough button', { hasText: '+' }).first().click();
      await page.waitForTimeout(150);

      // Select Company Cheque tender + fill Payment Reference + draw WebP buyer signature
      await page.getByRole('button', { name: /Company Cheque/i }).click();
      await page.getByPlaceholder(/Cheque|Reference/i).fill('CHQ-884920');
      await drawBuyerSignature(page);
      await hideTransientToast(page);

      // Scroll so Settlement VAT breakdown + 4 tender cards + Payment Reference + Signature + CTA bottom clear dock
      await page.evaluate(() => {
        const aside = document.querySelector('aside.bezel-outer');
        if (aside) {
          const rect = aside.getBoundingClientRect();
          const dockSafeHeight = window.innerHeight - 86;
          const desiredTop =
            rect.height <= dockSafeHeight - 64
              ? window.scrollY + rect.top - 72
              : window.scrollY + rect.bottom - dockSafeHeight + 16;
          window.scrollTo({ top: Math.max(0, desiredTop), behavior: 'instant' });
        }
      });
      await page.waitForTimeout(150);
      await page.screenshot({ path: path.join(outDir, '03-rep-cart-tenders-mobile.png') });

      // S04: Complete Hybrid Split Checkout -> PrintableOnHandReceiptModal
      await page.getByRole('button', { name: /Complete Immediate Sale & Submit Quote/i }).click();
      await page.waitForSelector('text=Company Cheque', { timeout: 5000 });
      await page.waitForTimeout(250);
      await hideTransientToast(page);
      await page.screenshot({ path: path.join(outDir, '04-rep-split-receipt-mobile.png') });
      await context.close();
    }

    // S05, S06, S07, S08, S09: Org Admin Mobile & Desktop Flows
    {
      const adminSession = await loginSession(baseUrl, 'mike190995@gmail.com', 'mike32550964');
      const { context, page } = await openAuthedPage(browser, baseUrl, adminSession, mobileVp, {
        meridian_purchase_intake_draft_v1: STAGED_INTAKE_DRAFT
      });

      // S05: Admin -> Overview (Mobile)
      await hideTransientToast(page);
      await page.screenshot({ path: path.join(outDir, '05-admin-overview-mobile.png') });

      // S07: Admin -> Inventory (Mobile)
      await clickMobileTab(page, 'Inventory');
      await hideTransientToast(page);
      await page.screenshot({ path: path.join(outDir, '07-admin-inventory-mobile.png') });

      // S09: Admin -> QuarantineResolveModal (QRN-3001)
      await page.getByRole('button', { name: /Resolve Quarantine/i }).first().click();
      await page.waitForTimeout(200);
      const notesInput = page.getByPlaceholder(/Repackaged|Credit Note/i).first();
      if (await notesInput.count()) {
        await notesInput.fill('Repackaged in new outer carton; bench tested OK for warehouse stock.');
        await notesInput.evaluate((el) => el.blur());
      }
      await hideTransientToast(page);
      await page.screenshot({ path: path.join(outDir, '09-admin-quarantine-modal-mobile.png') });
      await page.getByRole('button', { name: 'Cancel' }).click();
      await page.waitForTimeout(200);

      // S08: Admin -> Intake (Staged Supplier Invoice with Good vs. Damaged Quarantine Split)
      await clickMobileTab(page, 'Intake');
      await hideTransientToast(page);
      await page.evaluate(() => {
        const inputs = Array.from(document.querySelectorAll('label'));
        const supLabel = inputs.find((l) => /Supplier Name/i.test(l.textContent || ''));
        const card = supLabel?.closest('.bezel-outer') || supLabel;
        if (card) {
          const rect = card.getBoundingClientRect();
          window.scrollTo({ top: Math.max(0, window.scrollY + rect.top - 74), behavior: 'instant' });
        }
      });
      await page.waitForTimeout(150);
      await page.screenshot({ path: path.join(outDir, '08-admin-intake-mobile.png') });
      await context.close();

      // S06: Admin -> Overview (Desktop 1440x900)
      const desk = await openAuthedPage(browser, baseUrl, adminSession, desktopVp);
      await hideTransientToast(desk.page);
      await desk.page.screenshot({ path: path.join(outDir, '06-admin-overview-desktop.png') });
      await desk.context.close();
    }

    // S10: Super Admin -> Sign-Ups (Mobile 390x844)
    {
      const saSession = await loginSession(baseUrl, 'hello@senmizu.com', 'mike32550964');
      const { context, page } = await openAuthedPage(browser, baseUrl, saSession, mobileVp);
      await hideTransientToast(page);
      await page.screenshot({ path: path.join(outDir, '10-super-admin-mobile.png') });
      await context.close();
    }

    const files = fs.readdirSync(outDir).filter((f) => f.endsWith('.png')).sort();
    console.log(JSON.stringify({ round, outDir, capturedCount: files.length, files }, null, 2));
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('[COOK CAPTURE ERROR]:', err);
  process.exit(1);
});
