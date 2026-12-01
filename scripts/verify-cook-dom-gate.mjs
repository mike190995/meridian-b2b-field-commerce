import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { createMeridianProdServer } from '../server/prod-server.mjs';

const LEGACY_BEIGE_RGBS = new Set([
  'rgb(247, 246, 242)',
  'rgb(239, 236, 230)',
  'rgb(229, 224, 213)'
]);

async function waitForPageReady(page) {
  await page.waitForLoadState('networkidle');
  await page.evaluate(async () => {
    if (document.fonts?.ready) await document.fonts.ready;
    const imgs = Array.from(document.querySelectorAll('img'));
    await Promise.all(
      imgs.map((img) => {
        if (img.complete) return Promise.resolve();
        img.loading = 'eager';
        return new Promise((resolve) => {
          img.addEventListener('load', resolve, { once: true });
          img.addEventListener('error', resolve, { once: true });
          setTimeout(resolve, 2500);
        });
      })
    );
  });
  await page.waitForTimeout(150);
}

async function auditCurrentScreen(page, screenId, viewport, allowSuperAdminEmail = false) {
  return page.evaluate(
    ({ screenId: id, isMobile, legacyRgbs, allowEmail }) => {
      const legacyBgHits = [];
      for (const el of document.querySelectorAll('*')) {
        const bg = window.getComputedStyle(el).backgroundColor;
        if (legacyRgbs.includes(bg)) {
          legacyBgHits.push({ tag: el.tagName, className: String(el.className || '').slice(0, 60), bg });
        }
      }

      const dockSmallTargets = [];
      if (isMobile) {
        const dock = document.querySelector('nav[aria-label="Primary Workspace Navigation"]');
        if (dock) {
          for (const btn of dock.querySelectorAll('button')) {
            const rect = btn.getBoundingClientRect();
            if (rect.width > 0 && (rect.width < 48 || rect.height < 48)) {
              dockSmallTargets.push({
                label: btn.innerText.trim(),
                width: Math.round(rect.width * 10) / 10,
                height: Math.round(rect.height * 10) / 10
              });
            }
          }
        }
      }

      const scrollWidth = document.documentElement.scrollWidth;
      const innerWidth = window.innerWidth;
      const horizontalOverflowPx = Math.max(0, scrollWidth - innerWidth);

      const brokenImages = [];
      for (const img of document.querySelectorAll('img')) {
        const style = window.getComputedStyle(img);
        if (style.display === 'none' || style.visibility === 'hidden') continue;
        if (!img.complete || img.naturalWidth === 0) {
          brokenImages.push(img.getAttribute('src') || 'unknown');
        }
      }

      let visibleText = document.body.innerText || '';
      if (allowEmail) {
        visibleText = visibleText.replace(/hello@senmizu\.com/gi, '');
      }
      const infraLeaks = [];
      const leakRegex = /\b(firestore|gcp\s+senmizu|senmizu)\b|watermark:/gi;
      let m;
      while ((m = leakRegex.exec(visibleText)) !== null) {
        infraLeaks.push(m[0]);
      }

      return {
        screenId: id,
        legacyBgCount: legacyBgHits.length,
        legacyBgSamples: legacyBgHits.slice(0, 3),
        dockSmallTargets,
        horizontalOverflowPx,
        brokenImages,
        infraLeaks
      };
    },
    {
      screenId,
      isMobile: viewport.width < 768,
      legacyRgbs: Array.from(LEGACY_BEIGE_RGBS),
      allowEmail: allowSuperAdminEmail
    }
  );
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

async function openAuthenticatedPage(browser, baseUrl, session, viewport) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 2 });
  await context.addInitScript(
    ({ token, user }) => {
      localStorage.setItem('meridian_session_token_v1', token);
      localStorage.setItem('meridian_session_user_v1', JSON.stringify(user));
    },
    session
  );
  const page = await context.newPage();
  await page.goto(baseUrl, { waitUntil: 'networkidle' });
  await waitForPageReady(page);
  return { context, page };
}

async function clickMobileDockTab(page, shortLabel) {
  const dock = page.locator('nav[aria-label="Primary Workspace Navigation"]');
  await dock.getByRole('button', { name: shortLabel }).click();
  await waitForPageReady(page);
}

async function clickDesktopRailTab(page, fullLabel) {
  await page.locator(`aside nav button[title="${fullLabel}"]`).click();
  await waitForPageReady(page);
}

async function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meridian-cook-gate-'));
  const dbPath = path.join(tmpDir, 'gate-db.json');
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
  const results = [];

  try {
    const mobileVp = { width: 390, height: 844 };
    const desktopVp = { width: 1440, height: 900 };

    // 1. Auth Portal (Mobile)
    {
      const ctx = await browser.newContext({ viewport: mobileVp, deviceScaleFactor: 2 });
      const page = await ctx.newPage();
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await waitForPageReady(page);
      results.push(await auditCurrentScreen(page, 'AuthPortal_390x844', mobileVp));
      await ctx.close();
    }

    // 2. Sales Rep (Mobile - all 5 tabs)
    {
      const repSession = await loginSession(baseUrl, 'mikerongordon@gmail.com', 'mike32550964');
      const { context, page } = await openAuthenticatedPage(browser, baseUrl, repSession, mobileVp);
      for (const tab of ['Catalog', 'Desk', 'On Hand', 'Clients', 'Cart']) {
        await clickMobileDockTab(page, tab);
        results.push(await auditCurrentScreen(page, `SalesRep_${tab}_390x844`, mobileVp));
      }
      await context.close();
    }

    // 3. Org Admin (Mobile - all 5 tabs)
    {
      const adminSession = await loginSession(baseUrl, 'mike190995@gmail.com', 'mike32550964');
      const { context, page } = await openAuthenticatedPage(browser, baseUrl, adminSession, mobileVp);
      for (const tab of ['Overview', 'Quotes', 'Inventory', 'Intake', 'Accounts']) {
        await clickMobileDockTab(page, tab);
        results.push(await auditCurrentScreen(page, `Admin_${tab}_390x844`, mobileVp));
      }
      await context.close();

      // 4. Org Admin (Desktop - all 5 tabs)
      const desk = await openAuthenticatedPage(browser, baseUrl, adminSession, desktopVp);
      for (const fullLabel of [
        'Overview',
        'Quote Approvals',
        'Master Inventory',
        'Purchase Intake',
        'Accounts & ERP'
      ]) {
        await clickDesktopRailTab(desk.page, fullLabel);
        results.push(await auditCurrentScreen(desk.page, `Admin_${fullLabel}_1440x900`, desktopVp));
      }
      await desk.context.close();
    }

    // 5. Super Admin (Mobile - all 4 tabs)
    {
      const saSession = await loginSession(baseUrl, 'hello@senmizu.com', 'mike32550964');
      const { context, page } = await openAuthenticatedPage(browser, baseUrl, saSession, mobileVp);
      for (const tab of ['Sign-Ups', 'Accounts', 'Tenants', 'Audit Log']) {
        await clickMobileDockTab(page, tab);
        results.push(await auditCurrentScreen(page, `SuperAdmin_${tab}_390x844`, mobileVp, true));
      }
      await context.close();
    }
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  const summary = {
    screensChecked: results.length,
    totalLegacyBgHits: results.reduce((s, r) => s + r.legacyBgCount, 0),
    totalDockSmallTargets: results.reduce((s, r) => s + r.dockSmallTargets.length, 0),
    totalHorizontalOverflows: results.filter((r) => r.horizontalOverflowPx > 0).length,
    totalBrokenImages: results.reduce((s, r) => s + r.brokenImages.length, 0),
    totalInfraLeaks: results.reduce((s, r) => s + r.infraLeaks.length, 0),
    failures: results.filter(
      (r) =>
        r.legacyBgCount > 0 ||
        r.dockSmallTargets.length > 0 ||
        r.horizontalOverflowPx > 0 ||
        r.brokenImages.length > 0 ||
        r.infraLeaks.length > 0
    )
  };

  console.log(JSON.stringify(summary, null, 2));
  if (summary.failures.length > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('[COOK DOM GATE ERROR]:', err);
  process.exit(1);
});
