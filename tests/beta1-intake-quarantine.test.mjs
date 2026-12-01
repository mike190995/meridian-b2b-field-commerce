import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import {
  IMMEDIATE_PAYMENT_TENDERS,
  computeVatBreakdown,
  generateUuidV7
} from '../src/domain/currency-uom.js';
import { createMeridianApiMiddleware } from '../server/api-middleware.mjs';
import { resetMemoizedGeminiModel } from '../server/gemini-intake.mjs';

function invokeApi(middleware, method, url, body = null, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = new EventEmitter();
    req.method = method;
    req.url = url;
    req.headers = {
      'content-type': 'application/json',
      ...headers
    };
    const res = {
      statusCode: 200,
      headers: {},
      setHeader(k, v) {
        this.headers[k] = v;
      },
      end(payload) {
        try {
          resolve({
            statusCode: this.statusCode,
            json: payload ? JSON.parse(payload) : null
          });
        } catch (err) {
          reject(err);
        }
      }
    };

    middleware(req, res, (err) => {
      if (err) reject(err);
      else resolve({ statusCode: 404, json: null });
    });

    if (body !== null) {
      req.emit('data', Buffer.from(JSON.stringify(body), 'utf8'));
    }
    req.emit('end');
  });
}

function makeValidWebpBuffer(byteLength = 64) {
  const buf = Buffer.alloc(Math.max(20, byteLength), 0);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(buf.length - 8, 4);
  buf.write('WEBP', 8, 'ascii');
  buf.write('VP8 ', 12, 'ascii');
  return buf;
}

function createIsolatedEnv(t, extraOptions = {}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meridian-beta1-test-'));
  t.after(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
  const dbPath = path.join(tmpDir, 'test-db.json');
  const uploadsDir = path.join(tmpDir, 'uploads');
  const api = createMeridianApiMiddleware({
    dbPath,
    uploadsDir,
    skipCloudSync: true,
    allowResetInTest: true,
    ...extraOptions
  });
  return { api, tmpDir, dbPath, uploadsDir };
}

async function loginAs(api, email) {
  const res = await invokeApi(api, 'POST', '/api/v1/auth/login', {
    email,
    password: 'mike32550964'
  });
  assert.equal(res.statusCode, 200);
  return res.json.token;
}

test('Beta 1.1: Strict Auth enforces HTTP 401 on unauthenticated /api/v1/bootstrap', async (t) => {
  const { api } = createIsolatedEnv(t, { enforceStrictAuth: true });

  const unauthRes = await invokeApi(api, 'GET', '/api/v1/bootstrap');
  assert.equal(unauthRes.statusCode, 401);

  const repToken = await loginAs(api, 'mikerongordon@gmail.com');
  const authRes = await invokeApi(api, 'GET', '/api/v1/bootstrap', null, {
    authorization: `Bearer ${repToken}`
  });
  assert.equal(authRes.statusCode, 200);
  assert.equal(authRes.json.data.viewerRole, 'SALES_REP');
});

test('Beta 1.2: Split Checkout enforces 4 immediate tenders, rejects live NET_TERMS/CONSIGNMENT, coerces offline replay, and computes 12.5% VAT', async (t) => {
  const { api } = createIsolatedEnv(t, { enforceStrictAuth: true });
  const repToken = await loginAs(api, 'mikerongordon@gmail.com');
  const authHeaders = { authorization: `Bearer ${repToken}` };

  const vatCheck = computeVatBreakdown(1000, 0.125);
  assert.equal(vatCheck.vatAmountTtd, 125);
  assert.equal(vatCheck.totalWithVatTtd, 1125);

  const baseLine = {
    sku: 'FAN-10W',
    title: '10" BreezePro Desk Fan',
    uom: 'UNIT',
    qty: 1,
    casePackQty: 6,
    unitPriceBaseTtd: 160,
    requestedWorkflow: 'WF1_ON_HAND_IMMEDIATE'
  };

  // 1. Reject CONSIGNMENT with 400
  const consignRes = await invokeApi(
    api,
    'POST',
    '/api/v1/orders/split',
    {
      customerId: 'cust_bess_hardware',
      idempotencyKey: generateUuidV7(),
      paymentMethod: 'CONSIGNMENT',
      lines: [baseLine]
    },
    authHeaders
  );
  assert.equal(consignRes.statusCode, 400);
  assert.equal(consignRes.json.code, 'CONSIGNMENT_UNSUPPORTED');

  // 2. Reject live NET_TERMS on WF1 with 400
  const netLiveRes = await invokeApi(
    api,
    'POST',
    '/api/v1/orders/split',
    {
      customerId: 'cust_bess_hardware',
      idempotencyKey: generateUuidV7(),
      paymentMethod: 'NET_TERMS',
      lines: [baseLine]
    },
    authHeaders
  );
  assert.equal(netLiveRes.statusCode, 400);
  assert.equal(netLiveRes.json.code, 'NET_TERMS_WAREHOUSE_ONLY');

  // 3. Coerce offlineReplay: true with legacy NET_TERMS to CASH_ON_DELIVERY
  const netReplayRes = await invokeApi(
    api,
    'POST',
    '/api/v1/orders/split',
    {
      customerId: 'cust_bess_hardware',
      idempotencyKey: generateUuidV7(),
      paymentMethod: 'NET_TERMS',
      offlineReplay: true,
      lines: [baseLine]
    },
    authHeaders
  );
  assert.equal(netReplayRes.statusCode, 200);
  assert.equal(netReplayRes.json.createdDocuments.onHandReceipt.paymentMethod, 'CASH_ON_DELIVERY');
  assert.equal(netReplayRes.json.createdDocuments.onHandReceipt.coercedFromOfflineNetTerms, true);

  // 4. Verify all 4 immediate tenders + paymentReference + 12.5% VAT breakdown
  for (const tender of IMMEDIATE_PAYMENT_TENDERS) {
    const res = await invokeApi(
      api,
      'POST',
      '/api/v1/orders/split',
      {
        customerId: 'cust_bess_hardware',
        idempotencyKey: generateUuidV7(),
        paymentMethod: tender,
        paymentReference: tender === 'CASH_ON_DELIVERY' ? '' : `REF-${tender}`,
        lines: [baseLine]
      },
      authHeaders
    );
    assert.equal(res.statusCode, 200);
    const rcp = res.json.createdDocuments.onHandReceipt;
    assert.equal(rcp.paymentMethod, tender);
    assert.equal(rcp.totalBaseTtd, 160);
    assert.equal(rcp.vatAmountTtd, 20);
    assert.equal(rcp.totalWithVatTtd, 180);
  }
});

test('Beta 1.3 & 1.4: Quote settlementTerms + VAT-inclusive QuickBooks sync, and non-destructive Product Upsert', async (t) => {
  const { api } = createIsolatedEnv(t, { enforceStrictAuth: true });
  const adminToken = await loginAs(api, 'mike190995@gmail.com');
  const authHeaders = { authorization: `Bearer ${adminToken}` };

  // Approve QT-8840 with prepaid BANK_WIRE_TRANSFER -> QuickBooks amountBaseTtd must include 12.5% VAT and credit balance must not increase
  const beforeBoot = await invokeApi(api, 'GET', '/api/v1/bootstrap', null, authHeaders);
  const qt8840 = beforeBoot.json.data.quotes.find((q) => q.id === 'QT-8840');
  const custBefore = beforeBoot.json.data.customers.find((c) => c.id === qt8840.customerId);

  const approvePrepaid = await invokeApi(
    api,
    'POST',
    '/api/v1/quotes/approve',
    {
      quoteId: 'QT-8840',
      targetAdapter: 'QBO_OAUTH2',
      settlementTerms: 'BANK_WIRE_TRANSFER'
    },
    authHeaders
  );
  assert.equal(approvePrepaid.statusCode, 200);
  const approvedQt = approvePrepaid.json.approvedQuote;
  assert.equal(approvedQt.settlementTerms, 'BANK_WIRE_TRANSFER');
  assert.equal(
    approvedQt.totalWithVatTtd,
    computeVatBreakdown(approvedQt.totalBaseTtd, 0.125).totalWithVatTtd
  );

  const qbEntry = approvePrepaid.json.data.quickbooksSyncLog[0];
  assert.equal(qbEntry.amountBaseTtd, approvedQt.totalWithVatTtd);

  const custAfterPrepaid = approvePrepaid.json.data.customers.find((c) => c.id === qt8840.customerId);
  assert.equal(
    custAfterPrepaid.balanceTtd,
    custBefore.balanceTtd,
    'Prepaid settlementTerms must not add to buyer Net-Terms credit balance'
  );

  // Non-destructive product edit: omitting stock counts preserves warehouseStockUnits, onHandStockUnits, and damagedStockUnits
  const fan12Before = approvePrepaid.json.data.products.find((p) => p.sku === 'FAN-12B');
  const upsertRes = await invokeApi(
    api,
    'POST',
    '/api/v1/products/upsert',
    {
      sku: 'FAN-12B',
      title: '12" Hurricane High-Velocity Table Fan (Rev B)',
      unitPriceTtd: 235
    },
    authHeaders
  );
  assert.equal(upsertRes.statusCode, 200);
  const fan12After = upsertRes.json.product;
  assert.equal(fan12After.title, '12" Hurricane High-Velocity Table Fan (Rev B)');
  assert.equal(fan12After.warehouseStockUnits, fan12Before.warehouseStockUnits);
  assert.equal(fan12After.onHandStockUnits, fan12Before.onHandStockUnits);
  assert.equal(fan12After.damagedStockUnits, fan12Before.damagedStockUnits);
});

test('Beta 1.5: Media Upload validates RIFF WebP magic bytes, 512 KiB ceiling, and Cloud Run GCS fail-closed', async (t) => {
  const { api } = createIsolatedEnv(t, { enforceStrictAuth: true });
  const adminToken = await loginAs(api, 'mike190995@gmail.com');
  const authHeaders = { authorization: `Bearer ${adminToken}` };

  // 1. Valid WebP succeeds locally
  const validWebp = makeValidWebpBuffer(128).toString('base64');
  const okRes = await invokeApi(
    api,
    'POST',
    '/api/v1/media/upload',
    {
      skuHint: 'FAN-10W',
      mimeType: 'image/webp',
      dataBase64: validWebp
    },
    authHeaders
  );
  assert.equal(okRes.statusCode, 200);
  assert.match(okRes.json.imageUrl, /^\/uploads\/products\/fan-10w-.*\.webp$/);

  // 2. Non-WebP magic bytes rejected with 400
  const fakePng = Buffer.from('89504e470d0a1a0a0000000d4948445200000001', 'hex').toString('base64');
  const badMagicRes = await invokeApi(
    api,
    'POST',
    '/api/v1/media/upload',
    {
      skuHint: 'FAN-10W',
      mimeType: 'image/webp',
      dataBase64: fakePng
    },
    authHeaders
  );
  assert.equal(badMagicRes.statusCode, 400);
  assert.equal(badMagicRes.json.code, 'UNSUPPORTED_MEDIA_TYPE');

  // 3. > 512 KiB WebP rejected with 413
  const hugeWebp = makeValidWebpBuffer(530 * 1024).toString('base64');
  const hugeRes = await invokeApi(
    api,
    'POST',
    '/api/v1/media/upload',
    {
      skuHint: 'FAN-10W',
      mimeType: 'image/webp',
      dataBase64: hugeWebp
    },
    authHeaders
  );
  assert.equal(hugeRes.statusCode, 413);
  assert.equal(hugeRes.json.code, 'MEDIA_PAYLOAD_TOO_LARGE');

  // 4. Cloud Run (K_SERVICE set) without GCS_MEDIA_BUCKET fails closed with 503
  const prevKService = process.env.K_SERVICE;
  const prevBucket = process.env.GCS_MEDIA_BUCKET;
  process.env.K_SERVICE = 'meridian-website';
  delete process.env.GCS_MEDIA_BUCKET;
  try {
    const cloudFailRes = await invokeApi(
      api,
      'POST',
      '/api/v1/media/upload',
      {
        skuHint: 'FAN-10W',
        mimeType: 'image/webp',
        dataBase64: validWebp
      },
      authHeaders
    );
    assert.equal(cloudFailRes.statusCode, 503);
    assert.equal(cloudFailRes.json.code, 'MEDIA_STORAGE_UNCONFIGURED');
  } finally {
    if (prevKService === undefined) delete process.env.K_SERVICE;
    else process.env.K_SERVICE = prevKService;
    if (prevBucket !== undefined) process.env.GCS_MEDIA_BUCKET = prevBucket;
  }
});

test('Beta 1.6: AI Purchase Intake handles 503 missing key, 404 fallback model memoization, and 429 monthly org quota', async (t) => {
  resetMemoizedGeminiModel();

  // 1. Missing GEMINI_API_KEY -> 503 AI_UNAVAILABLE
  const noKeyEnv = createIsolatedEnv(t, { enforceStrictAuth: true, geminiApiKey: '' });
  const prevGemKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    const adminTokenNoKey = await loginAs(noKeyEnv.api, 'mike190995@gmail.com');
    const res503 = await invokeApi(
      noKeyEnv.api,
      'POST',
      '/api/v1/ai/purchase-intake',
      { pages: [{ dataBase64: makeValidWebpBuffer(64).toString('base64') }] },
      { authorization: `Bearer ${adminTokenNoKey}` }
    );
    assert.equal(res503.statusCode, 503);
    assert.equal(res503.json.code, 'AI_UNAVAILABLE');
  } finally {
    if (prevGemKey !== undefined) process.env.GEMINI_API_KEY = prevGemKey;
  }

  // 2. Primary model 404 -> falls back to second model & memoizes it on next call
  const calledEndpoints = [];
  const mockFetch = async (url) => {
    calledEndpoints.push(String(url));
    if (String(url).includes('gemini-3.5-flash-lite')) {
      return new Response('Model gemini-3.5-flash-lite not found', { status: 404 });
    }
    return new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    supplierName: 'Atlantic HVAC Distributors',
                    invoiceNumber: 'INV-ATL-902',
                    invoiceDate: '2026-11-18',
                    currency: 'TTD',
                    lines: [
                      {
                        matchStatus: 'EXISTING_SKU',
                        matchedSku: 'FAN-10W',
                        productName: '10" BreezePro Oscillating Desk Fan',
                        unitsPerCase: 6,
                        billedQty: 18,
                        goodReceivedQty: 16,
                        damagedReceivedQty: 2,
                        damageConditionNotes: '2 outer cartons crushed on pallet corner',
                        unitCostInInvoiceCurrency: 110,
                        confidence: 0.96
                      }
                    ]
                  })
                }
              ]
            }
          }
        ]
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const prevCap = process.env.MERIDIAN_AI_MONTHLY_CAP_PER_ORG;
  process.env.MERIDIAN_AI_MONTHLY_CAP_PER_ORG = '2';
  try {
    const aiEnv = createIsolatedEnv(t, {
      enforceStrictAuth: true,
      geminiApiKey: 'test-paid-tier1-key',
      fetchImpl: mockFetch
    });
    const adminToken = await loginAs(aiEnv.api, 'mike190995@gmail.com');
    const headers = { authorization: `Bearer ${adminToken}` };
    const pagePayload = { pages: [{ dataBase64: makeValidWebpBuffer(64).toString('base64') }] };

    // Call #1 hits 3.5-flash-lite (404), then succeeds on 3.1-flash-lite-preview and memoizes it
    const parse1 = await invokeApi(aiEnv.api, 'POST', '/api/v1/ai/purchase-intake', pagePayload, headers);
    assert.equal(parse1.statusCode, 200);
    assert.equal(parse1.json.modelUsed, 'gemini-3.1-flash-lite-preview');
    assert.equal(parse1.json.receipt.lines[0].goodReceivedQty, 16);
    assert.equal(parse1.json.receipt.lines[0].damagedReceivedQty, 2);
    assert.equal(calledEndpoints.length, 2);

    // Call #2 goes straight to memoized gemini-3.1-flash-lite-preview (1 fetch call, not 2)
    const parse2 = await invokeApi(aiEnv.api, 'POST', '/api/v1/ai/purchase-intake', pagePayload, headers);
    assert.equal(parse2.statusCode, 200);
    assert.equal(calledEndpoints.length, 3, 'Memoized working model must skip previously 404 model');

    // Call #3 exceeds monthly cap of 2 -> 429 AI_QUOTA_EXCEEDED
    const parse3 = await invokeApi(aiEnv.api, 'POST', '/api/v1/ai/purchase-intake', pagePayload, headers);
    assert.equal(parse3.statusCode, 429);
    assert.equal(parse3.json.code, 'AI_QUOTA_EXCEEDED');
  } finally {
    resetMemoizedGeminiModel();
    if (prevCap === undefined) delete process.env.MERIDIAN_AI_MONTHLY_CAP_PER_ORG;
    else process.env.MERIDIAN_AI_MONTHLY_CAP_PER_ORG = prevCap;
  }
});

test('Beta 1.7 & 1.8: Purchase Intake Commit, Quarantine RESTORE_SELLABLE / WRITE_OFF_CLAIM invariants, idempotency, and Sales Rep RBAC stripping', async (t) => {
  const { api } = createIsolatedEnv(t, { enforceStrictAuth: true });
  const adminToken = await loginAs(api, 'mike190995@gmail.com');
  const repToken = await loginAs(api, 'mikerongordon@gmail.com');
  const adminHeaders = { authorization: `Bearer ${adminToken}` };
  const repHeaders = { authorization: `Bearer ${repToken}` };

  const boot0 = await invokeApi(api, 'GET', '/api/v1/bootstrap', null, adminHeaders);
  const fan10Init = boot0.json.data.products.find((p) => p.sku === 'FAN-10W');

  // 1. Commit supplier receipt with 15 good + 4 damaged units (plus idempotent replay check)
  const commitKey = generateUuidV7();
  const commitBody = {
    idempotencyKey: commitKey,
    supplierName: 'Atlantic HVAC Distributors',
    invoiceNumber: 'INV-ATL-950',
    lines: [
      {
        matchStatus: 'EXISTING_SKU',
        matchedSku: 'FAN-10W',
        productName: '10" BreezePro Oscillating Desk Fan',
        unitsPerCase: 6,
        goodReceivedQty: 15,
        damagedReceivedQty: 4,
        damageConditionNotes: 'Water-stained cartons with cracked grille',
        unitCostTtd: 108,
        selected: true
      }
    ]
  };

  const commit1 = await invokeApi(api, 'POST', '/api/v1/inventory/intake-commit', commitBody, adminHeaders);
  assert.equal(commit1.statusCode, 200);
  assert.equal(commit1.json.totalGoodCommitted, 15);
  assert.equal(commit1.json.totalDamagedQuarantined, 4);
  const qrnId = commit1.json.createdQuarantineIds[0];
  assert.ok(qrnId);

  // Replay identical idempotencyKey -> zero duplicate stock addition
  const commit2 = await invokeApi(api, 'POST', '/api/v1/inventory/intake-commit', commitBody, adminHeaders);
  assert.equal(commit2.statusCode, 200);
  assert.equal(commit2.json.idempotentReplay, true);

  const fanAfterCommit = commit2.json.data.products.find((p) => p.sku === 'FAN-10W');
  assert.equal(fanAfterCommit.warehouseStockUnits, fan10Init.warehouseStockUnits + 15);
  assert.equal(fanAfterCommit.damagedStockUnits, (fan10Init.damagedStockUnits || 0) + 4);

  // 2. Resolve 2 units via RESTORE_SELLABLE -> warehouseStockUnits +2, damagedStockUnits -2
  const restoreRes = await invokeApi(
    api,
    'POST',
    '/api/v1/inventory/quarantine-resolve',
    {
      idempotencyKey: generateUuidV7(),
      quarantineId: qrnId,
      action: 'RESTORE_SELLABLE',
      qty: 2,
      notes: 'Replaced outer cartons; motors tested OK'
    },
    adminHeaders
  );
  assert.equal(restoreRes.statusCode, 200);
  const fanAfterRestore = restoreRes.json.data.products.find((p) => p.sku === 'FAN-10W');
  assert.equal(fanAfterRestore.warehouseStockUnits, fan10Init.warehouseStockUnits + 17);
  assert.equal(fanAfterRestore.damagedStockUnits, (fan10Init.damagedStockUnits || 0) + 2);

  // 3. Resolve remaining 2 units via WRITE_OFF_CLAIM -> warehouseStockUnits unchanged, damagedStockUnits -2, status WRITTEN_OFF
  const writeOffRes = await invokeApi(
    api,
    'POST',
    '/api/v1/inventory/quarantine-resolve',
    {
      idempotencyKey: generateUuidV7(),
      quarantineId: qrnId,
      action: 'WRITE_OFF_CLAIM',
      qty: 2,
      notes: 'Supplier credit claim #CLM-950 filed for cracked grilles'
    },
    adminHeaders
  );
  assert.equal(writeOffRes.statusCode, 200);
  assert.equal(writeOffRes.json.quarantineRecord.status, 'WRITTEN_OFF');
  assert.equal(writeOffRes.json.quarantineRecord.remainingUnits, 0);
  const fanAfterWriteOff = writeOffRes.json.data.products.find((p) => p.sku === 'FAN-10W');
  assert.equal(fanAfterWriteOff.warehouseStockUnits, fan10Init.warehouseStockUnits + 17);
  assert.equal(fanAfterWriteOff.damagedStockUnits, fan10Init.damagedStockUnits || 0);

  // 4. Verify SALES_REP bootstrap strictly strips costPriceTtd, damagedStockUnits, quarantineRecords, and quarantine ledger events
  const repBoot = await invokeApi(api, 'GET', '/api/v1/bootstrap', null, repHeaders);
  assert.equal(repBoot.statusCode, 200);
  const repData = repBoot.json.data;
  assert.deepEqual(repData.quarantineRecords, []);
  for (const p of repData.products) {
    assert.equal(p.costPriceTtd, undefined);
    assert.equal(p.damagedStockUnits, undefined);
  }
  const leakedQuarantineEvents = repData.inventoryLedger.filter((e) =>
    ['PURCHASE_INTAKE_DAMAGED', 'QUARANTINE_RESTORE_SELLABLE', 'QUARANTINE_WRITE_OFF'].includes(
      e.eventType
    )
  );
  assert.equal(leakedQuarantineEvents.length, 0);
});
