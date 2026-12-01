import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  splitHybridCart,
  convertBaseTtdToCurrency,
  computeUnitEquivalentQty,
  generateUuidV7,
  getCustomerTierDiscountMultiplier,
  parseUnstructuredOrderText,
  computeVatBreakdown,
  normalizeImmediatePaymentTender,
  roundCurrency,
  CURRENCY_RATES_FROM_TTD
} from '../src/domain/currency-uom.js';
import {
  hashPassword,
  verifyPassword,
  createSessionToken,
  getTokenSigningSecret,
  extractRequestUser,
  getCurrentYearMonthUtc,
  getOrgAiQuotaInfo,
  isAiConfigured,
  resolveViewerOrgId,
  belongsToOrg,
  scopeSkuAliasesToOrg,
  resolveOrganizationForOrgId,
  INITIAL_USERS_SEED,
  INITIAL_SIGNUP_REQUESTS_SEED,
  INITIAL_NOTIFICATIONS_SEED,
  INITIAL_ORGANIZATIONS_SEED,
  INITIAL_AUDIT_LOG_SEED,
  sanitizeUserForClient,
  sanitizeSignupForClient,
  sanitizeBootstrapForRole as baseSanitizeBootstrapForRole
} from './auth-rbac.mjs';
import {
  syncStateToCloudFirestore,
  hydrateFromCloudFirestoreIfAvailable
} from './firestore-store.mjs';
import { storeProductWebp } from './media-store.mjs';
import {
  parseSupplierReceiptWebp,
  matchProductPhotosBatch,
  parseOrderDeskMultimodal
} from './gemini-intake.mjs';
import {
  isGoogleDriveConfigured,
  getGoogleDriveCredentials,
  createDriveOAuthState,
  verifyDriveOAuthState,
  buildDriveAuthUrl,
  exchangeDriveCodeForToken,
  refreshDriveAccessToken,
  listDriveFolderContents,
  importDriveFolderFiles
} from './google-drive.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_DB_PATH = path.resolve(__dirname, '../data/local-firestore-db.json');
const MAX_JSON_BODY_BYTES = 15 * 1024 * 1024; // 15 MiB max JSON body
const LOG_RING_CAP = 200;

export const INITIAL_SEED = {
  organization: {
    id: 'org_carib_trade_tt',
    name: 'CaribTrade Wholesale Ltd.',
    repName: 'Marcus R.',
    repVehicle: 'Items on Hand Custody',
    homeCurrency: 'TTD',
    taxRate: 0.125,
    quickbooksMode: 'QBO_OAUTH2_DEFAULT',
    quickbooksCompanyName: 'CaribTrade Wholesale (Trinidad & Guyana)',
    lastCatalogWatermark: '2026-11-05T14:30:00Z'
  },
  locations: [
    {
      id: 'loc_warehouse_pos',
      name: 'Pt. Lisas Central Warehouse (Main Hub)',
      type: 'CENTRAL_WAREHOUSE',
      code: 'WH-POS-01'
    },
    {
      id: 'loc_rep_on_hand_01',
      name: 'Sales Rep Items on Hand — North/East Corridor (Rep: Marcus R.)',
      type: 'REP_ON_HAND',
      code: 'OH-REP-01'
    }
  ],
  customers: [
    {
      id: 'cust_bess_hardware',
      name: 'Bess Hardware & Marine Supplies (Chaguanas)',
      tier: 'TIER_A_WHOLESALE',
      preferredCurrency: 'TTD',
      creditLimitTtd: 120000,
      balanceTtd: 34500,
      creditHold: false,
      paymentTerms: 'Net 30 Days',
      contactPerson: 'Devon Maharaj',
      phone: '+1 (868) 665-4410',
      address: 'Southern Main Rd, Chaguanas, Trinidad',
      reorderPrediction: {
        daysOverdue: 16,
        summary: 'Typically orders 4 Cases of 2-Inch Sch40 PVC Elbows & 15 Desk Fans every 14 days.',
        suggestedItems: [
          { sku: 'PVC-ELB-20', uom: 'CASE', qty: 4 },
          { sku: 'FAN-10W', uom: 'UNIT', qty: 15 }
        ]
      }
    },
    {
      id: 'cust_delta_electrical',
      name: 'Delta Industrial Electrical (San Fernando)',
      tier: 'TIER_A_WHOLESALE',
      preferredCurrency: 'USD',
      creditLimitTtd: 250000,
      balanceTtd: 248900,
      creditHold: true,
      paymentTerms: 'COD / Credit Hold Review',
      contactPerson: 'Kerry-Ann Hosein',
      phone: '+1 (868) 652-8821',
      address: 'Cipero Street Industrial Park, San Fernando',
      reorderPrediction: {
        daysOverdue: 11,
        summary: 'High demand for IP66 200W Floodlights and Pure Sine Wave Inverters.',
        suggestedItems: [
          { sku: 'LED-FLD-200', uom: 'CASE', qty: 2 },
          { sku: 'GEN-INV-3500', uom: 'UNIT', qty: 3 }
        ]
      }
    },
    {
      id: 'cust_demerara_builders',
      name: 'Demerara Builders Depot (Georgetown, GY)',
      tier: 'TIER_B_EXPORT',
      preferredCurrency: 'GYD',
      creditLimitTtd: 180000,
      balanceTtd: 42000,
      creditHold: false,
      paymentTerms: 'Net 15 Export',
      contactPerson: 'Rajendra Persaud',
      phone: '+592 226-7901',
      address: 'East Bank Demerara, Georgetown, Guyana',
      reorderPrediction: {
        daysOverdue: 19,
        summary: 'Regional export buyer frequently restocking 12" Industrial Floor Fans & Inverter Gen-Sets.',
        suggestedItems: [
          { sku: 'FAN-12B', uom: 'CASE', qty: 3 },
          { sku: 'GEN-INV-3500', uom: 'UNIT', qty: 2 }
        ]
      }
    },
    {
      id: 'cust_castries_marine',
      name: 'Castries Marine & Hardware (St. Lucia)',
      tier: 'TIER_B_EXPORT',
      preferredCurrency: 'XCD',
      creditLimitTtd: 95000,
      balanceTtd: 12400,
      creditHold: false,
      paymentTerms: 'Net 30 CARICOM',
      contactPerson: 'Andre Jean-Baptiste',
      phone: '+1 (758) 452-3319',
      address: 'Carenage Port Zone, Castries, St. Lucia',
      reorderPrediction: {
        daysOverdue: 9,
        summary: 'Frequent CARICOM order for compact clip fans and heavy-duty PVC fittings.',
        suggestedItems: [
          { sku: 'FAN-08C', uom: 'CASE', qty: 2 }
        ]
      }
    }
  ],
  skuAliases: {
    'cust_bess_hardware::small fans': 'FAN-10W',
    'cust_bess_hardware::2 inch pvc elbows': 'PVC-ELB-20',
    'cust_bess_hardware::floodlights': 'LED-FLD-200'
  },
  products: [
    {
      sku: 'FAN-10W',
      title: '10" BreezePro Oscillating Desk Fan',
      category: 'Cooling & HVAC',
      image: '/assets/products/prod_fan_10w.png',
      unitPriceTtd: 165,
      casePriceTtd: 930,
      costPriceTtd: 112,
      casePackQty: 6,
      moqUnits: 1,
      colors: ['Arctic White', 'Matte Slate', 'Safety Cobalt'],
      dimensions: '28cm × 22cm × 41cm',
      weightKg: '2.4 kg',
      specs: '3-Speed Copper Motor • 45W • 110V/60Hz • UL Listed',
      onHandStockUnits: 34,
      vanStockUnits: 34,
      warehouseStockUnits: 240,
      reservedWarehouseUnits: 12,
      reorderPointUnits: 18,
      keywords: ['small fan', 'small fans', 'desk fan', '10 inch fan', 'white fan', 'breezepro']
    },
    {
      sku: 'FAN-12B',
      title: '12" Hurricane High-Velocity Floor Fan',
      category: 'Cooling & HVAC',
      image: '/assets/products/prod_fan_12b.png',
      unitPriceTtd: 245,
      casePriceTtd: 920,
      costPriceTtd: 166,
      casePackQty: 4,
      moqUnits: 1,
      colors: ['Matte Black', 'Brushed Chrome'],
      dimensions: '38cm × 19cm × 39cm',
      weightKg: '4.1 kg',
      specs: 'All-Metal Cage • 95W High-Torque • Tilting Cradle',
      onHandStockUnits: 8,
      vanStockUnits: 8,
      warehouseStockUnits: 160,
      damagedStockUnits: 3,
      reservedWarehouseUnits: 8,
      reorderPointUnits: 12,
      keywords: ['small fan', 'small fans', 'floor fan', '12 inch fan', 'black fan', 'hurricane']
    },
    {
      sku: 'FAN-08C',
      title: '8" AeroClip Compact Heavy-Duty Fan',
      category: 'Cooling & HVAC',
      image: '/assets/products/prod_fan_08c.png',
      unitPriceTtd: 115,
      casePriceTtd: 840,
      costPriceTtd: 78,
      casePackQty: 8,
      moqUnits: 2,
      colors: ['Graphite & Teal', 'Arctic White'],
      dimensions: '21cm × 18cm × 26cm',
      weightKg: '1.3 kg',
      specs: 'Rubberized Spring Clamp • 25W Whisper Motor • Dual Speed',
      onHandStockUnits: 24,
      vanStockUnits: 24,
      warehouseStockUnits: 192,
      reservedWarehouseUnits: 0,
      reorderPointUnits: 16,
      keywords: ['small fan', 'small fans', 'clip fan', '8 inch fan', 'compact fan', 'aeroclip']
    },
    {
      sku: 'PVC-ELB-20',
      title: '2-Inch Schedule 40 PVC 90° Elbow',
      category: 'Plumbing & Conduit',
      image: '/assets/products/prod_pvc_elbow.png',
      unitPriceTtd: 14.5,
      casePriceTtd: 310,
      costPriceTtd: 9.5,
      casePackQty: 24,
      moqUnits: 6,
      colors: ['NSF White', 'Conduit Grey'],
      dimensions: '2" Slip × Slip (ID 50.8mm)',
      weightKg: '0.18 kg',
      specs: 'ASTM D2466 • NSF-61 Potable Rated • 280 PSI @ 23°C',
      onHandStockUnits: 96,
      vanStockUnits: 96,
      warehouseStockUnits: 1440,
      reservedWarehouseUnits: 48,
      reorderPointUnits: 48,
      keywords: ['pvc', 'elbow', 'elbows', '2 inch pvc', '2 inch pvc elbows', 'fittings', 'sch40']
    },
    {
      sku: 'LED-FLD-200',
      title: '200W IP66 Architectural Die-Cast Floodlight',
      category: 'Industrial Lighting',
      image: '/assets/products/prod_led_flood.png',
      unitPriceTtd: 490,
      casePriceTtd: 1840,
      costPriceTtd: 330,
      casePackQty: 4,
      moqUnits: 1,
      colors: ['Anodized Gunmetal', 'Warm Bronze'],
      dimensions: '42cm × 31cm × 6.5cm',
      weightKg: '5.2 kg',
      specs: '28,000 Lumens • 5000K Daylight • 10kV Surge Guard • IP66 Marine Grade',
      onHandStockUnits: 6,
      vanStockUnits: 6,
      warehouseStockUnits: 88,
      reservedWarehouseUnits: 4,
      reorderPointUnits: 10,
      keywords: ['floodlight', 'floodlights', 'led', '200w', 'outdoor light', 'ip66']
    },
    {
      sku: 'GEN-INV-3500',
      title: '3500W Pure Sine Wave Silent Inverter Generator',
      category: 'Power & Machinery',
      image: '/assets/products/prod_inverter_gen.png',
      unitPriceTtd: 5400,
      casePriceTtd: 10200,
      costPriceTtd: 3750,
      casePackQty: 2,
      moqUnits: 1,
      colors: ['Emerald & Titanium', 'Tactical Slate'],
      dimensions: '58cm × 34cm × 51cm',
      weightKg: '31.5 kg',
      specs: 'THD < 2.5% • Electric Key Start • 58 dBA Eco-Throttle • Dual 120V/30A RV',
      onHandStockUnits: 2,
      vanStockUnits: 2,
      warehouseStockUnits: 18,
      reservedWarehouseUnits: 2,
      reorderPointUnits: 4,
      keywords: ['generator', 'inverter', '3500w', 'power', 'genset']
    },
    {
      sku: 'BRK-DIN-63A',
      title: '63A Dual-Pole DIN Rail Miniature Circuit Breaker',
      category: 'Industrial Lighting',
      image: '/assets/products/prod_led_flood.png',
      unitPriceTtd: 95,
      casePriceTtd: 1080,
      costPriceTtd: 62,
      casePackQty: 12,
      moqUnits: 2,
      colors: ['Safety Grey', 'Hi-Vis Orange'],
      dimensions: '8.5cm × 3.6cm × 7.4cm',
      weightKg: '0.32 kg',
      specs: 'IEC 60898-1 • 10kA Breaking Capacity • C-Curve Thermal Magnetic',
      onHandStockUnits: 48,
      vanStockUnits: 48,
      warehouseStockUnits: 360,
      reservedWarehouseUnits: 0,
      reorderPointUnits: 24,
      keywords: ['breaker', 'circuit breaker', '63a', 'din rail', 'mcb', 'electrical']
    },
    {
      sku: 'SEAL-PTFE-12',
      title: '1/2" High-Density PTFE Thread Seal Tape (Industrial Roll)',
      category: 'Plumbing & Conduit',
      image: '/assets/products/prod_pvc_elbow.png',
      unitPriceTtd: 8.5,
      casePriceTtd: 360,
      costPriceTtd: 5.2,
      casePackQty: 48,
      moqUnits: 12,
      colors: ['PTFE White', 'Gas Yellow'],
      dimensions: '12mm × 13.7m × 0.1mm',
      weightKg: '0.04 kg',
      specs: 'UL Listed • 1.2 g/cm³ High Density • -190°C to +260°C Rated',
      onHandStockUnits: 120,
      vanStockUnits: 120,
      warehouseStockUnits: 1200,
      reservedWarehouseUnits: 0,
      reorderPointUnits: 60,
      keywords: ['tape', 'thread tape', 'ptfe', 'teflon', 'seal tape', 'plumbing']
    }
  ],
  quotes: [
    {
      id: 'QT-8840',
      customerId: 'cust_bess_hardware',
      customerName: 'Bess Hardware & Marine Supplies (Chaguanas)',
      repName: 'Marcus R. (Items on Hand)',
      workflow: 'WF2_WAREHOUSE_QUOTE',
      status: 'PENDING_ADMIN',
      createdAt: '2026-11-05T13:15:00Z',
      reservationExpiresAt: '2026-11-11T13:15:00Z',
      currency: 'TTD',
      totalBaseTtd: 5520,
      notes: 'Warehouse pallet delivery requested for Thursday morning.',
      lines: [
        {
          sku: 'LED-FLD-200',
          title: '200W IP66 Architectural Die-Cast Floodlight',
          uom: 'CASE',
          qty: 3,
          unitEquivQty: 12,
          unitPriceBaseTtd: 1840,
          lineTotalBaseTtd: 5520
        }
      ]
    },
    {
      id: 'QT-8837',
      customerId: 'cust_demerara_builders',
      customerName: 'Demerara Builders Depot (Georgetown, GY)',
      repName: 'Marcus R. (Items on Hand)',
      workflow: 'WF3_BACKORDER_PO',
      status: 'PENDING_ADMIN',
      createdAt: '2026-11-05T11:40:00Z',
      reservationExpiresAt: '2026-11-11T11:40:00Z',
      currency: 'GYD',
      totalBaseTtd: 10200,
      notes: 'Requires admin approval to convert to CARICOM export PO.',
      lines: [
        {
          sku: 'GEN-INV-3500',
          title: '3500W Pure Sine Wave Silent Inverter Generator',
          uom: 'CASE',
          qty: 1,
          unitEquivQty: 2,
          unitPriceBaseTtd: 10200,
          lineTotalBaseTtd: 10200
        }
      ]
    }
  ],
  onHandReceipts: [
    {
      id: 'INV-OH-2041',
      idempotencyKey: '019305ab-7120-7c10-9a11-001122334455',
      customerId: 'cust_bess_hardware',
      customerName: 'Bess Hardware & Marine Supplies (Chaguanas)',
      repName: 'Marcus R. (Items on Hand)',
      workflow: 'WF1_ON_HAND_IMMEDIATE',
      status: 'COMPLETED_ON_HAND_SALE',
      createdAt: '2026-11-05T10:05:00Z',
      currency: 'TTD',
      totalBaseTtd: 1860,
      paymentMethod: 'CASH_ON_HANDOVER',
      deliveryNotes: 'Handed over directly from Rep Items on Hand at Chaguanas showroom.',
      lines: [
        {
          sku: 'FAN-10W',
          title: '10" BreezePro Oscillating Desk Fan',
          uom: 'CASE',
          qty: 2,
          unitEquivQty: 12,
          unitPriceBaseTtd: 930,
          lineTotalBaseTtd: 1860
        }
      ]
    }
  ],
  vanReceipts: [],
  quickbooksSyncLog: [
    {
      id: 'QB-SYNC-902',
      entityType: 'INVOICE',
      sourceRef: 'INV-OH-2041',
      customerName: 'Bess Hardware & Marine Supplies',
      targetSystem: 'QBO_OAUTH2',
      qbDocNumber: 'QBO-INV-10492',
      amountBaseTtd: 1860,
      status: 'SYNCED',
      syncedAt: '2026-11-05T10:06:12Z',
      latencyMs: 380
    },
    {
      id: 'QB-SYNC-901',
      entityType: 'PURCHASE_ORDER',
      sourceRef: 'QT-8831 -> PO-4410',
      customerName: 'Castries Marine & Hardware',
      targetSystem: 'QBO_OAUTH2',
      qbDocNumber: 'QBO-PO-8821',
      amountBaseTtd: 3720,
      status: 'SYNCED',
      syncedAt: '2026-11-05T09:18:44Z',
      latencyMs: 415
    }
  ],
  stagedSpecItems: [
    {
      sku: 'VLV-BRS-200',
      title: '2" Forged Brass Full-Port Ball Valve (600 WOG)',
      category: 'Plumbing & Conduit',
      unitPriceTtd: 285,
      casePriceTtd: 1590,
      casePackQty: 6,
      moqUnits: 2,
      dimensions: '14.2cm × 9.8cm × 11.0cm',
      weightKg: '1.85 kg',
      specs: 'CW617N Forged Brass • PTFE Seats • ISO 9001 • 600 PSI WOG',
      confidence: 0.984,
      imported: false,
      onHandStockUnits: 12,
      warehouseStockUnits: 120
    },
    {
      sku: 'PMP-JET-150',
      title: '1.5HP Cast-Iron Shallow Well Jet Pump (Dual Voltage)',
      category: 'Power & Machinery',
      unitPriceTtd: 1890,
      casePriceTtd: 3600,
      casePackQty: 2,
      moqUnits: 1,
      dimensions: '48cm × 24cm × 29cm',
      weightKg: '19.4 kg',
      specs: '115V/230V TEFC Copper Winding • 92 L/min Max Flow • Thermal Overload',
      confidence: 0.971,
      imported: false,
      onHandStockUnits: 4,
      warehouseStockUnits: 36
    }
  ],
  inventoryLedger: [
    {
      id: 'LEDGER-1002',
      idempotencyKey: '019305ab-7120-7c10-9a11-001122334455',
      sku: 'FAN-10W',
      productTitle: '10" BreezePro Oscillating Desk Fan',
      eventType: 'SALE_ON_HAND',
      deltaOnHandUnits: -12,
      deltaWarehouseUnits: 0,
      deltaReservedUnits: 0,
      actorName: 'Marcus R. (Sales Rep)',
      referenceId: 'INV-OH-2041',
      createdAt: '2026-11-05T10:05:00Z',
      notes: 'Immediate On-Hand Sale to Bess Hardware (2 Cases / 12 Units)'
    },
    {
      id: 'LEDGER-1001',
      idempotencyKey: '019305a0-1000-7a00-8000-001122334400',
      sku: 'LED-FLD-200',
      productTitle: '200W IP66 Architectural Die-Cast Floodlight',
      eventType: 'QUOTE_RESERVE',
      deltaOnHandUnits: 0,
      deltaWarehouseUnits: 0,
      deltaReservedUnits: 12,
      actorName: 'Marcus R. (Sales Rep)',
      referenceId: 'QT-8840',
      createdAt: '2026-11-05T13:15:00Z',
      notes: '24h Warehouse Soft Reservation for QT-8840 (3 Cases / 12 Units)'
    }
  ],
  stockTransfers: [
    {
      id: 'TRF-1001',
      sku: 'FAN-12B',
      productTitle: '12" Hurricane High-Velocity Floor Fan',
      requestedByRep: 'Marcus R.',
      unitQty: 12,
      direction: 'WAREHOUSE_TO_ON_HAND',
      status: 'IN_TRANSIT_TO_REP',
      createdAt: '2026-11-09T08:15:00Z',
      updatedAt: '2026-11-09T08:30:00Z',
      notes: 'Dispatched from Pt. Lisas Central Warehouse — awaiting Rep confirmation into Items on Hand.'
    },
    {
      id: 'TRF-1002',
      sku: 'LED-FLD-200',
      productTitle: '200W IP66 Architectural Die-Cast Floodlight',
      requestedByRep: 'Marcus R.',
      unitQty: 8,
      direction: 'WAREHOUSE_TO_ON_HAND',
      status: 'REQUESTED_BY_REP',
      createdAt: '2026-11-09T09:10:00Z',
      updatedAt: '2026-11-09T09:10:00Z',
      notes: 'Requested for San Fernando industrial route restock.'
    }
  ],
  quarantineRecords: [
    {
      id: 'QRN-3001',
      sku: 'FAN-12B',
      productName: '12" Hurricane High-Velocity Floor Fan',
      productTitle: '12" Hurricane High-Velocity Floor Fan',
      quantityUnits: 3,
      damagedUnits: 3,
      remainingUnits: 3,
      unitCostBaseTtd: 145,
      status: 'QUARANTINED',
      supplierName: 'Guangzhou BreezePro Industrial Electric',
      invoiceNumber: 'SUP-INV-7719',
      receivedAt: '2026-11-08T15:20:00Z',
      createdAt: '2026-11-08T15:20:00Z',
      damageNotes: 'Outer carton crushed during Pt. Lisas port unloading; fan guards dented.',
      conditionNotes: 'Outer carton crushed during Pt. Lisas port unloading; fan guards dented.',
      resolutions: []
    }
  ],
  processedIdempotencyKeys: {},
  aiUsageByOrgMonth: {}
};

/**
 * Scrubs any legacy "Van #04" / "INV-VAN-" strings and backfills new collections
 * when loading an existing `data/local-firestore-db.json` from disk.
 */
export function normalizeDb(db) {
  if (!db || typeof db !== 'object') {
    return structuredClone(INITIAL_SEED);
  }

  db.organization = {
    ...INITIAL_SEED.organization,
    ...(db.organization || {}),
    repName: 'Marcus R.',
    repVehicle: 'Items on Hand Custody'
  };

  // 1. Locations normalization
  if (Array.isArray(db.locations)) {
    db.locations = db.locations.map((loc) => {
      if (loc.id === 'loc_van_04' || loc.type === 'SALES_REP_VAN' || /van/i.test(loc.name)) {
        return {
          id: 'loc_rep_on_hand_01',
          name: 'Sales Rep Items on Hand — North/East Corridor (Rep: Marcus R.)',
          type: 'REP_ON_HAND',
          code: 'OH-REP-01'
        };
      }
      return loc;
    });
  } else {
    db.locations = structuredClone(INITIAL_SEED.locations);
  }

  // 2. Products normalization + backfill new products (BRK-DIN-63A, SEAL-PTFE-12) + damagedStockUnits
  const hadQuarantineArray = Array.isArray(db.quarantineRecords);
  if (!Array.isArray(db.products)) {
    db.products = structuredClone(INITIAL_SEED.products).map((p) => ({
      ...p,
      damagedStockUnits: Math.max(0, Number(p.damagedStockUnits ?? 0))
    }));
  } else {
    db.products = db.products.map((p) => {
      const oh = Number(p.onHandStockUnits ?? p.vanStockUnits ?? 0);
      const defaultDamaged = !hadQuarantineArray && p.sku === 'FAN-12B' ? 3 : 0;
      return {
        ...p,
        onHandStockUnits: oh,
        vanStockUnits: oh,
        damagedStockUnits: Math.max(0, Number(p.damagedStockUnits ?? defaultDamaged)),
        costPriceTtd: p.costPriceTtd ?? Math.round(Number(p.unitPriceTtd || 0) * 0.68 * 100) / 100,
        reorderPointUnits: p.reorderPointUnits ?? 15
      };
    });

    for (const seedProd of INITIAL_SEED.products) {
      if (!db.products.some((p) => p.sku.toUpperCase() === seedProd.sku.toUpperCase())) {
        db.products.push({
          ...structuredClone(seedProd),
          damagedStockUnits: Math.max(0, Number(seedProd.damagedStockUnits ?? 0))
        });
      }
    }
  }

  // 3. Customers backfill contact details
  if (Array.isArray(db.customers)) {
    db.customers = db.customers.map((c) => {
      const seedCust = INITIAL_SEED.customers.find((sc) => sc.id === c.id);
      return {
        ...(seedCust || {}),
        ...c
      };
    });
  } else {
    db.customers = structuredClone(INITIAL_SEED.customers);
  }

  const orgTaxRate = Number(db.organization?.taxRate ?? 0.125);

  // 4. Quotes normalization (scrub "Van #04" in repName + backfill VAT breakdown)
  const rawQuotes = Array.isArray(db.quotes) ? db.quotes : structuredClone(INITIAL_SEED.quotes);
  db.quotes = rawQuotes.map((q) => {
    const vat = computeVatBreakdown(q.totalBaseTtd, q.taxRate ?? orgTaxRate);
    return {
      ...q,
      repName: String(q.repName || 'Marcus R. (Items on Hand)').replace(/Van\s*#?\d*/gi, 'Items on Hand'),
      taxRate: vat.taxRate,
      vatAmountTtd: q.vatAmountTtd !== undefined ? roundCurrency(q.vatAmountTtd) : vat.vatAmountTtd,
      totalWithVatTtd:
        q.totalWithVatTtd !== undefined ? roundCurrency(q.totalWithVatTtd) : vat.totalWithVatTtd
    };
  });

  // 5. Receipts normalization (omit duplicate vanReceipts from persisted state, backfill VAT & tender codes)
  const rawReceipts =
    Array.isArray(db.onHandReceipts) && db.onHandReceipts.length > 0
      ? db.onHandReceipts
      : Array.isArray(db.vanReceipts) && db.vanReceipts.length > 0
      ? db.vanReceipts
      : structuredClone(INITIAL_SEED.onHandReceipts);

  db.onHandReceipts = rawReceipts.map((r) => {
    const vat = computeVatBreakdown(r.totalBaseTtd, r.taxRate ?? orgTaxRate);
    const normalizedTender =
      normalizeImmediatePaymentTender(r.paymentMethod) ||
      (String(r.paymentMethod || '').toUpperCase() === 'NET_TERMS'
        ? 'NET_TERMS'
        : 'CASH_ON_DELIVERY');
    return {
      ...r,
      id: String(r.id || 'INV-OH-2041')
        .replace(/^INV-VAN-/i, 'INV-OH-')
        .replace(/^OFFLINE-VAN-/i, 'OFFLINE-OH-'),
      repName: String(r.repName || 'Marcus R. (Items on Hand)').replace(/Van\s*#?\d*/gi, 'Items on Hand'),
      workflow: 'WF1_ON_HAND_IMMEDIATE',
      status: r.status === 'COMPLETED_FIELD_SALE' ? 'COMPLETED_ON_HAND_SALE' : r.status,
      paymentMethod: normalizedTender,
      taxRate: vat.taxRate,
      vatAmountTtd: r.vatAmountTtd !== undefined ? roundCurrency(r.vatAmountTtd) : vat.vatAmountTtd,
      totalWithVatTtd:
        r.totalWithVatTtd !== undefined ? roundCurrency(r.totalWithVatTtd) : vat.totalWithVatTtd
    };
  });
  delete db.vanReceipts;

  // 6. QuickBooks Sync Log normalization + 200-entry ring cap
  if (Array.isArray(db.quickbooksSyncLog)) {
    db.quickbooksSyncLog = db.quickbooksSyncLog
      .map((entry) => ({
        ...entry,
        entityType: entry.entityType === 'VAN_TRANSFER' ? 'ON_HAND_TRANSFER' : entry.entityType,
        sourceRef: String(entry.sourceRef || '')
          .replace(/INV-VAN-/gi, 'INV-OH-')
          .replace(/VAN-04/gi, 'OH-REP-01')
      }))
      .slice(0, LOG_RING_CAP);
  } else {
    db.quickbooksSyncLog = structuredClone(INITIAL_SEED.quickbooksSyncLog);
  }

  // 7. Staged Spec Items & Quarantine Records
  if (!Array.isArray(db.stagedSpecItems)) {
    db.stagedSpecItems = structuredClone(INITIAL_SEED.stagedSpecItems);
  } else {
    db.stagedSpecItems = db.stagedSpecItems.map((s) => ({
      onHandStockUnits: 12,
      warehouseStockUnits: 120,
      ...s
    }));
  }

  if (!Array.isArray(db.quarantineRecords)) {
    db.quarantineRecords = structuredClone(INITIAL_SEED.quarantineRecords);
  } else {
    db.quarantineRecords = db.quarantineRecords.map((q) => {
      const prod = db.products.find((p) => p.sku.toUpperCase() === String(q.sku || '').toUpperCase());
      const title = q.productTitle || q.productName || prod?.title || q.sku;
      const notes = q.conditionNotes || q.damageNotes || 'Damaged during transit';
      const cost = Number(q.unitCostBaseTtd ?? prod?.costPriceTtd ?? 95);
      const qty = Number(q.damagedUnits ?? q.quantityUnits ?? q.remainingUnits ?? 1);
      return {
        ...q,
        productName: title,
        productTitle: title,
        quantityUnits: qty,
        damagedUnits: qty,
        unitCostBaseTtd: cost,
        damageNotes: notes,
        conditionNotes: notes,
        createdAt: q.createdAt || q.receivedAt || new Date().toISOString()
      };
    });
  }
  if (!db.processedIdempotencyKeys || typeof db.processedIdempotencyKeys !== 'object') {
    db.processedIdempotencyKeys = {};
  }
  if (!db.aiUsageByOrgMonth || typeof db.aiUsageByOrgMonth !== 'object') {
    db.aiUsageByOrgMonth = {};
  }

  // 8. Inventory Ledger & Stock Transfers
  if (!Array.isArray(db.inventoryLedger) || db.inventoryLedger.length === 0) {
    db.inventoryLedger = structuredClone(INITIAL_SEED.inventoryLedger);
  }
  if (!Array.isArray(db.stockTransfers) || db.stockTransfers.length === 0) {
    db.stockTransfers = structuredClone(INITIAL_SEED.stockTransfers);
  }

  // 9. Users & RBAC Accounts Backfill + display string scrub
  if (!Array.isArray(db.users) || db.users.length === 0) {
    db.users = structuredClone(INITIAL_USERS_SEED);
  } else {
    for (const seedUser of INITIAL_USERS_SEED) {
      const foundIdx = db.users.findIndex(
        (u) => u.email.toLowerCase() === seedUser.email.toLowerCase()
      );
      if (foundIdx === -1) {
        db.users.push(structuredClone(seedUser));
      } else {
        const current = db.users[foundIdx];
        const cleanName =
          current.name === 'Senmizu Super Admin' ? 'Meridian Platform Admin' : current.name || seedUser.name;
        const cleanOrgName =
          current.organizationName === 'Senmizu Platform Governance HQ'
            ? 'Meridian Platform Governance'
            : current.organizationName || seedUser.organizationName;
        db.users[foundIdx] = {
          ...seedUser,
          ...current,
          name: cleanName,
          organizationName: cleanOrgName,
          role: current.role || seedUser.role,
          orgId: seedUser.orgId,
          passwordHash: current.passwordHash || seedUser.passwordHash,
          status: current.status || seedUser.status || 'ACTIVE'
        };
      }
    }
  }

  // 10. Sign-Up Requests, Organization Notifications, Organizations & Audit Log (with 200-entry ring caps)
  if (!Array.isArray(db.signupRequests)) {
    db.signupRequests = structuredClone(INITIAL_SIGNUP_REQUESTS_SEED);
  }
  if (!Array.isArray(db.notifications)) {
    db.notifications = structuredClone(INITIAL_NOTIFICATIONS_SEED);
  } else {
    db.notifications = db.notifications.slice(0, LOG_RING_CAP);
  }
  if (!Array.isArray(db.organizations) || db.organizations.length === 0) {
    db.organizations = structuredClone(INITIAL_ORGANIZATIONS_SEED);
  } else {
    db.organizations = db.organizations.map((org) =>
      org.name === 'Senmizu Platform Governance HQ' || org.id === 'org_senmizu_hq'
        ? {
            ...org,
            id: 'org_meridian_hq',
            name: 'Meridian Platform Governance',
            quickbooksCompanyName: 'Meridian Cloud Operations'
          }
        : org
    );
  }
  if (!Array.isArray(db.platformAuditLog) || db.platformAuditLog.length === 0) {
    db.platformAuditLog = structuredClone(INITIAL_AUDIT_LOG_SEED);
  } else {
    db.platformAuditLog = db.platformAuditLog.slice(0, LOG_RING_CAP);
  }

  if (!Array.isArray(db.quarantineRecords)) {
    db.quarantineRecords = structuredClone(INITIAL_SEED.quarantineRecords);
  } else {
    db.quarantineRecords = db.quarantineRecords.map((rec) => ({
      ...rec,
      productTitle: rec.productTitle || rec.productName || rec.sku,
      productName: rec.productName || rec.productTitle || rec.sku,
      conditionNotes: rec.conditionNotes || rec.damageNotes || '',
      damageNotes: rec.damageNotes || rec.conditionNotes || '',
      unitCostBaseTtd: Number(rec.unitCostBaseTtd ?? 95),
      resolutions: Array.isArray(rec.resolutions) ? rec.resolutions : []
    }));
  }

  // Enforce explicit orgId stamping across every tenant collection so zero records are org-less
  const defaultOrgId = db.organization.id || 'org_carib_trade_tt';
  db.locations = (db.locations || []).map((l) => ({ ...l, orgId: l.orgId || defaultOrgId }));
  db.products = (db.products || []).map((p) => ({ ...p, orgId: p.orgId || defaultOrgId }));
  db.customers = (db.customers || []).map((c) => ({ ...c, orgId: c.orgId || defaultOrgId }));
  db.quotes = (db.quotes || []).map((q) => ({ ...q, orgId: q.orgId || defaultOrgId }));
  db.onHandReceipts = (db.onHandReceipts || []).map((r) => ({ ...r, orgId: r.orgId || defaultOrgId }));
  db.quickbooksSyncLog = (db.quickbooksSyncLog || []).map((e) => ({ ...e, orgId: e.orgId || defaultOrgId }));
  db.stagedSpecItems = (db.stagedSpecItems || []).map((s) => ({ ...s, orgId: s.orgId || defaultOrgId }));
  db.quarantineRecords = (db.quarantineRecords || []).map((q) => ({ ...q, orgId: q.orgId || defaultOrgId }));
  db.inventoryLedger = (db.inventoryLedger || []).map((e) => ({ ...e, orgId: e.orgId || defaultOrgId }));
  db.stockTransfers = (db.stockTransfers || []).map((t) => ({ ...t, orgId: t.orgId || defaultOrgId }));
  db.driveTokensByUserOrg = db.driveTokensByUserOrg && typeof db.driveTokensByUserOrg === 'object' ? db.driveTokensByUserOrg : {};
  db.driveOAuthSessions = db.driveOAuthSessions && typeof db.driveOAuthSessions === 'object' ? db.driveOAuthSessions : {};

  return db;
}

function readJsonBody(req) {
  if (req._meridianParsedBody !== undefined) {
    return Promise.resolve(req._meridianParsedBody);
  }
  return new Promise((resolve, reject) => {
    let totalBytes = 0;
    const chunks = [];
    let rejected = false;
    req.on('data', (chunk) => {
      if (rejected) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8');
      totalBytes += buf.length;
      if (totalBytes > MAX_JSON_BODY_BYTES) {
        rejected = true;
        const err = new Error('Request JSON payload exceeds 15 MiB limit.');
        err.statusCode = 413;
        err.code = 'PAYLOAD_TOO_LARGE';
        reject(err);
        return;
      }
      chunks.push(buf);
    });
    req.on('end', () => {
      if (rejected) return;
      if (totalBytes === 0) {
        req._meridianParsedBody = {};
        return resolve({});
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        req._meridianParsedBody = parsed;
        resolve(parsed);
      } catch (e) {
        e.statusCode = 400;
        e.code = 'INVALID_JSON';
        reject(e);
      }
    });
    req.on('error', (err) => {
      if (!rejected) {
        rejected = true;
        reject(err);
      }
    });
  });
}

function sendJson(res, statusCode, payload) {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With, X-Meridian-Token');
  res.end(JSON.stringify(payload));
}

export function createMeridianApiMiddleware(options = {}) {
  const instanceDbPath = path.resolve(
    options.dbPath || process.env.MERIDIAN_DB_PATH || DEFAULT_DB_PATH
  );
  const instanceUploadsDir = options.uploadsDir;
  const instanceFetchImpl = options.fetchImpl || fetch;
  const enforceStrictAuth = Boolean(options.enforceStrictAuth);
  const instanceAiConfigured = Boolean(
    String(options.geminiApiKey ?? process.env.GEMINI_API_KEY ?? '').trim()
  );
  const instanceDriveConfigured = isGoogleDriveConfigured(process.env, {
    clientId: options.driveClientId,
    clientSecret: options.driveClientSecret
  });
  const sanitizeBootstrapForRole = (snap, viewerUser) =>
    baseSanitizeBootstrapForRole(snap, viewerUser, {
      aiConfigured: instanceAiConfigured,
      driveConfigured: instanceDriveConfigured
    });

  let ensureHydratedPromise = null;
  let stateMutex = Promise.resolve();

  function withStateLock(fn) {
    const nextRun = stateMutex.then(() => fn());
    stateMutex = nextRun.catch(() => {});
    return nextRun;
  }

  function saveDb(data) {
    if (data && typeof data === 'object') {
      delete data.vanReceipts;
      if (Array.isArray(data.quickbooksSyncLog) && data.quickbooksSyncLog.length > LOG_RING_CAP) {
        data.quickbooksSyncLog = data.quickbooksSyncLog.slice(0, LOG_RING_CAP);
      }
      if (Array.isArray(data.platformAuditLog) && data.platformAuditLog.length > LOG_RING_CAP) {
        data.platformAuditLog = data.platformAuditLog.slice(0, LOG_RING_CAP);
      }
      if (Array.isArray(data.notifications) && data.notifications.length > LOG_RING_CAP) {
        data.notifications = data.notifications.slice(0, LOG_RING_CAP);
      }
    }
    const dir = path.dirname(instanceDbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const nextJson = JSON.stringify(data, null, 2);
    let changed = true;
    if (fs.existsSync(instanceDbPath)) {
      try {
        const existing = fs.readFileSync(instanceDbPath, 'utf8');
        if (existing === nextJson) changed = false;
      } catch {
        // proceed with write
      }
    }
    if (changed) {
      fs.writeFileSync(instanceDbPath, nextJson, 'utf8');
    }
    if (!options.skipCloudSync) {
      syncStateToCloudFirestore(data).catch(() => {});
    }
  }

  function loadDb() {
    try {
      if (fs.existsSync(instanceDbPath)) {
        const raw = fs.readFileSync(instanceDbPath, 'utf8');
        const parsed = JSON.parse(raw);
        const normalized = normalizeDb(structuredClone(parsed));
        if (JSON.stringify(parsed) !== JSON.stringify(normalized)) {
          saveDb(normalized);
        }
        return normalized;
      }
    } catch (err) {
      console.warn('[MERIDIAN Local DB] Failed to read DB, re-seeding:', err.message);
    }
    const seeded = normalizeDb(structuredClone(INITIAL_SEED));
    saveDb(seeded);
    return seeded;
  }

  function requireAuthRole(req, reqUser, res, allowedRoles = []) {
    const allowUnauthTest =
      !enforceStrictAuth &&
      process.env.MERIDIAN_ALLOW_UNAUTH_TEST === 'true' &&
      !process.env.K_SERVICE &&
      process.env.NODE_ENV !== 'production';

    const hasExplicitToken = Boolean(
      req.headers?.authorization || req.headers?.Authorization || req.headers?.['x-meridian-token']
    );

    if (!reqUser) {
      if (allowUnauthTest && !hasExplicitToken) {
        return true;
      }
      sendJson(res, 401, {
        ok: false,
        status: 'error',
        code: 'AUTH_REQUIRED',
        error: 'Authentication required.',
        message: 'Authentication required.'
      });
      return false;
    }

    if (allowedRoles.length > 0 && !allowedRoles.includes(reqUser.role)) {
      sendJson(res, 403, {
        ok: false,
        status: 'error',
        code: 'FORBIDDEN_ROLE',
        error: 'Forbidden: insufficient role permissions.',
        message: 'Forbidden: insufficient role permissions.'
      });
      return false;
    }

    return true;
  }

  return async function meridianApiMiddleware(req, res, next) {
    const urlObj = new URL(req.url || '/', 'http://localhost');
    const pathname = urlObj.pathname;

    if (!pathname.startsWith('/api/v1/')) {
      return next();
    }

    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With, X-Meridian-Token');

    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }

    if (req.method === 'GET' && pathname === '/api/v1/health') {
      return sendJson(res, 200, {
        ok: true,
        status: 'ok',
        service: 'meridian-api',
        version: '1.0.0-beta.1'
      });
    }

    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        await readJsonBody(req);
      }

      if (!ensureHydratedPromise) {
        ensureHydratedPromise = options.skipCloudSync
          ? Promise.resolve(null)
          : hydrateFromCloudFirestoreIfAvailable(instanceDbPath).catch(() => null);
      }
      await ensureHydratedPromise;

      // External-I/O Route A: POST /api/v1/media/upload (validates auth, releases state lock during GCS/disk write)
      if (req.method === 'POST' && pathname === '/api/v1/media/upload') {
        const authCheck = await withStateLock(() => {
          const snap = loadDb();
          const usr = extractRequestUser(req, snap);
          if (!requireAuthRole(req, usr, res, ['ADMIN'])) {
            return { ok: false };
          }
          return { ok: true, user: usr };
        });
        if (!authCheck.ok) return;

        const body = await readJsonBody(req);
        const uploaded = await storeProductWebp({
          skuHint: body.skuHint || body.sku || 'product',
          mimeType: body.mimeType || 'image/webp',
          dataBase64: body.dataBase64 || body.dataUrl || body.base64 || '',
          uploadsDir: instanceUploadsDir,
          fetchImpl: instanceFetchImpl
        });

        return sendJson(res, 200, {
          ok: true,
          status: 'ok',
          imageUrl: uploaded.imageUrl,
          bytes: uploaded.bytes
        });
      }

      // External-I/O Route B: POST /api/v1/ai/purchase-intake (Multimodal Supplier Invoice / Receipt Parser)
      if (req.method === 'POST' && pathname === '/api/v1/ai/purchase-intake') {
        const preflight = await withStateLock(() => {
          const snap = loadDb();
          const usr = extractRequestUser(req, snap);
          if (!requireAuthRole(req, usr, res, ['ADMIN'])) {
            return { ok: false };
          }
          const activeOrgId = resolveViewerOrgId(usr, snap);
          const effectiveKey = String(options.geminiApiKey ?? process.env.GEMINI_API_KEY ?? '').trim();
          if (!effectiveKey) {
            sendJson(res, 503, {
              ok: false,
              status: 'error',
              code: 'AI_UNAVAILABLE',
              message:
                'AI purchase receipt parsing is not configured on this server. Add GEMINI_API_KEY (Paid Tier 1+) or enter rows via Manual Stock Receipt.'
            });
            return { ok: false };
          }
          const quota = getOrgAiQuotaInfo(snap, activeOrgId);
          if (quota.used >= quota.limit) {
            sendJson(res, 429, {
              ok: false,
              status: 'error',
              code: 'AI_QUOTA_EXCEEDED',
              aiQuota: quota,
              message: `Monthly AI intake limit (${quota.limit} calls for ${quota.month}) reached. Use Manual Stock Receipt for remaining deliveries.`
            });
            return { ok: false };
          }
          return {
            ok: true,
            orgId: activeOrgId,
            apiKey: effectiveKey,
            catalog: structuredClone((snap.products || []).filter((p) => belongsToOrg(p, activeOrgId))),
            orgCurrency: resolveOrganizationForOrgId(snap, activeOrgId)?.homeCurrency || 'TTD'
          };
        });
        if (!preflight.ok) return;

        const body = await readJsonBody(req);
        const parsedReceipt = await parseSupplierReceiptWebp({
          pages: Array.isArray(body.pages) ? body.pages : [],
          catalog: preflight.catalog,
          orgCurrency: preflight.orgCurrency,
          fxRates: CURRENCY_RATES_FROM_TTD,
          apiKey: preflight.apiKey,
          fetchImpl: instanceFetchImpl
        });

        const updatedQuota = await withStateLock(() => {
          const snap = loadDb();
          const quotaKey = `${preflight.orgId}::${getCurrentYearMonthUtc()}`;
          snap.aiUsageByOrgMonth = snap.aiUsageByOrgMonth || {};
          snap.aiUsageByOrgMonth[quotaKey] = Number(snap.aiUsageByOrgMonth[quotaKey] || 0) + 1;
          saveDb(snap);
          return getOrgAiQuotaInfo(snap, preflight.orgId);
        });

        return sendJson(res, 200, {
          ok: true,
          status: 'ok',
          ...parsedReceipt,
          modelUsed: parsedReceipt.modelUsed,
          receipt: parsedReceipt,
          aiQuota: updatedQuota
        });
      }

      // External-I/O Route C: POST /api/v1/ai/photo-batch-match (<= 8 384x384 WebP thumbnails per call)
      if (req.method === 'POST' && pathname === '/api/v1/ai/photo-batch-match') {
        const body = await readJsonBody(req);
        const photos = Array.isArray(body.photos) ? body.photos : [];
        if (photos.length === 0 || photos.length > 8) {
          return sendJson(res, 400, {
            ok: false,
            status: 'error',
            code: 'INVALID_PHOTO_BATCH',
            message: 'Each photo batch match request must include between 1 and 8 compressed WebP thumbnails.'
          });
        }

        const preflight = await withStateLock(() => {
          const snap = loadDb();
          const usr = extractRequestUser(req, snap);
          if (!requireAuthRole(req, usr, res, ['ADMIN'])) {
            return { ok: false };
          }
          const activeOrgId = resolveViewerOrgId(usr, snap);
          const effectiveKey = String(options.geminiApiKey ?? process.env.GEMINI_API_KEY ?? '').trim();
          if (!effectiveKey) {
            sendJson(res, 503, {
              ok: false,
              status: 'error',
              code: 'AI_UNAVAILABLE',
              message: 'AI vision photo matching is not configured on this server.'
            });
            return { ok: false };
          }
          const quota = getOrgAiQuotaInfo(snap, activeOrgId);
          if (quota.used >= quota.limit) {
            sendJson(res, 429, {
              ok: false,
              status: 'error',
              code: 'AI_QUOTA_EXCEEDED',
              aiQuota: quota,
              message: `Monthly AI limit (${quota.limit} calls for ${quota.month}) reached. Assign SKUs manually in the approval tray.`
            });
            return { ok: false };
          }
          return {
            ok: true,
            orgId: activeOrgId,
            apiKey: effectiveKey,
            catalog: structuredClone((snap.products || []).filter((p) => belongsToOrg(p, activeOrgId)))
          };
        });
        if (!preflight.ok) return;

        const batchResult = await matchProductPhotosBatch({
          photos,
          catalog: preflight.catalog,
          apiKey: preflight.apiKey,
          fetchImpl: instanceFetchImpl
        });

        const updatedQuota = await withStateLock(() => {
          const snap = loadDb();
          const quotaKey = `${preflight.orgId}::${getCurrentYearMonthUtc()}`;
          snap.aiUsageByOrgMonth = snap.aiUsageByOrgMonth || {};
          snap.aiUsageByOrgMonth[quotaKey] = Number(snap.aiUsageByOrgMonth[quotaKey] || 0) + 1;
          saveDb(snap);
          return getOrgAiQuotaInfo(snap, preflight.orgId);
        });

        return sendJson(res, 200, {
          ok: true,
          status: 'ok',
          modelUsed: batchResult.modelUsed,
          matches: batchResult.matches,
          aiQuota: updatedQuota
        });
      }

      // External-I/O Route D: POST /api/v1/ai/parse-order (Org-Scoped Text + Handwritten Photo + Voice + PDF Order Desk Parser)
      if (req.method === 'POST' && pathname === '/api/v1/ai/parse-order') {
        const startMs = Date.now();
        const body = await readJsonBody(req);
        const { customerId = '', rawText = '', attachments = [] } = body;
        const cleanRawText = String(rawText || '').trim();
        const rawAttachments = Array.isArray(attachments) ? attachments : [];
        const mediaAttachments = rawAttachments.filter(
          (a) => a && (a.dataBase64 || a.dataUrl || a.base64)
        );
        const hasVisualAttachment = mediaAttachments.some((a) => a.kind !== 'AUDIO');

        const preflight = await withStateLock(() => {
          const snap = loadDb();
          const usr = extractRequestUser(req, snap);
          if (!requireAuthRole(req, usr, res, ['SALES_REP', 'ADMIN'])) {
            return { ok: false };
          }

          const activeOrgId = resolveViewerOrgId(usr, snap);
          const orgMeta = resolveOrganizationForOrgId(snap, activeOrgId);

          if (customerId) {
            const cust = (snap.customers || []).find((c) => c.id === customerId);
            if (cust && !belongsToOrg(cust, activeOrgId)) {
              sendJson(res, 403, {
                ok: false,
                status: 'error',
                code: 'FORBIDDEN_CROSS_ORG',
                message: 'Forbidden: selected customer belongs to another organization.'
              });
              return { ok: false };
            }
          }

          const orgProducts = structuredClone(
            (snap.products || []).filter((p) => belongsToOrg(p, activeOrgId))
          );
          const orgAliases = scopeSkuAliasesToOrg(snap, activeOrgId);
          const effectiveCustomerId =
            customerId ||
            (snap.customers || []).find((c) => belongsToOrg(c, activeOrgId))?.id ||
            '';
          const effectiveKey = String(options.geminiApiKey ?? process.env.GEMINI_API_KEY ?? '').trim();

          // Local deterministic parse when no binary media requires vision/audio OCR, or when speech transcript was captured without API key
          if (mediaAttachments.length === 0 || (!effectiveKey && cleanRawText && !hasVisualAttachment)) {
            if (mediaAttachments.length > 0 && !effectiveKey && !cleanRawText) {
              sendJson(res, 503, {
                ok: false,
                status: 'error',
                code: 'AI_UNAVAILABLE',
                message:
                  'Configure GEMINI_API_KEY on the backend server to transcribe voice recordings or read handwritten photos/PDFs.'
              });
              return { ok: false };
            }
            const parsedItems = parseUnstructuredOrderText(
              cleanRawText,
              orgProducts,
              effectiveCustomerId,
              orgAliases
            );
            sendJson(res, 200, {
              ok: true,
              status: 'ok',
              modelUsed: 'org-scoped-local-parser',
              latencyMs: Math.max(12, Date.now() - startMs),
              orgId: activeOrgId,
              organizationName: orgMeta.name,
              catalogSize: orgProducts.length,
              orgScoped: {
                orgId: activeOrgId,
                orgName: orgMeta.name,
                catalogCount: orgProducts.length
              },
              transcript: cleanRawText,
              parsedItems,
              unmatchedPhrases: []
            });
            return { ok: false, alreadyResponded: true };
          }

          if (!effectiveKey) {
            sendJson(res, 503, {
              ok: false,
              status: 'error',
              code: 'AI_UNAVAILABLE',
              message:
                'Configure GEMINI_API_KEY on the backend server to extract items from handwritten photos, PDFs, or voice notes.'
            });
            return { ok: false };
          }

          const quota = getOrgAiQuotaInfo(snap, activeOrgId);
          if (quota.used >= quota.limit) {
            sendJson(res, 429, {
              ok: false,
              status: 'error',
              code: 'AI_QUOTA_EXCEEDED',
              aiQuota: quota,
              message: `Monthly AI limit (${quota.limit} calls for ${quota.month}) reached for ${orgMeta.name}.`
            });
            return { ok: false };
          }

          return {
            ok: true,
            orgId: activeOrgId,
            orgName: orgMeta.name,
            apiKey: effectiveKey,
            customerId: effectiveCustomerId,
            catalog: orgProducts,
            customerAliases: orgAliases
          };
        });
        if (!preflight.ok) return;

        const mmResult = await parseOrderDeskMultimodal({
          rawText: cleanRawText,
          attachments: mediaAttachments,
          catalog: preflight.catalog,
          customerId: preflight.customerId,
          customerAliases: preflight.customerAliases,
          orgName: preflight.orgName,
          apiKey: preflight.apiKey,
          fetchImpl: instanceFetchImpl
        });

        let updatedQuota = null;
        await withStateLock(() => {
          const snap = loadDb();
          const quotaKey = `${preflight.orgId}::${getCurrentYearMonthUtc()}`;
          snap.aiUsageByOrgMonth = snap.aiUsageByOrgMonth || {};
          snap.aiUsageByOrgMonth[quotaKey] = Number(snap.aiUsageByOrgMonth[quotaKey] || 0) + 1;
          saveDb(snap);
          updatedQuota = getOrgAiQuotaInfo(snap, preflight.orgId);
        });

        return sendJson(res, 200, {
          ok: true,
          status: 'ok',
          modelUsed: mmResult.modelUsed,
          latencyMs: Math.max(15, Date.now() - startMs),
          orgId: preflight.orgId,
          organizationName: preflight.orgName,
          catalogSize: preflight.catalog.length,
          orgScoped: {
            orgId: preflight.orgId,
            orgName: preflight.orgName,
            catalogCount: preflight.catalog.length
          },
          aiQuota: updatedQuota,
          transcript: mmResult.transcript,
          parsedItems: mmResult.parsedItems,
          unmatchedPhrases: mmResult.unmatchedPhrases
        });
      }

      // External-I/O Route E: Google Drive OAuth2 + Folder Browser / Bulk Folder Import (Strictly scoped by orgId::userId)
      if (pathname.startsWith('/api/v1/drive/')) {
        const driveCreds = getGoogleDriveCredentials(process.env, {
          clientId: options.driveClientId,
          clientSecret: options.driveClientSecret,
          redirectUri: options.driveRedirectUri
        });
        const driveConfigured = isGoogleDriveConfigured(process.env, {
          clientId: driveCreds.clientId,
          clientSecret: driveCreds.clientSecret
        });

        const resolveDriveRedirectUri = () => {
          if (driveCreds.redirectUri) return driveCreds.redirectUri;
          const proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
          const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost:5173')
            .split(',')[0]
            .trim();
          return `${proto}://${host}/api/v1/drive/oauth-callback`;
        };

        const prepareAuthorizedDriveToken = async () => {
          const preflight = await withStateLock(() => {
            const snap = loadDb();
            const usr = extractRequestUser(req, snap);
            if (!requireAuthRole(req, usr, res, ['SALES_REP', 'ADMIN', 'SUPER_ADMIN'])) {
              return { ok: false };
            }
            if (!driveConfigured) {
              sendJson(res, 503, {
                ok: false,
                status: 'error',
                code: 'DRIVE_NOT_CONFIGURED',
                message:
                  'Google Drive API credentials (GOOGLE_DRIVE_CLIENT_ID / GOOGLE_DRIVE_CLIENT_SECRET) are not configured on the server.'
              });
              return { ok: false };
            }
            const activeOrgId = resolveViewerOrgId(usr, snap);
            const callerId = usr?.id || 'usr_test_default';
            const tokenKey = `${activeOrgId}::${callerId}`;
            const tokenRecord = snap.driveTokensByUserOrg?.[tokenKey];
            if (!tokenRecord || !tokenRecord.accessToken) {
              sendJson(res, 401, {
                ok: false,
                status: 'error',
                code: 'DRIVE_NOT_CONNECTED',
                message: 'Connect your Google Drive account to browse and import Drive folders.'
              });
              return { ok: false };
            }
            return {
              ok: true,
              tokenKey,
              tokenRecord: structuredClone(tokenRecord)
            };
          });
          if (!preflight.ok) return null;

          let accessToken = preflight.tokenRecord.accessToken;
          if (
            preflight.tokenRecord.expiresAtMs &&
            Number(preflight.tokenRecord.expiresAtMs) <= Date.now() &&
            preflight.tokenRecord.refreshToken
          ) {
            const refreshed = await refreshDriveAccessToken({
              refreshToken: preflight.tokenRecord.refreshToken,
              clientId: driveCreds.clientId,
              clientSecret: driveCreds.clientSecret,
              fetchImpl: instanceFetchImpl
            });
            accessToken = refreshed.accessToken;
            await withStateLock(() => {
              const snap = loadDb();
              snap.driveTokensByUserOrg = snap.driveTokensByUserOrg || {};
              if (snap.driveTokensByUserOrg[preflight.tokenKey]) {
                snap.driveTokensByUserOrg[preflight.tokenKey].accessToken = refreshed.accessToken;
                snap.driveTokensByUserOrg[preflight.tokenKey].expiresAtMs = refreshed.expiresAtMs;
                saveDb(snap);
              }
            });
          }

          return { tokenKey: preflight.tokenKey, accessToken };
        };

        // E1. GET /api/v1/drive/status
        if (req.method === 'GET' && pathname === '/api/v1/drive/status') {
          return await withStateLock(() => {
            const snap = loadDb();
            const usr = extractRequestUser(req, snap);
            if (!requireAuthRole(req, usr, res, ['SALES_REP', 'ADMIN', 'SUPER_ADMIN'])) return;
            const activeOrgId = resolveViewerOrgId(usr, snap);
            const callerId = usr?.id || 'usr_test_default';
            const tokenRecord = snap.driveTokensByUserOrg?.[`${activeOrgId}::${callerId}`];
            return sendJson(res, 200, {
              ok: true,
              status: 'ok',
              configured: driveConfigured,
              connected: Boolean(tokenRecord?.accessToken),
              email: tokenRecord?.email || '',
              reason: driveConfigured
                ? undefined
                : 'Set GOOGLE_DRIVE_CLIENT_ID and GOOGLE_DRIVE_CLIENT_SECRET in server environment to enable Google Drive Folder import.'
            });
          });
        }

        // E2. POST /api/v1/drive/auth-url
        if (req.method === 'POST' && pathname === '/api/v1/drive/auth-url') {
          const body = await readJsonBody(req);
          const platform = body.platform === 'android' ? 'android' : 'web';
          return await withStateLock(() => {
            const snap = loadDb();
            const usr = extractRequestUser(req, snap);
            if (!requireAuthRole(req, usr, res, ['SALES_REP', 'ADMIN', 'SUPER_ADMIN'])) return;
            if (!driveConfigured) {
              return sendJson(res, 503, {
                ok: false,
                status: 'error',
                code: 'DRIVE_NOT_CONFIGURED',
                message:
                  'Google Drive API credentials are not configured on this server. Use Device Folder import or configure GOOGLE_DRIVE_CLIENT_ID / GOOGLE_DRIVE_CLIENT_SECRET.'
              });
            }

            const activeOrgId = resolveViewerOrgId(usr, snap);
            const callerId = usr?.id || 'usr_test_default';
            const tokenKey = `${activeOrgId}::${callerId}`;
            const sessionKey = `drv_${generateUuidV7()}`;
            const redirectUri = resolveDriveRedirectUri();
            const state = createDriveOAuthState(
              {
                orgId: activeOrgId,
                userId: callerId,
                sessionKey,
                platform,
                redirectUri
              },
              getTokenSigningSecret()
            );
            snap.driveOAuthSessions = snap.driveOAuthSessions || {};
            snap.driveOAuthSessions[sessionKey] = {
              tokenKey,
              orgId: activeOrgId,
              userId: callerId,
              status: 'PENDING',
              createdAt: new Date().toISOString()
            };
            saveDb(snap);

            const authUrl = buildDriveAuthUrl({
              clientId: driveCreds.clientId,
              redirectUri,
              state
            });
            return sendJson(res, 200, {
              ok: true,
              status: 'ok',
              authUrl,
              sessionKey
            });
          });
        }

        // E3. GET /api/v1/drive/oauth-callback (Authenticated strictly via HMAC state token)
        if (req.method === 'GET' && pathname === '/api/v1/drive/oauth-callback') {
          const code = urlObj.searchParams.get('code') || '';
          const stateParam = urlObj.searchParams.get('state') || '';
          const oauthError = urlObj.searchParams.get('error') || '';

          const verifiedState = verifyDriveOAuthState(stateParam, getTokenSigningSecret());
          if (!verifiedState) {
            return sendJson(res, 403, {
              ok: false,
              status: 'error',
              code: 'INVALID_OAUTH_STATE',
              message: 'Google Drive authorization state expired or invalid.'
            });
          }

          if (oauthError || !code) {
            await withStateLock(() => {
              const snap = loadDb();
              if (snap.driveOAuthSessions?.[verifiedState.sessionKey]) {
                snap.driveOAuthSessions[verifiedState.sessionKey].status = 'DENIED';
                snap.driveOAuthSessions[verifiedState.sessionKey].error = oauthError || 'Authorization cancelled.';
                saveDb(snap);
              }
            });
            res.statusCode = 200;
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            res.end(
              `<!doctype html><html><body style="font-family:sans-serif;padding:24px;text-align:center;"><h3>Google Drive authorization cancelled</h3><p>You may return to MERIDIAN.</p><script>setTimeout(function(){try{window.close();}catch(e){}},400);</script></body></html>`
            );
            return;
          }

          const tokenBundle = await exchangeDriveCodeForToken({
            code,
            clientId: driveCreds.clientId,
            clientSecret: driveCreds.clientSecret,
            redirectUri: verifiedState.redirectUri || resolveDriveRedirectUri(),
            fetchImpl: instanceFetchImpl
          });

          const tokenKey = `${verifiedState.orgId}::${verifiedState.userId}`;
          await withStateLock(() => {
            const snap = loadDb();
            snap.driveTokensByUserOrg = snap.driveTokensByUserOrg || {};
            snap.driveTokensByUserOrg[tokenKey] = {
              orgId: verifiedState.orgId,
              userId: verifiedState.userId,
              accessToken: tokenBundle.accessToken,
              refreshToken:
                tokenBundle.refreshToken || snap.driveTokensByUserOrg[tokenKey]?.refreshToken || '',
              expiresAtMs: tokenBundle.expiresAtMs,
              email: tokenBundle.email || ''
            };
            snap.driveOAuthSessions = snap.driveOAuthSessions || {};
            if (snap.driveOAuthSessions[verifiedState.sessionKey]) {
              snap.driveOAuthSessions[verifiedState.sessionKey].status = 'CONNECTED';
              snap.driveOAuthSessions[verifiedState.sessionKey].email = tokenBundle.email || '';
            }
            saveDb(snap);
          });

          res.statusCode = 200;
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          if (verifiedState.platform === 'android') {
            res.end(
              `<!doctype html><html><body style="font-family:sans-serif;padding:24px;text-align:center;"><h3>Google Drive Connected</h3><p>Returning to MERIDIAN...</p><a href="com.senmizu.meridian://drive-auth?status=connected" style="display:inline-block;margin-top:12px;padding:12px 20px;background:#0F523E;color:#fff;border-radius:10px;text-decoration:none;font-weight:bold;">Return to Meridian App</a><script>window.location.href="com.senmizu.meridian://drive-auth?status=connected";</script></body></html>`
            );
          } else {
            res.end(
              `<!doctype html><html><body style="font-family:sans-serif;padding:24px;text-align:center;"><h3>Google Drive Connected</h3><p>You can close this window and continue in MERIDIAN.</p><script>try{if(window.opener){window.opener.postMessage({type:'meridian-drive-connected'},'*');}window.close();}catch(e){}</script></body></html>`
            );
          }
          return;
        }

        // E4. GET /api/v1/drive/poll?sessionKey=...
        if (req.method === 'GET' && pathname === '/api/v1/drive/poll') {
          const sessionKey = urlObj.searchParams.get('sessionKey') || '';
          return await withStateLock(() => {
            const snap = loadDb();
            const usr = extractRequestUser(req, snap);
            if (!requireAuthRole(req, usr, res, ['SALES_REP', 'ADMIN', 'SUPER_ADMIN'])) return;
            const activeOrgId = resolveViewerOrgId(usr, snap);
            const callerId = usr?.id || 'usr_test_default';
            const expectedTokenKey = `${activeOrgId}::${callerId}`;
            const sess = snap.driveOAuthSessions?.[sessionKey];
            if (!sess) {
              return sendJson(res, 404, { ok: false, status: 'error', message: 'OAuth session not found.' });
            }
            if (sess.tokenKey !== expectedTokenKey) {
              return sendJson(res, 403, {
                ok: false,
                status: 'error',
                code: 'FORBIDDEN_CROSS_ORG',
                message: 'Forbidden: OAuth session belongs to another user or organization.'
              });
            }
            return sendJson(res, 200, {
              ok: true,
              status: sess.status,
              email: sess.email || '',
              error: sess.error || undefined
            });
          });
        }

        // E5. POST /api/v1/drive/disconnect
        if (req.method === 'POST' && pathname === '/api/v1/drive/disconnect') {
          return await withStateLock(() => {
            const snap = loadDb();
            const usr = extractRequestUser(req, snap);
            if (!requireAuthRole(req, usr, res, ['SALES_REP', 'ADMIN', 'SUPER_ADMIN'])) return;
            const activeOrgId = resolveViewerOrgId(usr, snap);
            const callerId = usr?.id || 'usr_test_default';
            const tokenKey = `${activeOrgId}::${callerId}`;
            if (snap.driveTokensByUserOrg?.[tokenKey]) {
              delete snap.driveTokensByUserOrg[tokenKey];
              saveDb(snap);
            }
            return sendJson(res, 200, { ok: true, status: 'ok', connected: false });
          });
        }

        // E6. GET /api/v1/drive/files?folderId=root&kinds=image,pdf&q=...
        if (req.method === 'GET' && pathname === '/api/v1/drive/files') {
          const authCtx = await prepareAuthorizedDriveToken();
          if (!authCtx) return;

          const folderId = urlObj.searchParams.get('folderId') || 'root';
          const kindsRaw = urlObj.searchParams.get('kinds') || 'image';
          const acceptKinds = kindsRaw
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
          const searchQuery = urlObj.searchParams.get('q') || '';
          const pageToken = urlObj.searchParams.get('pageToken') || '';

          try {
            const listed = await listDriveFolderContents({
              accessToken: authCtx.accessToken,
              folderId,
              acceptKinds,
              searchQuery,
              pageToken,
              fetchImpl: instanceFetchImpl
            });
            return sendJson(res, 200, {
              ok: true,
              status: 'ok',
              ...listed
            });
          } catch (err) {
            if (err?.code === 'DRIVE_REAUTH_REQUIRED') {
              await withStateLock(() => {
                const snap = loadDb();
                if (snap.driveTokensByUserOrg?.[authCtx.tokenKey]) {
                  delete snap.driveTokensByUserOrg[authCtx.tokenKey];
                  saveDb(snap);
                }
              });
            }
            throw err;
          }
        }

        // E7. POST /api/v1/drive/import-folder
        if (req.method === 'POST' && pathname === '/api/v1/drive/import-folder') {
          const authCtx = await prepareAuthorizedDriveToken();
          if (!authCtx) return;

          const body = await readJsonBody(req);
          const folderId = body.folderId || 'root';
          const acceptKinds = Array.isArray(body.acceptKinds) ? body.acceptKinds : ['image'];
          const includeSubfolders = Boolean(body.includeSubfolders);
          const maxFiles = Math.min(24, Math.max(1, Number(body.maxFiles || 24)));

          try {
            const imported = await importDriveFolderFiles({
              accessToken: authCtx.accessToken,
              folderId,
              acceptKinds,
              includeSubfolders,
              maxFiles,
              fetchImpl: instanceFetchImpl
            });
            return sendJson(res, 200, {
              ok: true,
              status: 'ok',
              ...imported
            });
          } catch (err) {
            if (err?.code === 'DRIVE_REAUTH_REQUIRED') {
              await withStateLock(() => {
                const snap = loadDb();
                if (snap.driveTokensByUserOrg?.[authCtx.tokenKey]) {
                  delete snap.driveTokensByUserOrg[authCtx.tokenKey];
                  saveDb(snap);
                }
              });
            }
            throw err;
          }
        }
      }

      return await withStateLock(async () => {
        const db = loadDb();
        const reqUser = extractRequestUser(req, db);

      // 0A. POST /api/v1/auth/login (Authenticates Super Admin, Admin, or Sales Rep)
      if (req.method === 'POST' && pathname === '/api/v1/auth/login') {
        const { email = '', password = '' } = await readJsonBody(req);
        const cleanEmail = String(email).trim().toLowerCase();

        // Check if account is still in pending or denied signup queue
        const signupEntry = (db.signupRequests || []).find(
          (s) => s.email.toLowerCase() === cleanEmail
        );
        const matchedUser = (db.users || []).find(
          (u) => u.email.toLowerCase() === cleanEmail
        );

        if (!matchedUser) {
          if (signupEntry && signupEntry.status === 'PENDING_APPROVAL') {
            return sendJson(res, 403, {
              ok: false,
              status: 'error',
              code: 'SIGNUP_PENDING_APPROVAL',
              error: 'Your account sign-up is pending approval by the Platform Administrator.',
              message: 'Your account sign-up is pending approval by the Platform Administrator.'
            });
          }
          if (signupEntry && signupEntry.status === 'DENIED') {
            return sendJson(res, 403, {
              ok: false,
              status: 'error',
              code: 'SIGNUP_DENIED',
              error: `Your account sign-up request was declined${
                signupEntry.decisionReason ? `: ${signupEntry.decisionReason}` : '.'
              }`,
              message: `Your account sign-up request was declined${
                signupEntry.decisionReason ? `: ${signupEntry.decisionReason}` : '.'
              }`
            });
          }
          return sendJson(res, 401, {
            ok: false,
            status: 'error',
            error: 'Invalid email address or password.',
            message: 'Invalid email address or password.'
          });
        }

        if (matchedUser.status !== 'ACTIVE') {
          return sendJson(res, 403, {
            ok: false,
            status: 'error',
            error: `Account status is ${matchedUser.status}. This account has been suspended or is not active. Contact the Platform Administrator.`,
            message: `Account status is ${matchedUser.status}. This account has been suspended or is not active. Contact the Platform Administrator.`
          });
        }

        if (!verifyPassword(password, matchedUser.passwordHash)) {
          return sendJson(res, 401, {
            ok: false,
            status: 'error',
            error: 'Invalid email address or password.',
            message: 'Invalid email address or password.'
          });
        }

        matchedUser.lastLoginAt = new Date().toISOString();
        db.platformAuditLog.unshift({
          id: `AUD-${Math.floor(1002 + db.platformAuditLog.length)}`,
          timestamp: matchedUser.lastLoginAt,
          actorEmail: matchedUser.email,
          actorRole: matchedUser.role,
          action: 'USER_LOGIN_SUCCESS',
          target: matchedUser.orgId,
          details: `${matchedUser.name} (${matchedUser.role}) authenticated into ${matchedUser.organizationName}.`
        });
        saveDb(db);

        const token = createSessionToken(matchedUser);
        return sendJson(res, 200, {
          ok: true,
          status: 'ok',
          token,
          user: sanitizeUserForClient(matchedUser),
          data: sanitizeBootstrapForRole(db, matchedUser)
        });
      }

      // 0B. POST /api/v1/auth/signup (Creates a Pending Sign-Up Request for Super Admin Approval)
      if (req.method === 'POST' && pathname === '/api/v1/auth/signup') {
        const {
          name = '',
          email = '',
          password = '',
          requestedRole = 'SALES_REP',
          organizationName = 'CaribTrade Wholesale Ltd.',
          orgId = 'org_carib_trade_tt',
          phone = '',
          notes = '',
          acceptedPrivacyPolicy = false
        } = await readJsonBody(req);

        const cleanEmail = String(email).trim().toLowerCase();
        const cleanName = String(name).trim();

        if (!cleanName || !cleanEmail || !cleanEmail.includes('@')) {
          return sendJson(res, 400, {
            status: 'error',
            message: 'Full name and a valid work email address are required.'
          });
        }
        if (!password || String(password).length < 6) {
          return sendJson(res, 400, {
            status: 'error',
            message: 'Password must be at least 6 characters.'
          });
        }
        if (!acceptedPrivacyPolicy) {
          return sendJson(res, 400, {
            status: 'error',
            message: 'You must accept the MERIDIAN Privacy Policy to submit a sign-up request.'
          });
        }

        const existingUser = (db.users || []).find(
          (u) => u.email.toLowerCase() === cleanEmail
        );
        if (existingUser) {
          return sendJson(res, 409, {
            status: 'error',
            message: 'An active account with this email already exists. Please sign in.'
          });
        }

        const existingSignup = (db.signupRequests || []).find(
          (s) => s.email.toLowerCase() === cleanEmail && s.status === 'PENDING_APPROVAL'
        );
        if (existingSignup) {
          return sendJson(res, 409, {
            status: 'error',
            message: 'A sign-up request for this email is already pending Super Admin review.'
          });
        }

        const roleNormalized = requestedRole === 'ADMIN' ? 'ADMIN' : 'SALES_REP';
        const resolvedOrgId =
          String(organizationName).toLowerCase().includes('caribtrade') || !orgId
            ? 'org_carib_trade_tt'
            : String(orgId).trim();

        const newSignup = {
          id: `SIGNUP-${Math.floor(103 + db.signupRequests.length)}`,
          name: cleanName,
          email: cleanEmail,
          passwordHash: hashPassword(password),
          requestedRole: roleNormalized,
          orgId: resolvedOrgId,
          organizationName: String(organizationName).trim() || 'CaribTrade Wholesale Ltd.',
          phone: String(phone).trim() || '+1 (868) 600-0000',
          notes: String(notes).trim() || `Requested ${roleNormalized} access via self-service portal.`,
          status: 'PENDING_APPROVAL',
          createdAt: new Date().toISOString()
        };

        db.signupRequests.unshift(newSignup);
        db.platformAuditLog.unshift({
          id: `AUD-${Math.floor(1002 + db.platformAuditLog.length)}`,
          timestamp: newSignup.createdAt,
          actorEmail: cleanEmail,
          actorRole: roleNormalized,
          action: 'SIGNUP_REQUEST_SUBMITTED',
          target: newSignup.id,
          details: `${cleanName} (${cleanEmail}) requested ${roleNormalized} account under ${newSignup.organizationName}.`
        });
        saveDb(db);

        return sendJson(res, 201, {
          status: 'ok',
          message:
            'Sign-up request submitted. A Platform Administrator will review and approve your request.',
          signupRequest: sanitizeSignupForClient(newSignup)
        });
      }

      // 0C. GET /api/v1/auth/me (Validates Session Token & Returns Role-Scoped Bootstrap)
      if (req.method === 'GET' && pathname === '/api/v1/auth/me') {
        if (!reqUser) {
          return sendJson(res, 401, {
            status: 'error',
            message: 'Authentication required.'
          });
        }
        return sendJson(res, 200, {
          status: 'ok',
          user: sanitizeUserForClient(reqUser),
          data: sanitizeBootstrapForRole(db, reqUser)
        });
      }

      // 0C-2. POST /api/v1/auth/delete-account (Google Play User Account Deletion Mandate)
      if (req.method === 'POST' && pathname === '/api/v1/auth/delete-account') {
        if (!reqUser) {
          return sendJson(res, 401, {
            status: 'error',
            message: 'Authentication required to delete your account.'
          });
        }

        const protectedReviewerEmails = new Set([
          'hello@senmizu.com',
          'mike190995@gmail.com',
          'mikerongordon@gmail.com'
        ]);
        const targetEmail = String(reqUser.email || '').trim().toLowerCase();

        if (protectedReviewerEmails.has(targetEmail)) {
          return sendJson(res, 403, {
            status: 'error',
            message:
              'Provisioned reviewer/demo accounts are safeguarded so evaluators can always sign in. Self-registered accounts are permanently erased.'
          });
        }

        db.users = (db.users || []).filter(
          (u) => String(u.email || '').trim().toLowerCase() !== targetEmail
        );
        db.signupRequests = (db.signupRequests || []).filter(
          (s) => String(s.email || '').trim().toLowerCase() !== targetEmail
        );
        db.platformAuditLog = db.platformAuditLog || [];
        db.platformAuditLog.unshift({
          id: `AUD-${Math.floor(1002 + db.platformAuditLog.length)}`,
          timestamp: new Date().toISOString(),
          actorEmail: targetEmail,
          actorRole: reqUser.role,
          action: 'ACCOUNT_DELETED',
          target: reqUser.id,
          details: `Permanent account & profile record deletion completed for ${targetEmail}.`
        });
        saveDb(db);

        return sendJson(res, 200, {
          status: 'ok',
          deletedEmail: targetEmail,
          message: 'Your account and associated personal records have been permanently deleted.'
        });
      }

      // 0D. POST /api/v1/super-admin/signups/decision (Super Admin Accepts or Denies Sign-Ups)
      if (req.method === 'POST' && pathname === '/api/v1/super-admin/signups/decision') {
        if (!reqUser || reqUser.role !== 'SUPER_ADMIN') {
          return sendJson(res, 403, {
            ok: false,
            status: 'error',
            message: 'Forbidden: Only Platform Super Administrators can accept or deny sign-ups.'
          });
        }

        const {
          signupId: rawSignupId,
          requestId: rawRequestId,
          decision: rawDecision,
          action: rawAction,
          decisionReason: rawReason,
          reason: rawReason2,
          overrideRole,
          assignedRole
        } = await readJsonBody(req);

        const signupId = rawSignupId || rawRequestId;
        const decision = String(rawDecision || rawAction || '').toUpperCase();
        const decisionReason = rawReason || rawReason2 || '';
        const roleOverride = overrideRole || assignedRole;

        const targetSignup = (db.signupRequests || []).find((s) => s.id === signupId);
        if (!targetSignup) {
          return sendJson(res, 404, {
            ok: false,
            status: 'error',
            message: `Sign-up request ${signupId} not found.`
          });
        }

        const nowIso = new Date().toISOString();
        const finalRole =
          roleOverride === 'ADMIN' || roleOverride === 'SALES_REP'
            ? roleOverride
            : targetSignup.requestedRole;

        if (decision === 'ACCEPT' || decision === 'APPROVE') {
          targetSignup.status = 'APPROVED';
          targetSignup.reviewedAt = nowIso;
          targetSignup.reviewedBy = reqUser.email;
          targetSignup.decisionReason =
            decisionReason || `Approved by Super Admin (${reqUser.email}) as ${finalRole}.`;

          let userRecord = (db.users || []).find(
            (u) => u.email.toLowerCase() === targetSignup.email.toLowerCase()
          );
          if (!userRecord) {
            userRecord = {
              id: `usr_${Date.now()}`,
              email: targetSignup.email,
              passwordHash: targetSignup.passwordHash || hashPassword('mike32550964'),
              name: targetSignup.name,
              role: finalRole,
              orgId: targetSignup.orgId || 'org_carib_trade_tt',
              organizationName: targetSignup.organizationName || 'CaribTrade Wholesale Ltd.',
              status: 'ACTIVE',
              assignedLocationId: finalRole === 'SALES_REP' ? 'loc_rep_on_hand_01' : undefined,
              phone: targetSignup.phone,
              createdAt: nowIso
            };
            db.users.unshift(userRecord);
          } else {
            userRecord.status = 'ACTIVE';
            userRecord.role = finalRole;
          }

          // Ensure organization exists in directory
          if (
            !db.organizations.some((o) => o.id === userRecord.orgId)
          ) {
            db.organizations.push({
              id: userRecord.orgId,
              name: userRecord.organizationName,
              homeCurrency: 'TTD',
              taxRate: 0.125,
              quickbooksCompanyName: userRecord.organizationName,
              status: 'ACTIVE',
              activeUsersCount: 1,
              productsCount: (db.products || []).filter((p) => belongsToOrg(p, userRecord.orgId)).length,
              createdAt: nowIso
            });
          }

          db.platformAuditLog.unshift({
            id: `AUD-${Math.floor(1002 + db.platformAuditLog.length)}`,
            timestamp: nowIso,
            actorEmail: reqUser.email,
            actorRole: 'SUPER_ADMIN',
            action: 'SIGNUP_ACCEPTED',
            target: targetSignup.email,
            details: `Accepted sign-up ${targetSignup.id} for ${targetSignup.name} (${targetSignup.email}) as ${finalRole} under ${targetSignup.organizationName}.`
          });
        } else if (decision === 'DENY' || decision === 'REJECT') {
          targetSignup.status = 'DENIED';
          targetSignup.reviewedAt = nowIso;
          targetSignup.reviewedBy = reqUser.email;
          targetSignup.decisionReason =
            decisionReason || 'Declined by Super Administrator during verification.';

          // If user was previously created, mark as DENIED
          const existingUsr = (db.users || []).find(
            (u) => u.email.toLowerCase() === targetSignup.email.toLowerCase()
          );
          if (existingUsr && existingUsr.role !== 'SUPER_ADMIN') {
            existingUsr.status = 'DENIED';
          }

          db.platformAuditLog.unshift({
            id: `AUD-${Math.floor(1002 + db.platformAuditLog.length)}`,
            timestamp: nowIso,
            actorEmail: reqUser.email,
            actorRole: 'SUPER_ADMIN',
            action: 'SIGNUP_DENIED',
            target: targetSignup.email,
            details: `Denied sign-up ${targetSignup.id} for ${targetSignup.name} (${targetSignup.email}). Reason: ${targetSignup.decisionReason}`
          });
        } else {
          return sendJson(res, 400, {
            ok: false,
            status: 'error',
            message: 'Decision must be ACCEPT or DENY.'
          });
        }

        saveDb(db);
        const sanitizedSignup = sanitizeSignupForClient(targetSignup);
        return sendJson(res, 200, {
          ok: true,
          status: 'ok',
          signup: sanitizedSignup,
          signupRequest: sanitizedSignup,
          reviewedRequest: sanitizedSignup,
          data: sanitizeBootstrapForRole(db, reqUser)
        });
      }

      // 0E. POST /api/v1/super-admin/users/status (Super Admin Role/Status Governance)
      if (req.method === 'POST' && pathname === '/api/v1/super-admin/users/status') {
        if (!reqUser || reqUser.role !== 'SUPER_ADMIN') {
          return sendJson(res, 403, {
            ok: false,
            status: 'error',
            message: 'Forbidden: Super Admin access required.'
          });
        }
        const { userId, status, role } = await readJsonBody(req);
        const targetUser = (db.users || []).find((u) => u.id === userId || u.email === userId);
        if (!targetUser) {
          return sendJson(res, 404, { ok: false, status: 'error', message: 'User not found.' });
        }
        if (targetUser.email.toLowerCase() === 'hello@senmizu.com' && status === 'SUSPENDED') {
          return sendJson(res, 400, {
            ok: false,
            status: 'error',
            message: 'Cannot suspend primary Super Admin account.'
          });
        }
        if (status) targetUser.status = status;
        if (role && targetUser.email.toLowerCase() !== 'hello@senmizu.com') {
          targetUser.role = role;
        }
        db.platformAuditLog.unshift({
          id: `AUD-${Math.floor(1002 + db.platformAuditLog.length)}`,
          timestamp: new Date().toISOString(),
          actorEmail: reqUser.email,
          actorRole: 'SUPER_ADMIN',
          action: 'USER_GOVERNANCE_UPDATED',
          target: targetUser.email,
          details: `Updated ${targetUser.email} -> role=${targetUser.role}, status=${targetUser.status}`
        });
        saveDb(db);
        return sendJson(res, 200, {
          ok: true,
          status: 'ok',
          user: sanitizeUserForClient(targetUser),
          data: sanitizeBootstrapForRole(db, reqUser)
        });
      }

      // 0F. GET /api/v1/notifications & POST /api/v1/notifications/read (Same-Org Admin Push Notifications)
      if (req.method === 'GET' && pathname === '/api/v1/notifications') {
        if (!reqUser || (reqUser.role !== 'ADMIN' && reqUser.role !== 'SUPER_ADMIN')) {
          return sendJson(res, 403, {
            status: 'error',
            message: 'Forbidden: Organization Admin role required to access admin push notifications.'
          });
        }
        const orgNotifs =
          reqUser.role === 'SUPER_ADMIN'
            ? db.notifications || []
            : (db.notifications || []).filter(
                (n) => n.orgId === reqUser.orgId && n.targetRole === 'ADMIN'
              );
        return sendJson(res, 200, {
          status: 'ok',
          notifications: orgNotifs
        });
      }

      if (req.method === 'POST' && pathname === '/api/v1/notifications/read') {
        if (!reqUser || (reqUser.role !== 'ADMIN' && reqUser.role !== 'SUPER_ADMIN')) {
          return sendJson(res, 403, {
            status: 'error',
            message: 'Forbidden: Admin role required.'
          });
        }
        const { notificationId, markAll = false } = await readJsonBody(req);
        const callerOrgId = resolveViewerOrgId(reqUser, db);
        for (const n of db.notifications || []) {
          if (reqUser.role !== 'SUPER_ADMIN' && !belongsToOrg(n, callerOrgId)) {
            continue;
          }
          if (markAll || n.id === notificationId) {
            if (!Array.isArray(n.readBy)) n.readBy = [];
            if (!n.readBy.includes(reqUser.email)) {
              n.readBy.push(reqUser.email);
            }
            if (!n.readBy.includes(reqUser.id)) {
              n.readBy.push(reqUser.id);
            }
          }
        }
        saveDb(db);
        return sendJson(res, 200, {
          ok: true,
          status: 'ok',
          data: sanitizeBootstrapForRole(db, reqUser)
        });
      }

      // 1. GET /api/v1/bootstrap (Role-Segmented Data Payload)
      if (req.method === 'GET' && pathname === '/api/v1/bootstrap') {
        if (!requireAuthRole(req, reqUser, res, ['SALES_REP', 'ADMIN', 'SUPER_ADMIN'])) {
          return;
        }
        return sendJson(res, 200, {
          status: 'ok',
          timestamp: new Date().toISOString(),
          data: sanitizeBootstrapForRole(db, reqUser)
        });
      }

      // 2. POST /api/v1/orders/split (Executes Hybrid Workflow 1 / 2 / 3 Cart Split with UUIDv7 Idempotency)
      if (req.method === 'POST' && pathname === '/api/v1/orders/split') {
        if (!requireAuthRole(req, reqUser, res, ['SALES_REP', 'ADMIN'])) {
          return;
        }
        const body = await readJsonBody(req);
        const rawInputLines =
          Array.isArray(body.lines) && body.lines.length > 0
            ? body.lines
            : Array.isArray(body.cartLines)
            ? body.cartLines
            : [];
        const {
          customerId = 'cust_bess_hardware',
          currency = 'TTD',
          idempotencyKey = generateUuidV7(),
          notes = '',
          paymentMethod: rawPaymentMethod = 'CASH_ON_DELIVERY',
          paymentReference = '',
          offlineReplay = false,
          customerSignatureDataUrl = '',
          deliveryNotes = ''
        } = body;

        const activeOrgId = resolveViewerOrgId(reqUser, db);
        const orgRecord = resolveOrganizationForOrgId(db, activeOrgId);

        // Idempotency Check: prevent double stock deduction or duplicate quote creation on offline replay/retry
        const existingReceipt = db.onHandReceipts.find(
          (r) => r.idempotencyKey === idempotencyKey && belongsToOrg(r, activeOrgId)
        );
        const existingLedger = db.inventoryLedger.find(
          (e) => e.idempotencyKey === idempotencyKey && belongsToOrg(e, activeOrgId)
        );
        const existingWf2Quote = db.quotes.find(
          (q) =>
            (q.idempotencyKey === idempotencyKey || q.idempotencyKey === `${idempotencyKey}-wf2`) &&
            belongsToOrg(q, activeOrgId)
        );
        const existingWf3Quote = db.quotes.find(
          (q) => q.idempotencyKey === `${idempotencyKey}-wf3` && belongsToOrg(q, activeOrgId)
        );
        if (existingReceipt || existingLedger || existingWf2Quote || existingWf3Quote) {
          return sendJson(res, 200, {
            status: 'ok',
            idempotentReplay: true,
            createdDocuments: {
              onHandReceipt: existingReceipt || null,
              vanReceipt: existingReceipt || null,
              warehouseQuote: existingWf2Quote || null,
              backorderPoQuote: existingWf3Quote || null
            },
            data: sanitizeBootstrapForRole(db, reqUser)
          });
        }

        const anyCustomerMatch = customerId
          ? (db.customers || []).find((c) => c.id === customerId)
          : null;
        if (anyCustomerMatch && !belongsToOrg(anyCustomerMatch, activeOrgId)) {
          return sendJson(res, 403, {
            ok: false,
            status: 'error',
            code: 'FORBIDDEN_CROSS_ORG',
            message: 'Forbidden: Customer belongs to another organization.'
          });
        }
        const orgCustomers = (db.customers || []).filter((c) => belongsToOrg(c, activeOrgId));
        const customer = anyCustomerMatch || orgCustomers[0];
        if (!customer) {
          return sendJson(res, 404, {
            ok: false,
            status: 'error',
            message: 'No customer found for your organization.'
          });
        }
        const tierMultiplier = getCustomerTierDiscountMultiplier(customer?.tier);
        const orgTaxRate = Number(orgRecord?.taxRate ?? 0.125);
        const orgProducts = (db.products || []).filter((p) => belongsToOrg(p, activeOrgId));

        for (const line of rawInputLines) {
          if (
            line?.sku &&
            !orgProducts.some((p) => p.sku === line.sku) &&
            (db.products || []).some((p) => p.sku === line.sku)
          ) {
            return sendJson(res, 403, {
              ok: false,
              status: 'error',
              code: 'FORBIDDEN_CROSS_ORG',
              message: `Forbidden: SKU ${line.sku} belongs to another organization.`
            });
          }
        }

        // Enrich lines with live product stock & tier-discounted pricing
        const enrichedLines = rawInputLines.map((line) => {
          const prod = orgProducts.find((p) => p.sku === line.sku);
          const casePackQty = prod ? prod.casePackQty : Number(line.casePackQty) || 1;
          const catalogBasePrice =
            line.uom === 'CASE'
              ? prod?.casePriceTtd ?? line.unitPriceBaseTtd
              : prod?.unitPriceTtd ?? line.unitPriceBaseTtd;

          const discountedCatalogPrice = Math.round(Number(catalogBasePrice || 0) * tierMultiplier * 100) / 100;
          const unitPriceBaseTtd =
            line.unitPriceBaseTtd !== undefined && Number(line.unitPriceBaseTtd) > 0
              ? Number(line.unitPriceBaseTtd)
              : discountedCatalogPrice;

          const onHandUnits = prod ? prod.onHandStockUnits ?? prod.vanStockUnits ?? 0 : 0;

          return {
            sku: line.sku,
            title: prod?.title || line.title || line.sku,
            color: line.color || prod?.colors?.[0] || 'Standard',
            uom: line.uom || 'UNIT',
            qty: Number(line.qty) || 1,
            casePackQty,
            unitPriceBaseTtd,
            onHandStockUnits: onHandUnits,
            vanStockUnits: onHandUnits,
            warehouseStockUnits: (prod?.warehouseStockUnits ?? 0) - (prod?.reservedWarehouseUnits ?? 0),
            holdForCustomer: Boolean(line.holdForCustomer),
            requestedWorkflow: line.requestedWorkflow || undefined
          };
        });

        const splitResult = splitHybridCart(enrichedLines);
        const createdDocuments = {
          onHandReceipt: null,
          vanReceipt: null,
          warehouseQuote: null,
          backorderPoQuote: null
        };

        // Process Workflow 1: Immediate On-Hand Sale -> Validate immediate tender, deduct Items on Hand & generate Receipt
        if (splitResult.WF1_ON_HAND_IMMEDIATE.length > 0) {
          const upperRawTender = String(rawPaymentMethod || '')
            .trim()
            .toUpperCase();
          let resolvedTender = normalizeImmediatePaymentTender(rawPaymentMethod);
          let coercedFromOfflineNetTerms = false;

          if (upperRawTender === 'CONSIGNMENT') {
            return sendJson(res, 400, {
              ok: false,
              status: 'error',
              code: 'CONSIGNMENT_UNSUPPORTED',
              message:
                'Consignment is not supported. Choose Cash on Delivery, Company Cheque, Bank / Wire Transfer, or Linx / Credit / Debit Card.'
            });
          }

          if (upperRawTender === 'NET_TERMS') {
            if (Boolean(offlineReplay)) {
              resolvedTender = 'CASH_ON_DELIVERY';
              coercedFromOfflineNetTerms = true;
            } else {
              return sendJson(res, 400, {
                ok: false,
                status: 'error',
                code: 'NET_TERMS_WAREHOUSE_ONLY',
                message:
                  'Account Credit Terms are restricted to Admin-approved Warehouse Quotes. Select an immediate payment tender for Items on Hand.'
              });
            }
          }

          if (!resolvedTender) {
            return sendJson(res, 400, {
              ok: false,
              status: 'error',
              code: 'INVALID_PAYMENT_TENDER',
              message: `Unsupported immediate payment tender: ${rawPaymentMethod}`
            });
          }

          let wf1TotalTtd = 0;
          const receiptId = `INV-OH-${Math.floor(2042 + db.onHandReceipts.length)}`;

          for (const item of splitResult.WF1_ON_HAND_IMMEDIATE) {
            const prod = orgProducts.find((p) => p.sku === item.sku);
            if (prod) {
              const nextOnHand = Math.max(
                0,
                (prod.onHandStockUnits ?? prod.vanStockUnits ?? 0) - item.unitEquivalentQty
              );
              prod.onHandStockUnits = nextOnHand;
              prod.vanStockUnits = nextOnHand;

              db.inventoryLedger.unshift({
                id: `LEDGER-${Math.floor(1003 + db.inventoryLedger.length)}`,
                orgId: activeOrgId,
                idempotencyKey,
                sku: prod.sku,
                productTitle: prod.title,
                eventType: 'SALE_ON_HAND',
                deltaOnHandUnits: -item.unitEquivalentQty,
                deltaWarehouseUnits: 0,
                deltaReservedUnits: 0,
                actorName: reqUser?.name || 'Marcus R. (Sales Rep)',
                referenceId: receiptId,
                createdAt: new Date().toISOString(),
                notes: `Immediate On-Hand Sale to ${customer.name} (${item.qty} ${item.uom})`
              });
            }
            wf1TotalTtd += item.lineTotalBaseTtd;
          }

          const wf1Vat = computeVatBreakdown(wf1TotalTtd, orgTaxRate);
          const cleanPayRef = String(paymentReference || '').trim();

          const newReceipt = {
            id: receiptId,
            orgId: activeOrgId,
            idempotencyKey,
            customerId: customer.id,
            customerName: customer.name,
            repName: reqUser?.name || 'Marcus R. (Items on Hand)',
            workflow: 'WF1_ON_HAND_IMMEDIATE',
            status: 'COMPLETED_ON_HAND_SALE',
            createdAt: new Date().toISOString(),
            currency,
            totalBaseTtd: wf1Vat.subtotalTtd,
            taxRate: wf1Vat.taxRate,
            vatAmountTtd: wf1Vat.vatAmountTtd,
            totalWithVatTtd: wf1Vat.totalWithVatTtd,
            totalDisplay: convertBaseTtdToCurrency(wf1Vat.totalWithVatTtd, currency),
            paymentMethod: resolvedTender,
            ...(cleanPayRef ? { paymentReference: cleanPayRef } : {}),
            ...(coercedFromOfflineNetTerms ? { coercedFromOfflineNetTerms: true } : {}),
            customerSignatureDataUrl,
            deliveryNotes: deliveryNotes || notes || 'Immediate handover from Sales Rep Items on Hand.',
            lines: splitResult.WF1_ON_HAND_IMMEDIATE.map((l) => ({
              sku: l.sku,
              title: l.title,
              color: l.color,
              uom: l.uom,
              qty: l.qty,
              unitEquivQty: l.unitEquivalentQty,
              unitPriceBaseTtd: l.unitPriceBaseTtd,
              lineTotalBaseTtd: l.lineTotalBaseTtd
            }))
          };

          db.onHandReceipts.unshift(newReceipt);
          createdDocuments.onHandReceipt = newReceipt;
          createdDocuments.vanReceipt = newReceipt;

          db.quickbooksSyncLog.unshift({
            id: `QB-SYNC-${Math.floor(903 + db.quickbooksSyncLog.length)}`,
            orgId: activeOrgId,
            entityType: 'INVOICE',
            sourceRef: receiptId,
            customerName: customer.name,
            targetSystem: 'QBO_OAUTH2',
            qbDocNumber: `QBO-${receiptId}`,
            amountBaseTtd: wf1Vat.totalWithVatTtd,
            status: 'SYNCED',
            syncedAt: new Date().toISOString(),
            latencyMs: 340
          });
        }

        // Process Workflow 2: Warehouse Quote for Admin Approval (24h Soft Stock Reservation)
        if (splitResult.WF2_WAREHOUSE_QUOTE.length > 0) {
          let wf2TotalTtd = 0;
          const quoteId = `QT-${Math.floor(8841 + db.quotes.length)}`;

          for (const item of splitResult.WF2_WAREHOUSE_QUOTE) {
            const prod = orgProducts.find((p) => p.sku === item.sku);
            if (prod) {
              prod.reservedWarehouseUnits = (prod.reservedWarehouseUnits || 0) + item.unitEquivalentQty;

              db.inventoryLedger.unshift({
                id: `LEDGER-${Math.floor(1003 + db.inventoryLedger.length)}`,
                orgId: activeOrgId,
                idempotencyKey: `${idempotencyKey}-wf2-${prod.sku}`,
                sku: prod.sku,
                productTitle: prod.title,
                eventType: 'QUOTE_RESERVE',
                deltaOnHandUnits: 0,
                deltaWarehouseUnits: 0,
                deltaReservedUnits: item.unitEquivalentQty,
                actorName: reqUser?.name || 'Marcus R. (Sales Rep)',
                referenceId: quoteId,
                createdAt: new Date().toISOString(),
                notes: `24h Soft Reservation for ${customer.name} (${item.qty} ${item.uom})`
              });
            }
            wf2TotalTtd += item.lineTotalBaseTtd;
          }

          const wf2Vat = computeVatBreakdown(wf2TotalTtd, orgTaxRate);

          const newQuote = {
            id: quoteId,
            orgId: activeOrgId,
            idempotencyKey: `${idempotencyKey}-wf2`,
            customerId: customer.id,
            customerName: customer.name,
            repName: reqUser?.name || 'Marcus R. (Items on Hand)',
            workflow: 'WF2_WAREHOUSE_QUOTE',
            status: 'PENDING_ADMIN',
            createdAt: new Date().toISOString(),
            reservationExpiresAt: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
            currency,
            totalBaseTtd: wf2Vat.subtotalTtd,
            taxRate: wf2Vat.taxRate,
            vatAmountTtd: wf2Vat.vatAmountTtd,
            totalWithVatTtd: wf2Vat.totalWithVatTtd,
            notes: deliveryNotes || notes || 'Soft-reserved from Pt. Lisas Central Warehouse pending Admin release.',
            lines: splitResult.WF2_WAREHOUSE_QUOTE.map((l) => ({
              sku: l.sku,
              title: l.title,
              color: l.color,
              uom: l.uom,
              qty: l.qty,
              unitEquivQty: l.unitEquivalentQty,
              unitPriceBaseTtd: l.unitPriceBaseTtd,
              lineTotalBaseTtd: l.lineTotalBaseTtd
            }))
          };
          db.quotes.unshift(newQuote);
          createdDocuments.warehouseQuote = newQuote;
        }

        // Process Workflow 3: Backorder / Admin Purchase Order Request
        if (splitResult.WF3_BACKORDER_PO.length > 0) {
          let wf3TotalTtd = 0;
          for (const item of splitResult.WF3_BACKORDER_PO) {
            wf3TotalTtd += item.lineTotalBaseTtd;
          }
          const wf3Vat = computeVatBreakdown(wf3TotalTtd, orgTaxRate);

          const poQuoteId = `QT-PO-${Math.floor(8850 + db.quotes.length)}`;
          const newPoQuote = {
            id: poQuoteId,
            orgId: activeOrgId,
            idempotencyKey: `${idempotencyKey}-wf3`,
            customerId: customer.id,
            customerName: customer.name,
            repName: reqUser?.name || 'Marcus R. (Items on Hand)',
            workflow: 'WF3_BACKORDER_PO',
            status: 'PENDING_ADMIN',
            createdAt: new Date().toISOString(),
            reservationExpiresAt: new Date(Date.now() + 48 * 3600 * 1000).toISOString(),
            currency,
            totalBaseTtd: wf3Vat.subtotalTtd,
            taxRate: wf3Vat.taxRate,
            vatAmountTtd: wf3Vat.vatAmountTtd,
            totalWithVatTtd: wf3Vat.totalWithVatTtd,
            notes: deliveryNotes || notes || 'Exceeds on-hand and warehouse stock - staged for Admin Purchase Order conversion.',
            lines: splitResult.WF3_BACKORDER_PO.map((l) => ({
              sku: l.sku,
              title: l.title,
              color: l.color,
              uom: l.uom,
              qty: l.qty,
              unitEquivQty: l.unitEquivalentQty,
              unitPriceBaseTtd: l.unitPriceBaseTtd,
              lineTotalBaseTtd: l.lineTotalBaseTtd
            }))
          };
          db.quotes.unshift(newPoQuote);
          createdDocuments.backorderPoQuote = newPoQuote;
        }

        // Dispatch Push Notification to all Organization Admin users under the same organization
        const activeRepName = reqUser?.name || 'Mikeron Gordon (Field Sales Rep)';
        const activeRepEmail = reqUser?.email || 'mikerongordon@gmail.com';

        const orgAdminUsers = (db.users || []).filter(
          (u) => u.orgId === activeOrgId && u.role === 'ADMIN' && u.status === 'ACTIVE'
        );
        const targetAdminEmails = orgAdminUsers.map((u) => u.email);

        const createdIds = [
          createdDocuments.onHandReceipt?.id,
          createdDocuments.warehouseQuote?.id,
          createdDocuments.backorderPoQuote?.id
        ].filter(Boolean);

        const grandTotalTtd =
          (createdDocuments.onHandReceipt?.totalBaseTtd || 0) +
          (createdDocuments.warehouseQuote?.totalBaseTtd || 0) +
          (createdDocuments.backorderPoQuote?.totalBaseTtd || 0);

        const pushNotif = {
          id: `NOTIF-${Math.floor(9002 + (db.notifications || []).length)}`,
          orgId: activeOrgId,
          organizationName: orgRecord?.name || db.organization.name || 'CaribTrade Wholesale Ltd.',
          targetRole: 'ADMIN',
          targetAdminEmails,
          type:
            createdDocuments.warehouseQuote || createdDocuments.backorderPoQuote
              ? 'QUOTE_APPROVAL_REQUIRED'
              : 'ORDER_CHECKOUT_SUBMITTED',
          title: `Order Checkout — ${customer.name} (${createdIds.join(' + ')})`,
          body: `${activeRepName} (${activeRepEmail}) completed checkout for ${customer.name} totaling TT$ ${grandTotalTtd.toLocaleString(
            'en-US',
            { minimumFractionDigits: 2, maximumFractionDigits: 2 }
          )}.${
            createdDocuments.warehouseQuote || createdDocuments.backorderPoQuote
              ? ' Warehouse Quote requires Admin approval.'
              : ' Immediate On-Hand sale synced.'
          }`,
          createdAt: new Date().toISOString(),
          readBy: [],
          orderSummary: {
            receiptId: createdDocuments.onHandReceipt?.id || null,
            quoteId: createdDocuments.warehouseQuote?.id || null,
            backorderPoId: createdDocuments.backorderPoQuote?.id || null,
            customerId: customer.id,
            customerName: customer.name,
            repEmail: activeRepEmail,
            repName: activeRepName,
            totalBaseTtd: Math.round(grandTotalTtd * 100) / 100,
            currency,
            requiresAdminApproval: Boolean(
              createdDocuments.warehouseQuote || createdDocuments.backorderPoQuote
            )
          }
        };

        if (!Array.isArray(db.notifications)) db.notifications = [];
        db.notifications.unshift(pushNotif);

        if (orgRecord) {
          orgRecord.lastCatalogWatermark = new Date().toISOString();
        }
        saveDb(db);

        return sendJson(res, 200, {
          status: 'ok',
          splitResult,
          createdDocuments,
          notification: pushNotif,
          pushNotification: {
            dispatched: true,
            notificationId: pushNotif.id,
            orgId: activeOrgId,
            recipientCount: targetAdminEmails.length,
            recipients: targetAdminEmails,
            title: pushNotif.title,
            body: pushNotif.body
          },
          data: sanitizeBootstrapForRole(db, reqUser)
        });
      }

      // 3. POST /api/v1/quotes/approve (Workflow 2 -> Workflow 3 Admin Approval, Line Edits, Settlement Terms & QuickBooks Push)
      if (req.method === 'POST' && pathname === '/api/v1/quotes/approve') {
        if (!requireAuthRole(req, reqUser, res, ['ADMIN'])) {
          return;
        }
        const {
          quoteId,
          targetAdapter = 'QBO_OAUTH2',
          updatedLines,
          settlementTerms: rawSettlementTerms = 'NET_TERMS',
          creditHoldOverride = false
        } = await readJsonBody(req);

        const activeOrgId = resolveViewerOrgId(reqUser, db);
        const orgRecord = resolveOrganizationForOrgId(db, activeOrgId);
        const quote = db.quotes.find((q) => q.id === quoteId);
        if (!quote) {
          return sendJson(res, 404, { status: 'error', message: `Quote ${quoteId} not found.` });
        }
        if (!belongsToOrg(quote, activeOrgId)) {
          return sendJson(res, 403, {
            ok: false,
            status: 'error',
            code: 'FORBIDDEN_CROSS_ORG',
            message: 'Forbidden: Quote belongs to another organization.'
          });
        }

        const settlementUpper = String(rawSettlementTerms || 'NET_TERMS')
          .trim()
          .toUpperCase();
        const settlementTerms =
          settlementUpper === 'NET_TERMS'
            ? 'NET_TERMS'
            : normalizeImmediatePaymentTender(settlementUpper) || 'NET_TERMS';

        const customer = db.customers.find((c) => c.id === quote.customerId && belongsToOrg(c, activeOrgId));
        if (settlementTerms === 'NET_TERMS' && customer?.creditHold && !creditHoldOverride) {
          return sendJson(res, 400, {
            status: 'error',
            message: `Customer ${customer.name} is on Credit Hold. Select a prepaid settlement method or enable Admin Credit-Hold Override.`
          });
        }

        const orgTaxRate = Number(orgRecord?.taxRate ?? 0.125);
        const orgProducts = (db.products || []).filter((p) => belongsToOrg(p, activeOrgId));

        if (quote.status !== 'APPROVED_PO_SENT') {
          const originalReservedBySku = {};
          if (quote.workflow === 'WF2_WAREHOUSE_QUOTE') {
            for (const origLine of quote.lines) {
              const prod = orgProducts.find((p) => p.sku === origLine.sku);
              const origEquiv = Number(origLine.unitEquivQty) || Number(origLine.qty) || 1;
              originalReservedBySku[origLine.sku] = (originalReservedBySku[origLine.sku] || 0) + origEquiv;
              if (prod) {
                prod.reservedWarehouseUnits = Math.max(0, (prod.reservedWarehouseUnits || 0) - origEquiv);
              }
            }
          }

          if (Array.isArray(updatedLines) && updatedLines.length > 0) {
            let recomputedTotal = 0;
            quote.lines = updatedLines.map((l) => {
              const prod = orgProducts.find((p) => p.sku === l.sku);
              const qty = Math.max(1, Number(l.qty) || 1);
              const unitPriceBaseTtd = Math.max(0, Number(l.unitPriceBaseTtd) || 0);
              const unitEquivQty = computeUnitEquivalentQty(l.uom || 'UNIT', qty, prod?.casePackQty || 1);
              const lineTotalBaseTtd = Math.round(qty * unitPriceBaseTtd * 100) / 100;
              recomputedTotal += lineTotalBaseTtd;
              return {
                ...l,
                qty,
                unitEquivQty,
                unitPriceBaseTtd,
                lineTotalBaseTtd
              };
            });
            quote.totalBaseTtd = Math.round(recomputedTotal * 100) / 100;
          }

          const quoteVat = computeVatBreakdown(quote.totalBaseTtd, orgTaxRate);
          quote.taxRate = quoteVat.taxRate;
          quote.vatAmountTtd = quoteVat.vatAmountTtd;
          quote.totalWithVatTtd = quoteVat.totalWithVatTtd;
          quote.settlementTerms = settlementTerms;
          quote.status = 'APPROVED_PO_SENT';
          quote.approvedAt = new Date().toISOString();
          quote.creditHoldOverride = Boolean(creditHoldOverride);
          quote.poNumber = `PO-${Math.floor(4420 + db.quickbooksSyncLog.length)}`;

          for (const line of quote.lines) {
            const prod = orgProducts.find((p) => p.sku === line.sku);
            if (prod) {
              const equiv = Number(line.unitEquivQty) || Number(line.qty) || 1;
              prod.warehouseStockUnits = Math.max(0, (prod.warehouseStockUnits || 0) - equiv);

              db.inventoryLedger.unshift({
                id: `LEDGER-${Math.floor(1003 + db.inventoryLedger.length)}`,
                orgId: activeOrgId,
                idempotencyKey: generateUuidV7(),
                sku: prod.sku,
                productTitle: prod.title,
                eventType: 'PO_COMMIT',
                deltaOnHandUnits: 0,
                deltaWarehouseUnits: -equiv,
                deltaReservedUnits: -(originalReservedBySku[prod.sku] || 0),
                actorName: reqUser?.name || 'Admin Command Center',
                referenceId: `${quote.id} -> ${quote.poNumber}`,
                createdAt: new Date().toISOString(),
                notes: `Approved Quote ${quote.id} to ${quote.poNumber} (${line.qty} ${line.uom}, ${settlementTerms})`
              });
            }
          }

          if (customer && settlementTerms === 'NET_TERMS') {
            customer.balanceTtd = Math.round((customer.balanceTtd + quoteVat.totalWithVatTtd) * 100) / 100;
          }

          const qbSyncEntry = {
            id: `QB-SYNC-${Math.floor(903 + db.quickbooksSyncLog.length)}`,
            orgId: activeOrgId,
            entityType: 'PURCHASE_ORDER',
            sourceRef: `${quote.id} -> ${quote.poNumber}`,
            customerName: quote.customerName,
            targetSystem: targetAdapter,
            qbDocNumber: targetAdapter === 'QBO_OAUTH2' ? `QBO-${quote.poNumber}` : `QBD-${quote.poNumber}`,
            amountBaseTtd: quoteVat.totalWithVatTtd,
            status: 'SYNCED',
            syncedAt: new Date().toISOString(),
            latencyMs: Math.floor(310 + Math.random() * 140)
          };
          db.quickbooksSyncLog.unshift(qbSyncEntry);
        }

        if (orgRecord) {
          orgRecord.lastCatalogWatermark = new Date().toISOString();
        }
        saveDb(db);

        return sendJson(res, 200, {
          status: 'ok',
          approvedQuote: quote,
          data: sanitizeBootstrapForRole(db, reqUser)
        });
      }

      // 4. POST /api/v1/quotes/reject (Admin Rejects Quote & Releases Warehouse Reservation)
      if (req.method === 'POST' && pathname === '/api/v1/quotes/reject') {
        if (!requireAuthRole(req, reqUser, res, ['ADMIN'])) {
          return;
        }
        const activeOrgId = resolveViewerOrgId(reqUser, db);
        const orgRecord = resolveOrganizationForOrgId(db, activeOrgId);
        const { quoteId, rejectionReason = 'Returned by Admin for adjustment.' } = await readJsonBody(req);
        const quote = db.quotes.find((q) => q.id === quoteId);
        if (!quote) {
          return sendJson(res, 404, { status: 'error', message: `Quote ${quoteId} not found.` });
        }
        if (!belongsToOrg(quote, activeOrgId)) {
          return sendJson(res, 403, {
            ok: false,
            status: 'error',
            code: 'FORBIDDEN_CROSS_ORG',
            message: 'Forbidden: Quote belongs to another organization.'
          });
        }

        if (quote.status === 'PENDING_ADMIN') {
          quote.status = 'REJECTED';
          quote.rejectedAt = new Date().toISOString();
          quote.rejectionReason = rejectionReason;

          if (quote.workflow === 'WF2_WAREHOUSE_QUOTE') {
            for (const line of quote.lines) {
              const prod = db.products.find((p) => p.sku === line.sku && belongsToOrg(p, activeOrgId));
              const equiv = Number(line.unitEquivQty) || Number(line.qty) || 1;
              if (prod) {
                prod.reservedWarehouseUnits = Math.max(0, (prod.reservedWarehouseUnits || 0) - equiv);
                db.inventoryLedger.unshift({
                  id: `LEDGER-${Math.floor(1003 + db.inventoryLedger.length)}`,
                  orgId: activeOrgId,
                  idempotencyKey: generateUuidV7(),
                  sku: prod.sku,
                  productTitle: prod.title,
                  eventType: 'QUOTE_RELEASE',
                  deltaOnHandUnits: 0,
                  deltaWarehouseUnits: 0,
                  deltaReservedUnits: -equiv,
                  actorName: reqUser?.name || 'Admin Command Center',
                  referenceId: quote.id,
                  createdAt: new Date().toISOString(),
                  notes: `Released reservation on rejected quote ${quote.id}: ${rejectionReason}`
                });
              }
            }
          }
        }

        if (orgRecord) {
          orgRecord.lastCatalogWatermark = new Date().toISOString();
        }
        saveDb(db);

        return sendJson(res, 200, {
          status: 'ok',
          rejectedQuote: quote,
          data: sanitizeBootstrapForRole(db, reqUser)
        });
      }

      // 5. POST & DELETE /api/v1/customers/alias (Saves or Deletes Disambiguation Alias)
      if (pathname === '/api/v1/customers/alias') {
        if (!requireAuthRole(req, reqUser, res, ['SALES_REP', 'ADMIN'])) {
          return;
        }
        const activeOrgId = resolveViewerOrgId(reqUser, db);
        if (req.method === 'POST') {
          const { customerId, rawTerm, resolvedSku } = await readJsonBody(req);
          if (customerId) {
            const cust = (db.customers || []).find((c) => c.id === customerId);
            if (!cust || !belongsToOrg(cust, activeOrgId)) {
              return sendJson(res, 403, {
                ok: false,
                status: 'error',
                code: 'FORBIDDEN_CROSS_ORG',
                message: 'Forbidden: Customer does not belong to your organization.'
              });
            }
          }
          if (resolvedSku) {
            const skuProd = (db.products || []).find((p) => p.sku === resolvedSku && belongsToOrg(p, activeOrgId));
            if (!skuProd) {
              return sendJson(res, 403, {
                ok: false,
                status: 'error',
                code: 'FORBIDDEN_CROSS_ORG',
                message: 'Forbidden: Target SKU does not belong to your organization.'
              });
            }
          }
          if (customerId && rawTerm && resolvedSku) {
            const key = `${customerId}::${String(rawTerm).trim().toLowerCase()}`;
            db.skuAliases[key] = resolvedSku;
            saveDb(db);
          }
          return sendJson(res, 200, {
            status: 'ok',
            skuAliases: scopeSkuAliasesToOrg(db, activeOrgId),
            data: sanitizeBootstrapForRole(db, reqUser)
          });
        }
        if (req.method === 'DELETE') {
          const { aliasKey, customerId, rawTerm } = await readJsonBody(req);
          const key =
            aliasKey ||
            (customerId && rawTerm ? `${customerId}::${String(rawTerm).trim().toLowerCase()}` : '');
          const [keyCustId] = String(key || '').split('::');
          if (keyCustId) {
            const cust = (db.customers || []).find((c) => c.id === keyCustId);
            if (cust && !belongsToOrg(cust, activeOrgId)) {
              return sendJson(res, 403, {
                ok: false,
                status: 'error',
                code: 'FORBIDDEN_CROSS_ORG',
                message: 'Forbidden: Alias belongs to another organization.'
              });
            }
          }
          if (key && db.skuAliases[key]) {
            delete db.skuAliases[key];
            saveDb(db);
          }
          return sendJson(res, 200, {
            status: 'ok',
            skuAliases: scopeSkuAliasesToOrg(db, activeOrgId),
            data: sanitizeBootstrapForRole(db, reqUser)
          });
        }
      }

      // 6. POST /api/v1/customers/manage (Create Customer, Toggle Credit Hold, Update Limit, Record Payment)
      if (req.method === 'POST' && pathname === '/api/v1/customers/manage') {
        const activeOrgId = resolveViewerOrgId(reqUser, db);
        const {
          action,
          customerId,
          name,
          tier = 'TIER_A_WHOLESALE',
          preferredCurrency = 'TTD',
          creditLimitTtd = 75000,
          paymentTerms = 'Net 30 Days',
          contactPerson = '',
          phone = '',
          address = '',
          paymentAmountTtd = 0
        } = await readJsonBody(req);

        const allowedCustomerRoles =
          action === 'CREATE_CUSTOMER' ? ['SALES_REP', 'ADMIN'] : ['ADMIN'];
        if (!requireAuthRole(req, reqUser, res, allowedCustomerRoles)) {
          return;
        }

        if (action === 'CREATE_CUSTOMER') {
          if (!name || !String(name).trim()) {
            return sendJson(res, 400, { status: 'error', message: 'Customer name is required.' });
          }
          const firstOrgProduct = (db.products || []).find((p) => belongsToOrg(p, activeOrgId));
          const newCust = {
            id: `cust_${Date.now()}`,
            orgId: activeOrgId,
            name: String(name).trim(),
            tier,
            preferredCurrency,
            creditLimitTtd: Math.max(0, Number(creditLimitTtd) || 75000),
            balanceTtd: 0,
            creditHold: false,
            paymentTerms: paymentTerms || 'Net 30 Days',
            contactPerson: contactPerson || 'Purchasing Manager',
            phone: phone || '+1 (868) 600-0000',
            address: address || 'Trinidad & Tobago',
            reorderPrediction: {
              daysOverdue: 1,
              summary: 'Newly onboarded B2B account — ready for initial catalog order.',
              suggestedItems: firstOrgProduct
                ? [{ sku: firstOrgProduct.sku, uom: 'CASE', qty: 1 }]
                : []
            }
          };
          db.customers.unshift(newCust);
          saveDb(db);
          return sendJson(res, 200, { status: 'ok', customer: newCust, data: sanitizeBootstrapForRole(db, reqUser) });
        }

        const customer = db.customers.find((c) => c.id === customerId);
        if (!customer) {
          return sendJson(res, 404, { status: 'error', message: `Customer ${customerId} not found.` });
        }
        if (!belongsToOrg(customer, activeOrgId)) {
          return sendJson(res, 403, {
            ok: false,
            status: 'error',
            code: 'FORBIDDEN_CROSS_ORG',
            message: 'Forbidden: Customer belongs to another organization.'
          });
        }

        if (action === 'TOGGLE_CREDIT_HOLD') {
          customer.creditHold = !customer.creditHold;
          customer.paymentTerms = customer.creditHold ? 'COD / Credit Hold Review' : 'Net 30 Days';
        } else if (action === 'UPDATE_CREDIT_LIMIT') {
          if (creditLimitTtd !== undefined) {
            customer.creditLimitTtd = Math.max(0, Number(creditLimitTtd) || 0);
          }
          if (tier) {
            customer.tier = tier;
          }
        } else if (action === 'RECORD_PAYMENT') {
          const paid = Math.max(0, Number(paymentAmountTtd) || 0);
          customer.balanceTtd = Math.max(0, Math.round((customer.balanceTtd - paid) * 100) / 100);
          if (customer.balanceTtd < customer.creditLimitTtd * 0.9) {
            customer.creditHold = false;
            if (customer.paymentTerms.includes('Credit Hold')) {
              customer.paymentTerms = 'Net 30 Days';
            }
          }
          db.quickbooksSyncLog.unshift({
            id: `QB-SYNC-${Math.floor(903 + db.quickbooksSyncLog.length)}`,
            orgId: activeOrgId,
            entityType: 'PAYMENT_RECEIPT',
            sourceRef: `PMT-${Math.floor(7000 + db.quickbooksSyncLog.length)}`,
            customerName: customer.name,
            targetSystem: 'QBO_OAUTH2',
            qbDocNumber: `QBO-PMT-${Math.floor(3000 + db.quickbooksSyncLog.length)}`,
            amountBaseTtd: paid,
            status: 'SYNCED',
            syncedAt: new Date().toISOString(),
            latencyMs: 280
          });
        }

        saveDb(db);
        return sendJson(res, 200, { status: 'ok', customer, data: sanitizeBootstrapForRole(db, reqUser) });
      }

      // 8. POST /api/v1/ai/extract-spec (Legacy Spec Staging / Import)
      if (req.method === 'POST' && pathname === '/api/v1/ai/extract-spec') {
        if (!requireAuthRole(req, reqUser, res, ['ADMIN'])) {
          return;
        }
        const activeOrgId = resolveViewerOrgId(reqUser, db);
        const orgRecord = resolveOrganizationForOrgId(db, activeOrgId);
        const body = await readJsonBody(req);
        const { action, rawSpecText = '', specItem = {}, sku, overrides = {} } = body;

        if (action === 'STAGE_NEW' || (rawSpecText && !sku)) {
          const skuMatch = rawSpecText.match(/\b([A-Z]{2,5}-[A-Z0-9]{2,6}(?:-[A-Z0-9]{1,5})?)\b/i);
          const extractedSku = (
            specItem.sku ||
            (skuMatch ? skuMatch[1] : `SPC-${Math.floor(100 + db.stagedSpecItems.length * 11)}`)
          ).toUpperCase();

          const priceMatch = rawSpecText.match(/(?:TT\$|\$|price[:\s]*)\s*(\d+(?:\.\d+)?)/i);
          const unitPriceTtd = Number(specItem.unitPriceTtd) || (priceMatch ? Number(priceMatch[1]) : 340);
          const casePackQty = Number(specItem.casePackQty) || 6;
          const casePriceTtd =
            Number(specItem.casePriceTtd) || Math.round(unitPriceTtd * casePackQty * 0.92);

          const newStaged = {
            orgId: activeOrgId,
            sku: extractedSku,
            title:
              specItem.title ||
              rawSpecText.split(/\n|\./)[0]?.trim()?.slice(0, 68) ||
              `Industrial Spec Component (${extractedSku})`,
            category: specItem.category || 'Plumbing & Conduit',
            unitPriceTtd,
            casePriceTtd,
            casePackQty,
            moqUnits: Number(specItem.moqUnits) || 2,
            dimensions: specItem.dimensions || '24.0cm × 16.0cm × 14.0cm',
            weightKg: specItem.weightKg || '3.2 kg',
            specs:
              specItem.specs ||
              rawSpecText.trim().slice(0, 140) ||
              'ISO 9001 Heavy-Duty Commercial Spec • Tested for Caribbean Humidity',
            confidence: 0.968,
            imported: false,
            onHandStockUnits: Number(specItem.onHandStockUnits ?? 12),
            warehouseStockUnits: Number(specItem.warehouseStockUnits ?? 120)
          };

          const existingIdx = db.stagedSpecItems.findIndex(
            (s) => s.sku === newStaged.sku && belongsToOrg(s, activeOrgId)
          );
          if (existingIdx >= 0) {
            db.stagedSpecItems[existingIdx] = newStaged;
          } else {
            db.stagedSpecItems.unshift(newStaged);
          }

          saveDb(db);
          return sendJson(res, 200, { status: 'ok', stagedItem: newStaged, data: sanitizeBootstrapForRole(db, reqUser) });
        }

        const staged = db.stagedSpecItems.find((s) => s.sku === sku && belongsToOrg(s, activeOrgId));
        if (!staged) {
          const crossOrgStaged = db.stagedSpecItems.find((s) => s.sku === sku);
          if (crossOrgStaged) {
            return sendJson(res, 403, {
              ok: false,
              status: 'error',
              code: 'FORBIDDEN_CROSS_ORG',
              message: `Forbidden: Staged SKU ${sku} belongs to another organization.`
            });
          }
          return sendJson(res, 404, { status: 'error', message: `Staged SKU ${sku} not found.` });
        }

        // Apply any inline Admin overrides before importing
        if (overrides && typeof overrides === 'object') {
          if (overrides.title) staged.title = String(overrides.title);
          if (overrides.category) staged.category = String(overrides.category);
          if (overrides.unitPriceTtd !== undefined) staged.unitPriceTtd = Number(overrides.unitPriceTtd);
          if (overrides.casePriceTtd !== undefined) staged.casePriceTtd = Number(overrides.casePriceTtd);
          if (overrides.casePackQty !== undefined) staged.casePackQty = Number(overrides.casePackQty);
          if (overrides.onHandStockUnits !== undefined) staged.onHandStockUnits = Number(overrides.onHandStockUnits);
          if (overrides.warehouseStockUnits !== undefined) staged.warehouseStockUnits = Number(overrides.warehouseStockUnits);
        }

        staged.imported = true;
        const onHandInit = Number(staged.onHandStockUnits ?? 12);
        const whseInit = Number(staged.warehouseStockUnits ?? 120);

        const existing = db.products.find((p) => p.sku === staged.sku && belongsToOrg(p, activeOrgId));
        if (!existing) {
          db.products.push({
            orgId: activeOrgId,
            sku: staged.sku,
            title: staged.title,
            category: staged.category,
            image: '/assets/products/prod_pvc_elbow.png',
            unitPriceTtd: staged.unitPriceTtd,
            casePriceTtd: staged.casePriceTtd,
            costPriceTtd: Math.round(staged.unitPriceTtd * 0.68 * 100) / 100,
            casePackQty: staged.casePackQty,
            moqUnits: staged.moqUnits,
            colors: ['Industrial Brass', 'Standard'],
            dimensions: staged.dimensions,
            weightKg: staged.weightKg,
            specs: staged.specs,
            onHandStockUnits: onHandInit,
            vanStockUnits: onHandInit,
            warehouseStockUnits: whseInit,
            reservedWarehouseUnits: 0,
            reorderPointUnits: 12,
            keywords: [staged.sku.toLowerCase(), ...staged.title.toLowerCase().split(/\s+/)]
          });
        } else {
          existing.title = staged.title;
          existing.unitPriceTtd = staged.unitPriceTtd;
          existing.casePriceTtd = staged.casePriceTtd;
          existing.casePackQty = staged.casePackQty;
        }

        db.inventoryLedger.unshift({
          id: `LEDGER-${Math.floor(1003 + db.inventoryLedger.length)}`,
          orgId: activeOrgId,
          idempotencyKey: generateUuidV7(),
          sku: staged.sku,
          productTitle: staged.title,
          eventType: 'SUPPLIER_INTAKE_WAREHOUSE',
          deltaOnHandUnits: onHandInit,
          deltaWarehouseUnits: whseInit,
          deltaReservedUnits: 0,
          actorName: 'Admin Spec Extractor',
          referenceId: `SPEC-IMPORT -> ${staged.sku}`,
          createdAt: new Date().toISOString(),
          notes: `Onboarded ${staged.sku} from CAD Spec Sheet (${onHandInit} On Hand, ${whseInit} Warehouse)`
        });

        db.quickbooksSyncLog.unshift({
          id: `QB-SYNC-${Math.floor(903 + db.quickbooksSyncLog.length)}`,
          orgId: activeOrgId,
          entityType: 'ITEM_CATALOG_TOUCHPOINT',
          sourceRef: `SPEC-IMPORT -> ${staged.sku}`,
          customerName: orgRecord?.name || 'Central Warehouse',
          targetSystem: 'QBO_OAUTH2',
          qbDocNumber: `QBO-ITEM-${staged.sku}`,
          amountBaseTtd: staged.casePriceTtd,
          status: 'SYNCED',
          syncedAt: new Date().toISOString(),
          latencyMs: 345
        });

        if (orgRecord) {
          orgRecord.lastCatalogWatermark = new Date().toISOString();
        }
        saveDb(db);

        return sendJson(res, 200, {
          status: 'ok',
          importedSku: staged.sku,
          data: sanitizeBootstrapForRole(db, reqUser)
        });
      }

      // 9. POST /api/v1/inventory/transfer (Stock Transfers, In-Transit Handshake, Restock Requests & Cycle Counts)
      if (req.method === 'POST' && pathname === '/api/v1/inventory/transfer') {
        const {
          sku,
          operation = 'WAREHOUSE_TO_ON_HAND',
          unitQty = 12,
          transferId,
          actualOnHandUnits,
          dispatchMode = 'IMMEDIATE',
          notes = '',
          pushToQuickBooks = true
        } = await readJsonBody(req);

        // Enforce RBAC: Warehouse dispatch / Supplier Intake / Fulfill Request require ADMIN role
        const adminOnlyOps = [
          'WAREHOUSE_TO_ON_HAND',
          'WAREHOUSE_TO_VAN',
          'SUPPLIER_INTAKE_WAREHOUSE',
          'FULFILL_REQUEST'
        ];
        const allowedTransferRoles = adminOnlyOps.includes(operation)
          ? ['ADMIN']
          : ['SALES_REP', 'ADMIN'];
        if (!requireAuthRole(req, reqUser, res, allowedTransferRoles)) {
          return;
        }

        const activeOrgId = resolveViewerOrgId(reqUser, db);
        const orgRecord = resolveOrganizationForOrgId(db, activeOrgId);
        const transferRecord = transferId
          ? db.stockTransfers.find((t) => t.id === transferId)
          : null;
        if (transferRecord && !belongsToOrg(transferRecord, activeOrgId)) {
          return sendJson(res, 403, {
            ok: false,
            status: 'error',
            code: 'FORBIDDEN_CROSS_ORG',
            message: `Forbidden: Transfer ${transferId} belongs to another organization.`
          });
        }
        const resolvedSku = sku || transferRecord?.sku;
        const prod = db.products.find((p) => p.sku === resolvedSku && belongsToOrg(p, activeOrgId));

        if (!prod) {
          const crossOrgProd = db.products.find((p) => p.sku === resolvedSku);
          if (crossOrgProd) {
            return sendJson(res, 403, {
              ok: false,
              status: 'error',
              code: 'FORBIDDEN_CROSS_ORG',
              message: `Forbidden: SKU ${resolvedSku} belongs to another organization.`
            });
          }
          return sendJson(res, 404, {
            status: 'error',
            message: `Product ${resolvedSku || 'unknown'} not found.`
          });
        }

        const delta = Math.max(1, Number(unitQty) || 1);
        let ledgerEvent = 'WAREHOUSE_TO_ON_HAND';
        let deltaOnHand = 0;
        let deltaWhse = 0;
        let ledgerRef = `ADJ-${Date.now().toString(36).toUpperCase()}`;

        if (operation === 'WAREHOUSE_TO_ON_HAND' || operation === 'WAREHOUSE_TO_VAN') {
          const transferable = Math.min(prod.warehouseStockUnits, delta);
          prod.warehouseStockUnits -= transferable;
          deltaWhse = -transferable;

          if (dispatchMode === 'IN_TRANSIT') {
            const newTrf = {
              id: `TRF-${Math.floor(1003 + db.stockTransfers.length)}`,
              orgId: activeOrgId,
              sku: prod.sku,
              productTitle: prod.title,
              requestedByRep: reqUser?.name || 'Marcus R.',
              unitQty: transferable,
              direction: 'WAREHOUSE_TO_ON_HAND',
              status: 'IN_TRANSIT_TO_REP',
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
              notes: notes || 'Dispatched from Central Warehouse — awaiting Rep receipt confirmation.'
            };
            db.stockTransfers.unshift(newTrf);
            ledgerRef = newTrf.id;
          } else {
            const nextOh = (prod.onHandStockUnits ?? prod.vanStockUnits ?? 0) + transferable;
            prod.onHandStockUnits = nextOh;
            prod.vanStockUnits = nextOh;
            deltaOnHand = transferable;
          }
        } else if (operation === 'RECEIVE_IN_TRANSIT') {
          if (!transferRecord || transferRecord.status !== 'IN_TRANSIT_TO_REP') {
            return sendJson(res, 400, {
              status: 'error',
              message: `Transfer ${transferId} is not in IN_TRANSIT_TO_REP status.`
            });
          }
          const receivedQty = Number(transferRecord.unitQty) || delta;
          const nextOh = (prod.onHandStockUnits ?? prod.vanStockUnits ?? 0) + receivedQty;
          prod.onHandStockUnits = nextOh;
          prod.vanStockUnits = nextOh;
          transferRecord.status = 'COMPLETED';
          transferRecord.updatedAt = new Date().toISOString();
          deltaOnHand = receivedQty;
          ledgerRef = transferRecord.id;
        } else if (operation === 'REQUEST_RESTOCK' || operation === 'REQUEST_ON_HAND_RESTOCK') {
          const reqTrf = {
            id: `TRF-${Math.floor(1003 + db.stockTransfers.length)}`,
            orgId: activeOrgId,
            sku: prod.sku,
            productTitle: prod.title,
            requestedByRep: reqUser?.name || 'Mikeron Gordon (Field Sales Rep)',
            unitQty: delta,
            direction: 'WAREHOUSE_TO_ON_HAND',
            status: 'REQUESTED_BY_REP',
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            notes: notes || `Sales Rep requested ${delta} units restock into Items on Hand.`
          };
          db.stockTransfers.unshift(reqTrf);
          saveDb(db);
          return sendJson(res, 200, {
            status: 'ok',
            transfer: reqTrf,
            product: prod,
            data: sanitizeBootstrapForRole(db, reqUser)
          });
        } else if (operation === 'FULFILL_REQUEST') {
          if (!transferRecord || transferRecord.status !== 'REQUESTED_BY_REP') {
            return sendJson(res, 400, {
              status: 'error',
              message: `Transfer request ${transferId} is not in REQUESTED_BY_REP status.`
            });
          }
          const transferable = Math.min(prod.warehouseStockUnits, Number(transferRecord.unitQty) || delta);
          prod.warehouseStockUnits -= transferable;
          transferRecord.unitQty = transferable;
          transferRecord.updatedAt = new Date().toISOString();
          deltaWhse = -transferable;
          ledgerRef = transferRecord.id;

          if (dispatchMode === 'IMMEDIATE') {
            const nextOh = (prod.onHandStockUnits ?? prod.vanStockUnits ?? 0) + transferable;
            prod.onHandStockUnits = nextOh;
            prod.vanStockUnits = nextOh;
            deltaOnHand = transferable;
            transferRecord.status = 'COMPLETED';
          } else {
            transferRecord.status = 'IN_TRANSIT_TO_REP';
          }
        } else if (operation === 'ON_HAND_RETURN_WAREHOUSE') {
          const currOh = prod.onHandStockUnits ?? prod.vanStockUnits ?? 0;
          const returnable = Math.min(currOh, delta);
          prod.onHandStockUnits = currOh - returnable;
          prod.vanStockUnits = prod.onHandStockUnits;
          prod.warehouseStockUnits += returnable;
          deltaOnHand = -returnable;
          deltaWhse = returnable;
          ledgerEvent = 'ON_HAND_RETURN_WAREHOUSE';
        } else if (operation === 'SUPPLIER_INTAKE_WAREHOUSE') {
          prod.warehouseStockUnits += delta;
          deltaWhse = delta;
          ledgerEvent = 'SUPPLIER_INTAKE_WAREHOUSE';
        } else if (operation === 'ON_HAND_CYCLE_COUNT') {
          const currOh = prod.onHandStockUnits ?? prod.vanStockUnits ?? 0;
          const targetOh =
            actualOnHandUnits !== undefined
              ? Math.max(0, Number(actualOnHandUnits))
              : Math.max(0, currOh + Number(unitQty || 0));
          deltaOnHand = targetOh - currOh;
          prod.onHandStockUnits = targetOh;
          prod.vanStockUnits = targetOh;
          ledgerEvent = 'ON_HAND_CYCLE_COUNT';
        }

        db.inventoryLedger.unshift({
          id: `LEDGER-${Math.floor(1003 + db.inventoryLedger.length)}`,
          orgId: activeOrgId,
          idempotencyKey: generateUuidV7(),
          sku: prod.sku,
          productTitle: prod.title,
          eventType: ledgerEvent,
          deltaOnHandUnits: deltaOnHand,
          deltaWarehouseUnits: deltaWhse,
          deltaReservedUnits: 0,
          actorName: operation === 'RECEIVE_IN_TRANSIT' || operation === 'ON_HAND_CYCLE_COUNT'
            ? (reqUser?.name || 'Marcus R. (Sales Rep)')
            : (reqUser?.name || 'Admin Inventory Control'),
          referenceId: ledgerRef,
          createdAt: new Date().toISOString(),
          notes:
            notes ||
            `${operation}: On-Hand Δ ${deltaOnHand >= 0 ? '+' : ''}${deltaOnHand}u | Warehouse Δ ${
              deltaWhse >= 0 ? '+' : ''
            }${deltaWhse}u`
        });

        if (pushToQuickBooks && (deltaOnHand !== 0 || deltaWhse !== 0)) {
          const qbUnits = Math.abs(deltaOnHand || deltaWhse || delta);
          db.quickbooksSyncLog.unshift({
            id: `QB-SYNC-${Math.floor(903 + db.quickbooksSyncLog.length)}`,
            orgId: activeOrgId,
            entityType:
              operation === 'SUPPLIER_INTAKE_WAREHOUSE'
                ? 'INVENTORY_ADJUSTMENT'
                : 'ON_HAND_TRANSFER',
            sourceRef: `${prod.sku} (${operation} : ${qbUnits}u)`,
            customerName: 'Internal Inventory Ledger',
            targetSystem: 'QBO_OAUTH2',
            qbDocNumber: `QBO-ADJ-${Math.floor(5000 + db.quickbooksSyncLog.length)}`,
            amountBaseTtd: Math.round(qbUnits * prod.unitPriceTtd * 100) / 100,
            status: 'SYNCED',
            syncedAt: new Date().toISOString(),
            latencyMs: 295
          });
        }

        if (orgRecord) {
          orgRecord.lastCatalogWatermark = new Date().toISOString();
        }
        saveDb(db);

        return sendJson(res, 200, {
          status: 'ok',
          deltaUnits: deltaOnHand,
          product: prod,
          data: sanitizeBootstrapForRole(db, reqUser)
        });
      }

      // 10. POST /api/v1/products/upsert (Non-destructive Create or Edit Catalog SKU + Image URL)
      if (req.method === 'POST' && pathname === '/api/v1/products/upsert') {
        if (!requireAuthRole(req, reqUser, res, ['ADMIN'])) {
          return;
        }
        const activeOrgId = resolveViewerOrgId(reqUser, db);
        const orgRecord = resolveOrganizationForOrgId(db, activeOrgId);
        const body = await readJsonBody(req);
        const cleanSku = String(body.sku || '').trim().toUpperCase();
        const existingInOrg = db.products.find(
          (p) => p.sku.toUpperCase() === cleanSku && belongsToOrg(p, activeOrgId)
        );
        if (!existingInOrg) {
          const crossOrgProd = db.products.find((p) => p.sku.toUpperCase() === cleanSku);
          if (crossOrgProd) {
            return sendJson(res, 403, {
              ok: false,
              status: 'error',
              code: 'FORBIDDEN_CROSS_ORG',
              message: `Forbidden: SKU ${cleanSku} belongs to another organization.`
            });
          }
        }
        const existing = existingInOrg;
        const resolvedTitle = String(body.title ?? existing?.title ?? '').trim();

        if (!cleanSku || !resolvedTitle) {
          return sendJson(res, 400, { status: 'error', message: 'SKU and Title are required.' });
        }

        if (existing) {
          existing.title = resolvedTitle;
          if (body.category !== undefined && String(body.category).trim()) {
            existing.category = String(body.category).trim();
          }
          if (body.image !== undefined && String(body.image).trim() !== '') {
            existing.image = String(body.image).trim();
          }
          if (body.unitPriceTtd !== undefined) {
            existing.unitPriceTtd = Math.max(0.5, Number(body.unitPriceTtd) || existing.unitPriceTtd);
          }
          if (body.casePackQty !== undefined) {
            existing.casePackQty = Math.max(1, Math.floor(Number(body.casePackQty) || existing.casePackQty || 1));
          }
          if (body.casePriceTtd !== undefined && Number(body.casePriceTtd) > 0) {
            existing.casePriceTtd = roundCurrency(body.casePriceTtd);
          } else if (body.unitPriceTtd !== undefined || body.casePackQty !== undefined) {
            existing.casePriceTtd = roundCurrency(existing.unitPriceTtd * existing.casePackQty * 0.94);
          }
          if (body.costPriceTtd !== undefined) {
            existing.costPriceTtd = Math.max(0, roundCurrency(body.costPriceTtd));
          }
          if (body.moqUnits !== undefined) {
            existing.moqUnits = Math.max(1, Math.floor(Number(body.moqUnits) || 1));
          }
          if (body.dimensions !== undefined) existing.dimensions = String(body.dimensions);
          if (body.weightKg !== undefined) existing.weightKg = String(body.weightKg);
          if (body.specs !== undefined) existing.specs = String(body.specs);
          if (body.onHandStockUnits !== undefined || body.vanStockUnits !== undefined) {
            const oh = Math.max(0, Math.floor(Number(body.onHandStockUnits ?? body.vanStockUnits ?? 0)));
            existing.onHandStockUnits = oh;
            existing.vanStockUnits = oh;
          }
          if (body.warehouseStockUnits !== undefined) {
            existing.warehouseStockUnits = Math.max(0, Math.floor(Number(body.warehouseStockUnits) || 0));
          }
          if (body.damagedStockUnits !== undefined) {
            existing.damagedStockUnits = Math.max(0, Math.floor(Number(body.damagedStockUnits) || 0));
          }
          if (body.reorderPointUnits !== undefined) {
            existing.reorderPointUnits = Math.max(1, Math.floor(Number(body.reorderPointUnits) || 10));
          }
          if (Array.isArray(body.colors) && body.colors.length > 0) {
            existing.colors = body.colors;
          }
        } else {
          const unitPriceTtd = Math.max(0.5, Number(body.unitPriceTtd) || 100);
          const casePackQty = Math.max(1, Math.floor(Number(body.casePackQty) || 6));
          const casePriceTtd =
            Number(body.casePriceTtd) > 0
              ? roundCurrency(body.casePriceTtd)
              : roundCurrency(unitPriceTtd * casePackQty * 0.94);
          const onHandUnits = Math.max(0, Math.floor(Number(body.onHandStockUnits ?? body.vanStockUnits ?? 0)));
          const whseUnits = Math.max(0, Math.floor(Number(body.warehouseStockUnits ?? 0)));
          const damagedUnits = Math.max(0, Math.floor(Number(body.damagedStockUnits ?? 0)));

          const newProd = {
            orgId: activeOrgId,
            sku: cleanSku,
            title: resolvedTitle,
            category: String(body.category || 'Cooling & HVAC').trim(),
            image: String(body.image || '/assets/products/prod_pvc_elbow.png').trim(),
            unitPriceTtd,
            casePriceTtd,
            costPriceTtd:
              body.costPriceTtd !== undefined
                ? Math.max(0, roundCurrency(body.costPriceTtd))
                : roundCurrency(unitPriceTtd * 0.68),
            casePackQty,
            moqUnits: Math.max(1, Math.floor(Number(body.moqUnits) || 1)),
            colors:
              Array.isArray(body.colors) && body.colors.length > 0
                ? body.colors
                : ['Standard Finish'],
            dimensions: body.dimensions || '30cm x 20cm x 20cm',
            weightKg: body.weightKg || '2.0 kg',
            specs: body.specs || 'Commercial B2B Specification',
            onHandStockUnits: onHandUnits,
            vanStockUnits: onHandUnits,
            warehouseStockUnits: whseUnits,
            damagedStockUnits: damagedUnits,
            reservedWarehouseUnits: 0,
            reorderPointUnits: Math.max(1, Math.floor(Number(body.reorderPointUnits) || 10)),
            keywords: [cleanSku.toLowerCase(), ...resolvedTitle.toLowerCase().split(/\s+/)]
          };
          db.products.unshift(newProd);
        }

        if (orgRecord) {
          orgRecord.lastCatalogWatermark = new Date().toISOString();
        }
        saveDb(db);

        return sendJson(res, 200, {
          ok: true,
          status: 'ok',
          sku: cleanSku,
          product: db.products.find((p) => p.sku.toUpperCase() === cleanSku && belongsToOrg(p, activeOrgId)),
          data: sanitizeBootstrapForRole(db, reqUser)
        });
      }

      // 10B. POST /api/v1/products/batch-images (Applies Approved Batch Photo-to-SKU Image URLs)
      if (req.method === 'POST' && pathname === '/api/v1/products/batch-images') {
        if (!requireAuthRole(req, reqUser, res, ['ADMIN'])) {
          return;
        }
        const activeOrgId = resolveViewerOrgId(reqUser, db);
        const orgRecord = resolveOrganizationForOrgId(db, activeOrgId);
        const batchBody = await readJsonBody(req);
        const updates = Array.isArray(batchBody.updates)
          ? batchBody.updates
          : Array.isArray(batchBody.assignments)
          ? batchBody.assignments
          : [];
        if (updates.length === 0) {
          return sendJson(res, 400, {
            ok: false,
            status: 'error',
            message: 'Provide at least one approved { sku, imageUrl } entry.'
          });
        }

        const updatedSkus = [];
        for (const item of updates) {
          const skuUpper = String(item?.sku || '').trim().toUpperCase();
          const imageUrl = String(item?.imageUrl || '').trim();
          if (!skuUpper || !imageUrl) continue;
          const prod = db.products.find(
            (p) => p.sku.toUpperCase() === skuUpper && belongsToOrg(p, activeOrgId)
          );
          if (prod) {
            prod.image = imageUrl;
            updatedSkus.push(prod.sku);
          }
        }

        if (orgRecord) {
          orgRecord.lastCatalogWatermark = new Date().toISOString();
        }
        saveDb(db);

        return sendJson(res, 200, {
          ok: true,
          status: 'ok',
          updatedCount: updatedSkus.length,
          updatedSkus,
          data: sanitizeBootstrapForRole(db, reqUser)
        });
      }

      // 10C. POST /api/v1/inventory/intake-commit (Commits Approved Purchase Receipt Good + Damaged Quarantine Stock)
      if (req.method === 'POST' && pathname === '/api/v1/inventory/intake-commit') {
        if (!requireAuthRole(req, reqUser, res, ['ADMIN'])) {
          return;
        }
        const activeOrgId = resolveViewerOrgId(reqUser, db);
        const orgRecord = resolveOrganizationForOrgId(db, activeOrgId);
        const body = await readJsonBody(req);
        const {
          idempotencyKey = generateUuidV7(),
          supplierName = 'Wholesale Supplier',
          invoiceNumber = `INV-SUP-${Date.now().toString().slice(-5)}`,
          lines = [],
          pushToQuickBooks = true
        } = body;

        db.processedIdempotencyKeys = db.processedIdempotencyKeys || {};
        const orgIdemKey = `${activeOrgId}::${idempotencyKey}`;
        if (db.processedIdempotencyKeys[orgIdemKey]) {
          return sendJson(res, 200, {
            ok: true,
            status: 'ok',
            idempotentReplay: true,
            ...db.processedIdempotencyKeys[orgIdemKey],
            data: sanitizeBootstrapForRole(db, reqUser)
          });
        }

        const activeLines = (Array.isArray(lines) ? lines : []).filter((l) => l && l.selected !== false);
        if (activeLines.length === 0) {
          return sendJson(res, 400, {
            ok: false,
            status: 'error',
            message: 'Select at least one receipt line to commit.'
          });
        }

        const nowIso = new Date().toISOString();
        let totalGoodCommitted = 0;
        let totalDamagedQuarantined = 0;
        let totalBillCostTtd = 0;
        const createdQuarantineIds = [];
        const touchedSkus = [];

        for (const line of activeLines) {
          const linePack = Math.max(1, Math.floor(Number(line.casePackQty || line.unitsPerCase || 1)));
          const mult = String(line.uom || 'UNIT').toUpperCase() === 'CASE' ? linePack : 1;
          const goodQty = Math.max(0, Math.floor(Number(line.goodReceivedQty ?? 0))) * mult;
          const damagedQty = Math.max(0, Math.floor(Number(line.damagedReceivedQty ?? 0))) * mult;
          if (goodQty === 0 && damagedQty === 0) continue;

          const effectiveMatch = String(line.matchStatus || line.matchType || 'EXISTING_SKU').toUpperCase();
          const targetSku = String(
            effectiveMatch === 'EXISTING_SKU' && line.matchedSku
              ? line.matchedSku
              : line.proposedNewSku || line.matchedSku || ''
          )
            .trim()
            .toUpperCase();
          if (!targetSku) continue;

          const unitsPerCase = linePack;
          const unitCostTtd = Math.max(0, roundCurrency(line.unitCostTtd ?? line.unitCostBaseTtd ?? 0));
          const wholesaleUnitTtd = Math.max(
            0.5,
            roundCurrency(
              line.proposedWholesaleUnitPriceTtd ||
                line.suggestedUnitPriceTtd ||
                unitCostTtd * 1.45 ||
                50
            )
          );
          const resolvedProdName = String(line.productName || line.title || targetSku).trim();

          let prod = db.products.find(
            (p) => p.sku.toUpperCase() === targetSku && belongsToOrg(p, activeOrgId)
          );
          if (!prod) {
            prod = {
              orgId: activeOrgId,
              sku: targetSku,
              title: resolvedProdName,
              category: String(line.category || 'Cooling & HVAC').trim(),
              image: String(line.image || '/assets/products/prod_pvc_elbow.png').trim(),
              unitPriceTtd: wholesaleUnitTtd,
              casePriceTtd: roundCurrency(wholesaleUnitTtd * unitsPerCase * 0.94),
              costPriceTtd: unitCostTtd || roundCurrency(wholesaleUnitTtd * 0.68),
              casePackQty: unitsPerCase,
              moqUnits: 1,
              colors: ['Standard Finish'],
              dimensions: '30cm x 20cm x 20cm',
              weightKg: '2.0 kg',
              specs: `Onboarded via Supplier Invoice ${invoiceNumber} (${supplierName})`,
              onHandStockUnits: 0,
              vanStockUnits: 0,
              warehouseStockUnits: 0,
              damagedStockUnits: 0,
              reservedWarehouseUnits: 0,
              reorderPointUnits: 10,
              keywords: [targetSku.toLowerCase(), ...String(line.productName || '').toLowerCase().split(/\s+/)]
            };
            db.products.unshift(prod);
          } else {
            if (unitCostTtd > 0) prod.costPriceTtd = unitCostTtd;
            if (line.proposedWholesaleUnitPriceTtd !== undefined && Number(line.proposedWholesaleUnitPriceTtd) > 0) {
              prod.unitPriceTtd = wholesaleUnitTtd;
              prod.casePriceTtd = roundCurrency(wholesaleUnitTtd * (prod.casePackQty || unitsPerCase) * 0.94);
            }
          }

          if (goodQty > 0) {
            prod.warehouseStockUnits = Math.max(0, Number(prod.warehouseStockUnits || 0)) + goodQty;
            totalGoodCommitted += goodQty;
            db.inventoryLedger.unshift({
              id: `LEDGER-${Math.floor(1003 + db.inventoryLedger.length)}`,
              orgId: activeOrgId,
              idempotencyKey: `${idempotencyKey}-good-${prod.sku}`,
              sku: prod.sku,
              productTitle: prod.title,
              eventType: 'PURCHASE_INTAKE_GOOD',
              deltaOnHandUnits: 0,
              deltaWarehouseUnits: goodQty,
              deltaReservedUnits: 0,
              actorName: reqUser?.name || 'Organization Admin',
              referenceId: invoiceNumber,
              createdAt: nowIso,
              notes: `Supplier Intake (${supplierName} #${invoiceNumber}): +${goodQty} sellable units`
            });
          }

          if (damagedQty > 0) {
            prod.damagedStockUnits = Math.max(0, Number(prod.damagedStockUnits || 0)) + damagedQty;
            totalDamagedQuarantined += damagedQty;
            const qrnId = `QRN-${Math.floor(3002 + (db.quarantineRecords || []).length)}`;
            const damageNotes =
              String(line.damageConditionNotes || '').trim() ||
              `Received damaged on invoice ${invoiceNumber}`;

            db.quarantineRecords = db.quarantineRecords || [];
            db.quarantineRecords.unshift({
              id: qrnId,
              orgId: activeOrgId,
              sku: prod.sku,
              productName: prod.title,
              productTitle: prod.title,
              quantityUnits: damagedQty,
              damagedUnits: damagedQty,
              remainingUnits: damagedQty,
              unitCostBaseTtd: unitCostTtd || prod.costPriceTtd || 95,
              status: 'QUARANTINED',
              supplierName: String(supplierName).trim(),
              invoiceNumber: String(invoiceNumber).trim(),
              receivedAt: nowIso,
              createdAt: nowIso,
              damageNotes,
              conditionNotes: damageNotes,
              resolutions: []
            });
            createdQuarantineIds.push(qrnId);

            db.inventoryLedger.unshift({
              id: `LEDGER-${Math.floor(1003 + db.inventoryLedger.length)}`,
              orgId: activeOrgId,
              idempotencyKey: `${idempotencyKey}-dmg-${prod.sku}`,
              sku: prod.sku,
              productTitle: prod.title,
              eventType: 'PURCHASE_INTAKE_DAMAGED',
              deltaOnHandUnits: 0,
              deltaWarehouseUnits: 0,
              deltaReservedUnits: 0,
              actorName: reqUser?.name || 'Organization Admin',
              referenceId: `${invoiceNumber} -> ${qrnId}`,
              createdAt: nowIso,
              notes: `Quarantined ${damagedQty} damaged units (${supplierName}): ${damageNotes}`
            });
          }

          totalBillCostTtd += roundCurrency((goodQty + damagedQty) * (unitCostTtd || prod.costPriceTtd || 0));
          touchedSkus.push(prod.sku);
        }

        if (pushToQuickBooks && touchedSkus.length > 0) {
          db.quickbooksSyncLog.unshift({
            id: `QB-SYNC-${Math.floor(903 + db.quickbooksSyncLog.length)}`,
            orgId: activeOrgId,
            entityType: 'PURCHASE_ORDER',
            sourceRef: `BILL-${invoiceNumber}`,
            customerName: supplierName,
            targetSystem: 'QBO_OAUTH2',
            qbDocNumber: `QBO-BILL-${invoiceNumber}`,
            amountBaseTtd: roundCurrency(totalBillCostTtd),
            status: 'SYNCED',
            syncedAt: nowIso,
            latencyMs: 315
          });
        }

        const summary = {
          committedLineCount: touchedSkus.length,
          totalGoodCommitted,
          totalDamagedQuarantined,
          createdQuarantineIds
        };
        db.processedIdempotencyKeys[orgIdemKey] = summary;
        if (orgRecord) {
          orgRecord.lastCatalogWatermark = nowIso;
        }
        saveDb(db);

        return sendJson(res, 200, {
          ok: true,
          status: 'ok',
          ...summary,
          data: sanitizeBootstrapForRole(db, reqUser)
        });
      }

      // 10D. POST /api/v1/inventory/quarantine-resolve (Restore to Sellable Stock OR Write Off / Supplier Claim)
      if (req.method === 'POST' && pathname === '/api/v1/inventory/quarantine-resolve') {
        if (!requireAuthRole(req, reqUser, res, ['ADMIN'])) {
          return;
        }
        const activeOrgId = resolveViewerOrgId(reqUser, db);
        const orgRecord = resolveOrganizationForOrgId(db, activeOrgId);
        const resolveBody = await readJsonBody(req);
        const {
          idempotencyKey = generateUuidV7(),
          quarantineId,
          action,
          notes: rawNotes = ''
        } = resolveBody;
        const rawQty = resolveBody.qty ?? resolveBody.qtyUnits;

        db.processedIdempotencyKeys = db.processedIdempotencyKeys || {};
        const orgIdemKey = `${activeOrgId}::${idempotencyKey}`;
        if (db.processedIdempotencyKeys[orgIdemKey]) {
          return sendJson(res, 200, {
            ok: true,
            status: 'ok',
            idempotentReplay: true,
            ...db.processedIdempotencyKeys[orgIdemKey],
            data: sanitizeBootstrapForRole(db, reqUser)
          });
        }

        const cleanNotes = String(rawNotes || '').trim();
        if (!cleanNotes) {
          return sendJson(res, 400, {
            ok: false,
            status: 'error',
            message: 'Resolution notes are mandatory for quarantine audit trails.'
          });
        }

        const resolvedAction = String(action || '').trim().toUpperCase();
        if (resolvedAction !== 'RESTORE_SELLABLE' && resolvedAction !== 'WRITE_OFF_CLAIM') {
          return sendJson(res, 400, {
            ok: false,
            status: 'error',
            message: 'Action must be RESTORE_SELLABLE or WRITE_OFF_CLAIM.'
          });
        }

        const record = (db.quarantineRecords || []).find((q) => q.id === quarantineId);
        if (!record) {
          return sendJson(res, 404, {
            ok: false,
            status: 'error',
            message: `Quarantine record ${quarantineId} not found.`
          });
        }
        if (!belongsToOrg(record, activeOrgId)) {
          return sendJson(res, 403, {
            ok: false,
            status: 'error',
            code: 'FORBIDDEN_CROSS_ORG',
            message: `Forbidden: Quarantine record ${quarantineId} belongs to another organization.`
          });
        }

        const resolveQty = Math.floor(Number(rawQty ?? record.remainingUnits ?? 0));
        if (resolveQty < 1 || resolveQty > Number(record.remainingUnits || 0)) {
          return sendJson(res, 400, {
            ok: false,
            status: 'error',
            message: `Resolution quantity must be between 1 and ${record.remainingUnits}.`
          });
        }

        const prod = db.products.find(
          (p) => p.sku.toUpperCase() === record.sku.toUpperCase() && belongsToOrg(p, activeOrgId)
        );
        const nowIso = new Date().toISOString();

        record.remainingUnits = Math.max(0, Number(record.remainingUnits) - resolveQty);
        record.resolutionNotes = cleanNotes;
        record.resolvedAt = nowIso;
        record.resolvedByEmail = reqUser?.email || 'mike190995@gmail.com';
        record.resolutions = Array.isArray(record.resolutions) ? record.resolutions : [];
        record.resolutions.unshift({
          id: `QRES-${Date.now().toString().slice(-5)}`,
          action: resolvedAction,
          qtyUnits: resolveQty,
          notes: cleanNotes,
          resolvedAt: nowIso,
          resolvedBy: reqUser?.name || 'Organization Admin'
        });

        if (prod) {
          prod.damagedStockUnits = Math.max(0, Number(prod.damagedStockUnits || 0) - resolveQty);
        }

        if (resolvedAction === 'RESTORE_SELLABLE') {
          if (prod) {
            prod.warehouseStockUnits = Math.max(0, Number(prod.warehouseStockUnits || 0)) + resolveQty;
          }
          record.status = record.remainingUnits === 0 ? 'RESTORED' : 'QUARANTINED';
          db.inventoryLedger.unshift({
            id: `LEDGER-${Math.floor(1003 + db.inventoryLedger.length)}`,
            orgId: activeOrgId,
            idempotencyKey,
            sku: record.sku,
            productTitle: record.productName,
            eventType: 'QUARANTINE_RESTORE_SELLABLE',
            deltaOnHandUnits: 0,
            deltaWarehouseUnits: resolveQty,
            deltaReservedUnits: 0,
            actorName: reqUser?.name || 'Organization Admin',
            referenceId: record.id,
            createdAt: nowIso,
            notes: `Restored ${resolveQty} quarantined units to sellable warehouse stock: ${cleanNotes}`
          });
        } else {
          record.status = record.remainingUnits === 0 ? 'WRITTEN_OFF' : 'QUARANTINED';
          db.inventoryLedger.unshift({
            id: `LEDGER-${Math.floor(1003 + db.inventoryLedger.length)}`,
            orgId: activeOrgId,
            idempotencyKey,
            sku: record.sku,
            productTitle: record.productName,
            eventType: 'QUARANTINE_WRITE_OFF',
            deltaOnHandUnits: 0,
            deltaWarehouseUnits: 0,
            deltaReservedUnits: 0,
            actorName: reqUser?.name || 'Organization Admin',
            referenceId: record.id,
            createdAt: nowIso,
            notes: `Wrote off / supplier claim for ${resolveQty} quarantined units (${record.supplierName}): ${cleanNotes}`
          });
          db.quickbooksSyncLog.unshift({
            id: `QB-SYNC-${Math.floor(903 + db.quickbooksSyncLog.length)}`,
            orgId: activeOrgId,
            entityType: 'INVENTORY_ADJUSTMENT',
            sourceRef: `${record.id} (WRITE_OFF : ${resolveQty}u)`,
            customerName: record.supplierName || 'Supplier Claim',
            targetSystem: 'QBO_OAUTH2',
            qbDocNumber: `QBO-CLM-${record.id}`,
            amountBaseTtd: roundCurrency(resolveQty * (prod?.costPriceTtd || 0)),
            status: 'SYNCED',
            syncedAt: nowIso,
            latencyMs: 285
          });
        }

        const summary = {
          quarantineRecord: record,
          resolvedAction,
          resolvedQty: resolveQty
        };
        db.processedIdempotencyKeys[orgIdemKey] = summary;
        if (orgRecord) {
          orgRecord.lastCatalogWatermark = nowIso;
        }
        saveDb(db);

        return sendJson(res, 200, {
          ok: true,
          status: 'ok',
          ...summary,
          data: sanitizeBootstrapForRole(db, reqUser)
        });
      }

      // 11. POST /api/v1/reset (Resets Local Demo State - Blocked on Production / Cloud Run)
      if (req.method === 'POST' && pathname === '/api/v1/reset') {
        if (
          !options.allowResetInTest &&
          (process.env.K_SERVICE || process.env.NODE_ENV === 'production')
        ) {
          return sendJson(res, 403, {
            ok: false,
            status: 'error',
            code: 'RESET_DISABLED_IN_PRODUCTION',
            message: 'State reset is disabled in production.'
          });
        }
        if (!requireAuthRole(req, reqUser, res, ['ADMIN', 'SUPER_ADMIN'])) {
          return;
        }
        const cleanSeed = normalizeDb(structuredClone(INITIAL_SEED));
        saveDb(cleanSeed);
        return sendJson(res, 200, {
          status: 'ok',
          data: sanitizeBootstrapForRole(loadDb(), reqUser)
        });
      }

      return sendJson(res, 404, { status: 'error', message: `Unknown API route: ${pathname}` });
      });
    } catch (err) {
      const statusCode = Number(err?.statusCode) || 500;
      if (statusCode >= 500) {
        console.error('[MERIDIAN API Error]:', err);
      }
      return sendJson(res, statusCode, {
        ok: false,
        status: 'error',
        ...(err?.code ? { code: err.code } : {}),
        error: err?.message || 'Internal server error',
        message: err?.message || 'Internal server error'
      });
    }
  };
}
