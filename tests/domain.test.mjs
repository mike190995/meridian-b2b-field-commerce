import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import {
  calculateBaseUnits,
  convertTtdToCurrency,
  formatCurrencyFromTtd,
  generateUuidV7,
  autoSplitCartLine,
  matchCatalogCandidates,
  splitHybridCart,
  getCustomerTierDiscountMultiplier,
  getDiscountedPriceTtd,
  parseUnstructuredOrderText
} from '../src/domain/currency-uom.js';
import { createMeridianApiMiddleware } from '../server/api-middleware.mjs';

function invokeApi(middleware, method, url, body = null) {
  return new Promise((resolve, reject) => {
    const req = new EventEmitter();
    req.method = method;
    req.url = url;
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

test('calculateBaseUnits accurately combines individual units and master cases into integer base_units', () => {
  assert.equal(calculateBaseUnits(3, 2, 24), 51);
  assert.equal(calculateBaseUnits(0, 10, 50), 500);
  assert.equal(calculateBaseUnits(6, 0, 6), 6);
});

test('convertTtdToCurrency and formatCurrencyFromTtd apply exchange rates and customer pricing tiers', () => {
  assert.equal(convertTtdToCurrency(100, 'TTD', 1.0), 100);
  assert.equal(convertTtdToCurrency(100, 'TTD', 0.9), 90);
  assert.equal(formatCurrencyFromTtd(480, 'TTD', 1.0), 'TT$ 480.00');
  assert.equal(formatCurrencyFromTtd(100, 'GYD', 1.0), 'GY$ 3,080.00');
});

test('getCustomerTierDiscountMultiplier and getDiscountedPriceTtd apply B2B tier discounts accurately', () => {
  assert.equal(getCustomerTierDiscountMultiplier('TIER_A_WHOLESALE'), 0.95);
  assert.equal(getCustomerTierDiscountMultiplier('TIER_B_EXPORT'), 0.97);
  assert.equal(getCustomerTierDiscountMultiplier('STANDARD'), 1.0);
  assert.equal(getDiscountedPriceTtd(100, 'TIER_A_WHOLESALE'), 95);
  assert.equal(getDiscountedPriceTtd(100, 'TIER_B_EXPORT'), 97);
});

test('generateUuidV7 produces valid RFC 9562 time-ordered UUIDv7 keys', () => {
  const id1 = generateUuidV7(1700000000000);
  const id2 = generateUuidV7(1700000005000);
  assert.match(id1, /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.ok(id1 < id2, 'Chronological UUIDv7 keys must sort lexicographically');
});

test('autoSplitCartLine splits an order row across Workflow 1 (Items on Hand) and Workflow 2 (Warehouse) when qty > avail', () => {
  const line = {
    id: 'LINE-PVC',
    sku: 'PVC-ELB-050-90',
    title: '1/2" Schedule 40 PVC 90° Elbows',
    uom: 'CASE',
    qty: 10,
    unitPriceTtd: 225,
    vanAvail: 4,
    whseAvail: 85,
    workflow: 'WF2_WAREHOUSE_QUOTE'
  };

  const split = autoSplitCartLine(line);
  assert.equal(split.length, 2);
  assert.equal(split[0].qty, 4);
  assert.equal(split[0].workflow, 'WF1_VAN_IMMEDIATE');
  assert.equal(split[1].qty, 6);
  assert.equal(split[1].workflow, 'WF2_WAREHOUSE_QUOTE');
});

test('matchCatalogCandidates returns AMBIGUOUS with 3 fan cards for "small fans" and ALIAS_MATCHED once alias is saved', () => {
  const mockCatalog = [
    {
      id: 'FAM-FAN-OSC',
      title: 'Commercial & Desk Fan Series',
      category: 'Commercial Fans',
      dimensions: '8" / 10" / 12"',
      imagePath: '/assets/products/prod_fan_10w.png',
      variants: [
        { sku: 'FAN-10W', fullTitle: '10-inch White Desk Fan', label: '10 Inch', color: 'White', unitTtd: 85, caseTtd: 480, van: 6, whse: 45 },
        { sku: 'FAN-12B', fullTitle: '12-inch Matte Black Table Fan', label: '12 Inch', color: 'Black', unitTtd: 110, caseTtd: 612, van: 0, whse: 120 },
        { sku: 'FAN-08C', fullTitle: '8-inch Clip-On Fan', label: '8 Inch', color: 'Slate', unitTtd: 65, caseTtd: 360, van: 24, whse: 80 }
      ]
    }
  ];

  const initial = matchCatalogCandidates('small fans', mockCatalog, {});
  assert.equal(initial.status, 'AMBIGUOUS');
  assert.equal(initial.candidates.length, 3);

  const afterAlias = matchCatalogCandidates('small fans', mockCatalog, { 'small fans': 'FAN-10W' });
  assert.equal(afterAlias.status, 'ALIAS_MATCHED');
  assert.equal(afterAlias.candidates[0].sku, 'FAN-10W');
});

test('splitHybridCart routes WF1 Immediate On-Hand, WF2 Warehouse Quote, and WF3 Backorder PO and tracks shared SKU pool across multi-color rows', () => {
  const split = splitHybridCart([
    {
      sku: 'FAN-10W',
      title: '10" BreezePro Desk Fan',
      color: 'Arctic White',
      uom: 'UNIT',
      qty: 20,
      casePackQty: 6,
      unitPriceBaseTtd: 165,
      onHandStockUnits: 34,
      warehouseStockUnits: 200,
      holdForCustomer: false
    },
    {
      sku: 'FAN-10W',
      title: '10" BreezePro Desk Fan',
      color: 'Cool Mist Grey',
      uom: 'UNIT',
      qty: 20, // 20 > remaining 14 onHand -> automatically downgraded to WF2_WAREHOUSE_QUOTE
      casePackQty: 6,
      unitPriceBaseTtd: 165,
      onHandStockUnits: 34,
      warehouseStockUnits: 200,
      holdForCustomer: false
    },
    {
      sku: 'GEN-INV-3500',
      title: '3500W Inverter Generator',
      uom: 'CASE',
      qty: 15,
      casePackQty: 2,
      unitPriceBaseTtd: 10200,
      onHandStockUnits: 1,
      warehouseStockUnits: 16,
      holdForCustomer: false
    }
  ]);

  assert.equal(split.WF1_ON_HAND_IMMEDIATE.length, 1);
  assert.equal(split.WF2_WAREHOUSE_QUOTE.length, 1);
  assert.equal(split.WF3_BACKORDER_PO.length, 1);
  assert.equal(split.totalsBaseTtd.WF1_ON_HAND_IMMEDIATE, 3300);
  assert.equal(split.totalsBaseTtd.WF2_WAREHOUSE_QUOTE, 3300);
});

test('API Middleware integration: Items on Hand normalization, UUIDv7 idempotency, edited Quote reservation release, and Stock Transfers', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meridian-domain-test-'));
  const api = createMeridianApiMiddleware({
    dbPath: path.join(tmpDir, 'test-db.json'),
    skipCloudSync: true,
    allowResetInTest: true
  });

  try {
    // 1. Reset & verify clean Items on Hand normalization
    const resetRes = await invokeApi(api, 'POST', '/api/v1/reset', {});
  assert.equal(resetRes.statusCode, 200);
  assert.equal(resetRes.json.data.organization.repVehicle, 'Items on Hand Custody');
  assert.equal(resetRes.json.data.products.length, 8);
  assert.ok(resetRes.json.data.onHandReceipts.length >= 1);
  assert.ok(
    !JSON.stringify(resetRes.json.data.onHandReceipts).includes('Van #04'),
    'Receipts should be scrubbed of legacy Van #04 strings'
  );

  // 2. Test dynamic Gemma 4 Order Parsing
  const parseRes = await invokeApi(api, 'POST', '/api/v1/ai/parse-order', {
    customerId: 'cust_bess_hardware',
    rawText: 'Send 20 small fans and 3 cases of 63A DIN breakers'
  });
  assert.equal(parseRes.statusCode, 200);
  assert.equal(parseRes.json.parsedItems.length, 2);

  // 3. Test Split Checkout + UUIDv7 Idempotency Replay Protection
  const idemKey = generateUuidV7();
  const splitPayload = {
    customerId: 'cust_bess_hardware',
    currency: 'TTD',
    idempotencyKey: idemKey,
    paymentMethod: 'CASH_ON_HANDOVER',
    customerSignatureName: 'Devon Bess',
    lines: [
      {
        id: 'test-line-1',
        sku: 'FAN-10W',
        title: '10" BreezePro Oscillating Desk Fan',
        color: 'Arctic White',
        uom: 'UNIT',
        qty: 4,
        casePackQty: 6,
        unitPriceBaseTtd: 165,
        holdForCustomer: false,
        requestedWorkflow: 'WF1_ON_HAND_IMMEDIATE'
      }
    ]
  };
  const orderRes1 = await invokeApi(api, 'POST', '/api/v1/orders/split', splitPayload);
  assert.equal(orderRes1.statusCode, 200);
  assert.ok(orderRes1.json.createdDocuments.onHandReceipt);
  const stockAfterFirst = orderRes1.json.data.products.find((p) => p.sku === 'FAN-10W').onHandStockUnits;
  assert.equal(stockAfterFirst, 30);

  // Replay with identical UUIDv7 idempotencyKey -> must NOT double-deduct stock
  const orderRes2 = await invokeApi(api, 'POST', '/api/v1/orders/split', splitPayload);
  assert.equal(orderRes2.statusCode, 200);
  assert.equal(orderRes2.json.idempotentReplay, true);
  const stockAfterReplay = orderRes2.json.data.products.find((p) => p.sku === 'FAN-10W').onHandStockUnits;
  assert.equal(stockAfterReplay, 30);

  // 4. Test Quote Approval with edited line quantities releasing original reservation (GF-02)
  const approveRes = await invokeApi(api, 'POST', '/api/v1/quotes/approve', {
    quoteId: 'QT-8840',
    targetAdapter: 'QBO_OAUTH2',
    updatedLines: [
      {
        sku: 'LED-FLD-200',
        title: '200W IP66 Architectural Die-Cast Floodlight',
        color: 'Anodized Gunmetal',
        uom: 'CASE',
        qty: 2, // Edited down from 3 cases (12 units) to 2 cases (8 units)
        unitEquivQty: 8,
        unitPriceBaseTtd: 1840,
        lineTotalBaseTtd: 3680
      }
    ]
  });
  assert.equal(approveRes.statusCode, 200);
  const ledProd = approveRes.json.data.products.find((p) => p.sku === 'LED-FLD-200');
  assert.equal(ledProd.reservedWarehouseUnits, 0, 'Original 12-unit reservation must be fully released to 0');
  assert.equal(ledProd.warehouseStockUnits, 80, '88 initial - 8 final approved units = 80');

  // 5. Test Two-Step In-Transit Transfer Handshake & Cycle Count
  const receiveRes = await invokeApi(api, 'POST', '/api/v1/inventory/transfer', {
    operation: 'RECEIVE_IN_TRANSIT',
    transferId: 'TRF-1001',
    sku: 'FAN-12B'
  });
  assert.equal(receiveRes.statusCode, 200);
  const fan12AfterReceive = receiveRes.json.data.products.find((p) => p.sku === 'FAN-12B');
  assert.equal(fan12AfterReceive.onHandStockUnits, 20);

  // 6. Leave isolated temp database in clean state and remove temp dir
    await invokeApi(api, 'POST', '/api/v1/reset', {});
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
