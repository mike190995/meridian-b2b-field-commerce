import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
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

function makeIsolatedEnv(t, extraOptions = {}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meridian-org-iso-test-'));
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

async function loginAs(api, email, password = 'mike32550964') {
  const res = await invokeApi(api, 'POST', '/api/v1/auth/login', {
    email,
    password
  });
  assert.equal(res.statusCode, 200, `Login failed for ${email}: ${JSON.stringify(res.json)}`);
  return res.json.token;
}

async function provisionOrgBAccounts(api) {
  const saToken = await loginAs(api, 'hello@senmizu.com');

  const adminSignup = await invokeApi(api, 'POST', '/api/v1/auth/signup', {
    name: 'Org B Admin',
    email: 'admin@demerara.gy',
    password: 'mike32550964',
    requestedRole: 'ADMIN',
    orgId: 'org_demerara_gy',
    organizationName: 'Demerara Wholesale Ltd.',
    acceptedPrivacyPolicy: true
  });
  assert.equal(adminSignup.statusCode, 201);

  const approveAdmin = await invokeApi(
    api,
    'POST',
    '/api/v1/super-admin/signups/decision',
    {
      signupId: adminSignup.json.signupRequest.id,
      action: 'ACCEPT',
      assignedRole: 'ADMIN'
    },
    { authorization: `Bearer ${saToken}` }
  );
  assert.equal(approveAdmin.statusCode, 200);

  const repSignup = await invokeApi(api, 'POST', '/api/v1/auth/signup', {
    name: 'Org B Sales Rep',
    email: 'rep@demerara.gy',
    password: 'mike32550964',
    requestedRole: 'SALES_REP',
    orgId: 'org_demerara_gy',
    organizationName: 'Demerara Wholesale Ltd.',
    acceptedPrivacyPolicy: true
  });
  assert.equal(repSignup.statusCode, 201);

  const approveRep = await invokeApi(
    api,
    'POST',
    '/api/v1/super-admin/signups/decision',
    {
      signupId: repSignup.json.signupRequest.id,
      action: 'ACCEPT',
      assignedRole: 'SALES_REP'
    },
    { authorization: `Bearer ${saToken}` }
  );
  assert.equal(approveRep.statusCode, 200);

  const orgBAdminToken = await loginAs(api, 'admin@demerara.gy');
  const orgBRepToken = await loginAs(api, 'rep@demerara.gy');
  return { saToken, orgBAdminToken, orgBRepToken };
}

test('Tenant Isolation: Org A and Org B have zero bootstrap data leakage and block cross-org mutations with 403', async (t) => {
  const { api } = makeIsolatedEnv(t, { enforceStrictAuth: true });
  const orgAAdminToken = await loginAs(api, 'mike190995@gmail.com');
  const orgARepToken = await loginAs(api, 'mikerongordon@gmail.com');
  const { orgBAdminToken, orgBRepToken } = await provisionOrgBAccounts(api);

  // Org B Admin seeds its own SKU + Customer
  const upsertB = await invokeApi(
    api,
    'POST',
    '/api/v1/products/upsert',
    {
      sku: 'GY-PUMP-500',
      title: 'Demerara Submersible Water Pump 500W',
      category: 'Pumps',
      unitPriceTtd: 650,
      casePackQty: 2,
      warehouseStockUnits: 40,
      onHandStockUnits: 8
    },
    { authorization: `Bearer ${orgBAdminToken}` }
  );
  assert.equal(upsertB.statusCode, 200);

  const createCustB = await invokeApi(
    api,
    'POST',
    '/api/v1/customers/manage',
    {
      action: 'CREATE_CUSTOMER',
      name: 'Georgetown Builders Supply'
    },
    { authorization: `Bearer ${orgBAdminToken}` }
  );
  assert.equal(createCustB.statusCode, 200);
  const custBId = createCustB.json.customer.id;

  // Inspect Org B Rep bootstrap: must ONLY see GY-PUMP-500 and Georgetown Builders Supply
  const bootB = await invokeApi(api, 'GET', '/api/v1/bootstrap', null, {
    authorization: `Bearer ${orgBRepToken}`
  });
  assert.equal(bootB.statusCode, 200);
  assert.equal(bootB.json.data.organization.id, 'org_demerara_gy');
  assert.deepEqual(
    bootB.json.data.products.map((p) => p.sku),
    ['GY-PUMP-500']
  );
  assert.deepEqual(
    bootB.json.data.customers.map((c) => c.id),
    [custBId]
  );
  assert.equal(bootB.json.data.quotes.length, 0);
  assert.equal(bootB.json.data.onHandReceipts.length, 0);

  // Inspect Org A Admin bootstrap: must NEVER see Org B SKU or customer
  const bootA = await invokeApi(api, 'GET', '/api/v1/bootstrap', null, {
    authorization: `Bearer ${orgAAdminToken}`
  });
  assert.equal(bootA.statusCode, 200);
  assert.equal(bootA.json.data.organization.id, 'org_carib_trade_tt');
  assert.ok(bootA.json.data.products.every((p) => p.sku !== 'GY-PUMP-500'));
  assert.ok(bootA.json.data.customers.every((c) => c.id !== custBId));
  const orgAQuoteId = bootA.json.data.quotes[0]?.id;
  assert.ok(orgAQuoteId, 'Org A must have a seeded quote to test cross-org protection');

  // Cross-org Order Desk parse rejection (Org B rep passing Org A customerId)
  const crossParse = await invokeApi(
    api,
    'POST',
    '/api/v1/ai/parse-order',
    { customerId: 'cust_bess_hardware', rawText: '10 small fans' },
    { authorization: `Bearer ${orgBRepToken}` }
  );
  assert.equal(crossParse.statusCode, 403);
  assert.equal(crossParse.json.code, 'FORBIDDEN_CROSS_ORG');

  // Org B Order Desk parsing must NOT leak Org A SKUs even when asking for Org A phrases
  const isolatedParse = await invokeApi(
    api,
    'POST',
    '/api/v1/ai/parse-order',
    { customerId: custBId, rawText: '10 small fans and 2 water pump' },
    { authorization: `Bearer ${orgBRepToken}` }
  );
  assert.equal(isolatedParse.statusCode, 200);
  assert.equal(isolatedParse.json.orgScoped.orgId, 'org_demerara_gy');
  const parsedSkus = isolatedParse.json.parsedItems.flatMap((line) => [
    line.selectedSku,
    ...(line.candidates || []).map((c) => c.sku)
  ]);
  assert.ok(!parsedSkus.includes('FAN-10W'), 'Org B parser must never match Org A FAN-10W');

  // Cross-org checkout rejection (Org A customer or Org A SKU under Org B Rep)
  const crossSplitCust = await invokeApi(
    api,
    'POST',
    '/api/v1/orders/split',
    { customerId: 'cust_bess_hardware', lines: [{ sku: 'GY-PUMP-500', uom: 'UNIT', qty: 1 }] },
    { authorization: `Bearer ${orgBRepToken}` }
  );
  assert.equal(crossSplitCust.statusCode, 403);

  const crossSplitSku = await invokeApi(
    api,
    'POST',
    '/api/v1/orders/split',
    { customerId: custBId, lines: [{ sku: 'FAN-10W', uom: 'UNIT', qty: 1 }] },
    { authorization: `Bearer ${orgBRepToken}` }
  );
  assert.equal(crossSplitSku.statusCode, 403);

  // Cross-org quote approve & reject under Org B Admin
  const crossApprove = await invokeApi(
    api,
    'POST',
    '/api/v1/quotes/approve',
    { quoteId: orgAQuoteId },
    { authorization: `Bearer ${orgBAdminToken}` }
  );
  assert.equal(crossApprove.statusCode, 403);

  const crossReject = await invokeApi(
    api,
    'POST',
    '/api/v1/quotes/reject',
    { quoteId: orgAQuoteId, rejectionReason: 'Attempted cross-tenant tamper' },
    { authorization: `Bearer ${orgBAdminToken}` }
  );
  assert.equal(crossReject.statusCode, 403);

  // Cross-org customer alias, manage, transfer, upsert, quarantine-resolve
  const crossAlias = await invokeApi(
    api,
    'POST',
    '/api/v1/customers/alias',
    { customerId: 'cust_bess_hardware', rawTerm: 'fans', resolvedSku: 'GY-PUMP-500' },
    { authorization: `Bearer ${orgBAdminToken}` }
  );
  assert.equal(crossAlias.statusCode, 403);

  const crossCustManage = await invokeApi(
    api,
    'POST',
    '/api/v1/customers/manage',
    { action: 'TOGGLE_CREDIT_HOLD', customerId: 'cust_bess_hardware' },
    { authorization: `Bearer ${orgBAdminToken}` }
  );
  assert.equal(crossCustManage.statusCode, 403);

  const crossTransfer = await invokeApi(
    api,
    'POST',
    '/api/v1/inventory/transfer',
    { sku: 'FAN-10W', operation: 'WAREHOUSE_TO_ON_HAND', unitQty: 2 },
    { authorization: `Bearer ${orgBAdminToken}` }
  );
  assert.equal(crossTransfer.statusCode, 403);

  const crossUpsert = await invokeApi(
    api,
    'POST',
    '/api/v1/products/upsert',
    { sku: 'FAN-10W', title: 'Hijacked Title' },
    { authorization: `Bearer ${orgBAdminToken}` }
  );
  assert.equal(crossUpsert.statusCode, 403);

  // Org A checkout creates a quote & notification; verify Org B never sees either
  const orgACheckout = await invokeApi(
    api,
    'POST',
    '/api/v1/orders/split',
    {
      customerId: 'cust_bess_hardware',
      lines: [{ sku: 'FAN-10W', uom: 'UNIT', qty: 1 }],
      paymentMethod: 'CASH_ON_DELIVERY'
    },
    { authorization: `Bearer ${orgARepToken}` }
  );
  assert.equal(orgACheckout.statusCode, 200);
  const notifB = await invokeApi(api, 'GET', '/api/v1/notifications', null, {
    authorization: `Bearer ${orgBAdminToken}`
  });
  assert.equal(notifB.statusCode, 200);
  assert.equal(notifB.json.notifications.length, 0);
});

test('Order Desk Multimodal: fails honestly (503) without GEMINI_API_KEY for media, and parses photo + audio strictly within org catalog when configured', async (t) => {
  resetMemoizedGeminiModel();

  // 1. Missing GEMINI_API_KEY -> binary photo must return 503 AI_UNAVAILABLE (never fake demo extraction)
  const { api: noKeyApi } = makeIsolatedEnv(t, {
    enforceStrictAuth: true,
    geminiApiKey: ''
  });
  const repTokenNoKey = await loginAs(noKeyApi, 'mikerongordon@gmail.com');

  const noKeyPhotoRes = await invokeApi(
    noKeyApi,
    'POST',
    '/api/v1/ai/parse-order',
    {
      customerId: 'cust_bess_hardware',
      rawText: '',
      attachments: [
        {
          name: 'scribbled_note.webp',
          mimeType: 'image/webp',
          dataUrl: 'data:image/webp;base64,UklGRhQAAABXRUJQVlA4TAYAAAAvAAAAAAfQ//73v/+BiOh/AAA=',
          sourceKind: 'CAMERA'
        }
      ]
    },
    { authorization: `Bearer ${repTokenNoKey}` }
  );
  assert.equal(noKeyPhotoRes.statusCode, 503);
  assert.equal(noKeyPhotoRes.json.code, 'AI_UNAVAILABLE');

  // 2. With mocked GEMINI_API_KEY + multimodal fetchImpl: handles scribbled photo + voice recording & strips cross-org hallucinated SKUs
  const mockCalls = [];
  const { api: aiApi } = makeIsolatedEnv(t, {
    enforceStrictAuth: true,
    geminiApiKey: 'test-gemini-key-order-desk',
    fetchImpl: async (url, init) => {
      const body = JSON.parse(init.body);
      mockCalls.push({ url, parts: body.contents?.[0]?.parts || [] });

      const hasAudio = (body.contents?.[0]?.parts || []).some((p) =>
        p.inlineData?.mimeType?.startsWith('audio/')
      );

      const responsePayload = hasAudio
        ? {
            transcript: 'Send 15 small fans and 3 water pump for Bess Hardware',
            lines: [
              {
                rawPhrase: '15 small fans',
                normalizedTerm: 'small fans',
                requestedQty: 15,
                requestedUom: 'UNIT',
                candidateSkus: ['FAN-10W', 'FAN-12S'],
                selectedSku: null,
                confidence: 0.72
              },
              {
                rawPhrase: '3 water pump',
                normalizedTerm: 'water pump',
                requestedQty: 3,
                requestedUom: 'UNIT',
                candidateSkus: ['GY-PUMP-500'],
                selectedSku: 'GY-PUMP-500',
                confidence: 0.91
              }
            ]
          }
        : {
            transcript: '4 cases 2-inch PVC elbows + 6 LED floodlights 200W',
            lines: [
              {
                rawPhrase: '4 cases 2-inch PVC elbows',
                normalizedTerm: '2-inch pvc elbows',
                requestedQty: 4,
                requestedUom: 'CASE',
                candidateSkus: ['PVC-ELB-20'],
                selectedSku: 'PVC-ELB-20',
                confidence: 0.97
              },
              {
                rawPhrase: '6 LED floodlights 200W',
                normalizedTerm: '200w led floodlight',
                requestedQty: 6,
                requestedUom: 'UNIT',
                candidateSkus: ['LED-FLD-200'],
                selectedSku: 'LED-FLD-200',
                confidence: 0.96
              }
            ]
          };

      const payloadObj = {
        candidates: [
          {
            content: {
              parts: [{ text: JSON.stringify(responsePayload) }]
            }
          }
        ]
      };
      return {
        ok: true,
        status: 200,
        async json() {
          return payloadObj;
        },
        async text() {
          return JSON.stringify(payloadObj);
        }
      };
    }
  });

  const repToken = await loginAs(aiApi, 'mikerongordon@gmail.com');

  // Test scribbled paper photo capture
  const photoRes = await invokeApi(
    aiApi,
    'POST',
    '/api/v1/ai/parse-order',
    {
      customerId: 'cust_bess_hardware',
      rawText: '',
      attachments: [
        {
          name: 'handwritten_order.webp',
          mimeType: 'image/webp',
          dataUrl: 'data:image/webp;base64,UklGRhQAAABXRUJQVlA4TAYAAAAvAAAAAAfQ//73v/+BiOh/AAA=',
          sourceKind: 'CAMERA'
        }
      ]
    },
    { authorization: `Bearer ${repToken}` }
  );

  assert.equal(photoRes.statusCode, 200);
  assert.equal(photoRes.json.orgScoped.orgId, 'org_carib_trade_tt');
  assert.equal(photoRes.json.parsedItems.length, 2);
  assert.equal(photoRes.json.parsedItems[0].selectedSku, 'PVC-ELB-20');
  assert.equal(photoRes.json.parsedItems[0].requestedUom, 'CASE');
  assert.equal(photoRes.json.parsedItems[0].requestedQty, 4);
  assert.equal(photoRes.json.parsedItems[1].selectedSku, 'LED-FLD-200');
  assert.equal(photoRes.json.aiQuota.used, 1);

  // Verify the inline image data was sent to Gemini multimodal payload
  assert.equal(
    mockCalls[0].parts.some((p) => p.inlineData?.mimeType === 'image/webp'),
    true
  );

  // Test voice clip + customer alias memory + cross-org SKU hallucination filtering
  const voiceRes = await invokeApi(
    aiApi,
    'POST',
    '/api/v1/ai/parse-order',
    {
      customerId: 'cust_bess_hardware',
      rawText: '',
      attachments: [
        {
          name: 'Voice_Order_0915.webm',
          mimeType: 'audio/webm',
          dataUrl: 'data:audio/webm;base64,GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQRChYECGFOAZw==',
          durationSec: 6,
          sourceKind: 'VOICE_RECORDING'
        }
      ]
    },
    { authorization: `Bearer ${repToken}` }
  );

  assert.equal(voiceRes.statusCode, 200);
  assert.equal(
    voiceRes.json.transcript,
    'Send 15 small fans and 3 water pump for Bess Hardware'
  );
  // GY-PUMP-500 is NOT in CaribTrade's catalog, so it must be rejected into unmatchedPhrases!
  assert.equal(voiceRes.json.parsedItems.length, 1);
  assert.equal(voiceRes.json.parsedItems[0].status, 'RESOLVED_BY_ALIAS');
  assert.equal(voiceRes.json.parsedItems[0].selectedSku, 'FAN-10W');
  assert.ok(voiceRes.json.unmatchedPhrases.includes('3 water pump'));
  assert.equal(voiceRes.json.aiQuota.used, 2);
});
