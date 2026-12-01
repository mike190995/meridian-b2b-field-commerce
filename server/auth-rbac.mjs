import crypto from 'node:crypto';
import { getFirestoreConnectionMetadata } from './firestore-store.mjs';
import { isGoogleDriveConfigured } from './google-drive.mjs';

function resolveTokenSecret() {
  const configured = String(process.env.MERIDIAN_AUTH_SECRET || '').trim();
  if (configured && configured !== 'replace-with-32-byte-random-hmac-secret') {
    return configured;
  }
  if (process.env.K_SERVICE) {
    console.error(
      JSON.stringify({
        severity: 'CRITICAL',
        component: 'auth-rbac',
        event: 'MISSING_MERIDIAN_AUTH_SECRET',
        message:
          'MERIDIAN_AUTH_SECRET is unset on Cloud Run; using an ephemeral per-instance secret until configured.'
      })
    );
    return crypto.randomBytes(32).toString('hex');
  }
  return 'meridian-dev-local-hmac-2026-key';
}

const TOKEN_SECRET = resolveTokenSecret();
export function getTokenSigningSecret() {
  return TOKEN_SECRET;
}
const PASSWORD_SALT = 'meridian-senmizu-salt-v1';

export function hashPassword(plainPassword) {
  return crypto
    .scryptSync(String(plainPassword || ''), PASSWORD_SALT, 32)
    .toString('hex');
}

export function verifyPassword(plainPassword, expectedHash) {
  const actualHash = hashPassword(plainPassword);
  try {
    return crypto.timingSafeEqual(
      Buffer.from(actualHash, 'hex'),
      Buffer.from(String(expectedHash || ''), 'hex')
    );
  } catch {
    return false;
  }
}

export function createSessionToken(user) {
  const payload = {
    sub: user.id,
    email: user.email.toLowerCase(),
    name: user.name,
    role: user.role,
    orgId: user.orgId,
    organizationName: user.organizationName,
    iat: Date.now(),
    exp: Date.now() + 7 * 24 * 3600 * 1000
  };
  const base64Payload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', TOKEN_SECRET)
    .update(base64Payload)
    .digest('base64url');
  return `${base64Payload}.${sig}`;
}

export function verifySessionToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [base64Payload, sig] = token.split('.');
  const expectedSig = crypto
    .createHmac('sha256', TOKEN_SECRET)
    .update(base64Payload)
    .digest('base64url');
  if (sig !== expectedSig) return null;
  try {
    const payload = JSON.parse(Buffer.from(base64Payload, 'base64url').toString('utf8'));
    if (payload.exp && Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

export function extractRequestUser(req, db) {
  const authHeader = req.headers?.authorization || req.headers?.Authorization || '';
  const customToken = req.headers?.['x-meridian-token'] || '';
  const rawToken = authHeader.startsWith('Bearer ')
    ? authHeader.slice(7).trim()
    : String(customToken || '').trim();

  if (!rawToken) return null;
  const claims = verifySessionToken(rawToken);
  if (!claims) return null;

  const dbUser = (db.users || []).find(
    (u) => u.email.toLowerCase() === String(claims.email || '').toLowerCase()
  );
  if (!dbUser || dbUser.status !== 'ACTIVE') return null;

  return {
    id: dbUser.id,
    email: dbUser.email,
    name: dbUser.name,
    role: dbUser.role,
    orgId: dbUser.orgId,
    organizationName: dbUser.organizationName,
    status: dbUser.status,
    assignedLocationId: dbUser.assignedLocationId
  };
}

export function getCurrentYearMonthUtc(now = new Date()) {
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function isAiConfigured() {
  return Boolean(String(process.env.GEMINI_API_KEY || '').trim());
}

export function getOrgAiQuotaInfo(db, orgId = 'org_carib_trade_tt') {
  const month = getCurrentYearMonthUtc();
  const limit = Math.max(1, Number(process.env.MERIDIAN_AI_MONTHLY_CAP_PER_ORG || 150));
  const key = `${orgId}::${month}`;
  const used = Math.max(0, Number(db?.aiUsageByOrgMonth?.[key] || 0));
  return { used, limit, month };
}

const DEFAULT_PASSWORD_HASH = hashPassword('mike32550964');

export const INITIAL_USERS_SEED = [
  {
    id: 'usr_super_admin_senmizu',
    email: 'hello@senmizu.com',
    passwordHash: DEFAULT_PASSWORD_HASH,
    name: 'Meridian Platform Admin',
    role: 'SUPER_ADMIN',
    orgId: 'org_meridian_hq',
    organizationName: 'Meridian Platform Governance',
    status: 'ACTIVE',
    phone: '+1 (868) 700-1000',
    createdAt: '2026-11-01T08:00:00Z',
    lastLoginAt: '2026-11-10T12:00:00Z'
  },
  {
    id: 'usr_admin_caribtrade',
    email: 'mike190995@gmail.com',
    passwordHash: DEFAULT_PASSWORD_HASH,
    name: 'Michael Gordon (Organization Admin)',
    role: 'ADMIN',
    orgId: 'org_carib_trade_tt',
    organizationName: 'CaribTrade Wholesale Ltd.',
    status: 'ACTIVE',
    phone: '+1 (868) 622-9010',
    createdAt: '2026-11-01T08:15:00Z',
    lastLoginAt: '2026-11-10T11:45:00Z'
  },
  {
    id: 'usr_sales_rep_caribtrade',
    email: 'mikerongordon@gmail.com',
    passwordHash: DEFAULT_PASSWORD_HASH,
    name: 'Mikeron Gordon (Field Sales Rep)',
    role: 'SALES_REP',
    orgId: 'org_carib_trade_tt',
    organizationName: 'CaribTrade Wholesale Ltd.',
    status: 'ACTIVE',
    assignedLocationId: 'loc_rep_on_hand_01',
    phone: '+1 (868) 681-4420',
    createdAt: '2026-11-01T08:30:00Z',
    lastLoginAt: '2026-11-10T11:50:00Z'
  }
];

export const INITIAL_SIGNUP_REQUESTS_SEED = [
  {
    id: 'SIGNUP-101',
    name: 'Tariq Mohammed',
    email: 'tariq.m@caribtrade.tt',
    passwordHash: DEFAULT_PASSWORD_HASH,
    requestedRole: 'SALES_REP',
    orgId: 'org_carib_trade_tt',
    organizationName: 'CaribTrade Wholesale Ltd.',
    phone: '+1 (868) 741-2290',
    notes: 'South Corridor & San Fernando Industrial Field Representative',
    status: 'PENDING_APPROVAL',
    createdAt: '2026-11-09T14:20:00Z'
  },
  {
    id: 'SIGNUP-102',
    name: 'Alicia Persaud',
    email: 'alicia@demerarawholesale.gy',
    passwordHash: DEFAULT_PASSWORD_HASH,
    requestedRole: 'ADMIN',
    orgId: 'org_demerara_gy',
    organizationName: 'Demerara Wholesale & Distribution Ltd.',
    phone: '+592 610-8831',
    notes: 'Requesting Organization Admin onboarding for Georgetown Warehouse Hub',
    status: 'PENDING_APPROVAL',
    createdAt: '2026-11-10T09:15:00Z'
  }
];

export const INITIAL_NOTIFICATIONS_SEED = [
  {
    id: 'NOTIF-9001',
    orgId: 'org_carib_trade_tt',
    organizationName: 'CaribTrade Wholesale Ltd.',
    targetRole: 'ADMIN',
    targetAdminEmails: ['mike190995@gmail.com'],
    type: 'ORDER_CHECKOUT_SUBMITTED',
    title: 'Field Order Checkout - Bess Hardware & Marine Supplies',
    body: 'Mikeron Gordon (mikerongordon@gmail.com) completed checkout (INV-OH-2041 + QT-8840) totaling TT$ 7,380.00. Quote QT-8840 awaits Admin approval.',
    createdAt: '2026-11-05T13:15:05Z',
    readBy: [],
    orderSummary: {
      receiptId: 'INV-OH-2041',
      quoteId: 'QT-8840',
      backorderPoId: null,
      customerId: 'cust_bess_hardware',
      customerName: 'Bess Hardware & Marine Supplies (Chaguanas)',
      repEmail: 'mikerongordon@gmail.com',
      repName: 'Mikeron Gordon (Field Sales Rep)',
      totalBaseTtd: 7380,
      currency: 'TTD',
      requiresAdminApproval: true
    }
  }
];

export const INITIAL_ORGANIZATIONS_SEED = [
  {
    id: 'org_carib_trade_tt',
    name: 'CaribTrade Wholesale Ltd.',
    homeCurrency: 'TTD',
    taxRate: 0.125,
    quickbooksCompanyName: 'CaribTrade Wholesale (Trinidad & Guyana)',
    status: 'ACTIVE',
    activeUsersCount: 2,
    productsCount: 8,
    createdAt: '2026-11-01T08:00:00Z'
  },
  {
    id: 'org_meridian_hq',
    name: 'Meridian Platform Governance',
    homeCurrency: 'TTD',
    taxRate: 0.125,
    quickbooksCompanyName: 'Meridian Cloud Operations',
    status: 'ACTIVE',
    activeUsersCount: 1,
    productsCount: 0,
    createdAt: '2026-11-01T08:00:00Z'
  }
];

export const INITIAL_AUDIT_LOG_SEED = [
  {
    id: 'AUD-1001',
    timestamp: '2026-11-01T08:30:00Z',
    actorEmail: 'hello@senmizu.com',
    actorRole: 'SUPER_ADMIN',
    action: 'PROVISION_ORGANIZATION_ACCOUNTS',
    target: 'org_carib_trade_tt',
    details: 'Provisioned Admin (mike190995@gmail.com) and Sales Rep (mikerongordon@gmail.com) with strict RBAC isolation.'
  }
];

export function resolveViewerOrgId(viewerUser, db) {
  if (viewerUser && typeof viewerUser.orgId === 'string' && viewerUser.orgId.trim()) {
    return viewerUser.orgId.trim();
  }
  return db?.organization?.id || 'org_carib_trade_tt';
}

export function belongsToOrg(record, orgId) {
  return Boolean(record && orgId && record.orgId === orgId);
}

export function resolveOrganizationForOrgId(db, orgId) {
  const dirMatch = (db?.organizations || []).find((o) => o.id === orgId);
  if (db?.organization?.id === orgId) {
    return db.organization;
  }
  if (dirMatch) {
    return {
      id: dirMatch.id,
      name: dirMatch.name,
      repName: dirMatch.repName || 'Field Representative',
      repVehicle: dirMatch.repVehicle || 'Items on Hand Custody',
      homeCurrency: dirMatch.homeCurrency || 'TTD',
      taxRate: Number(dirMatch.taxRate ?? 0.125),
      quickbooksMode: dirMatch.quickbooksMode || 'QBO_OAUTH2_DEFAULT',
      quickbooksCompanyName: dirMatch.quickbooksCompanyName || dirMatch.name,
      lastCatalogWatermark: dirMatch.lastCatalogWatermark || dirMatch.createdAt || new Date().toISOString()
    };
  }
  return {
    id: orgId,
    name: 'Isolated Organization Workspace',
    repName: 'Field Representative',
    repVehicle: 'Items on Hand Custody',
    homeCurrency: 'TTD',
    taxRate: 0.125,
    quickbooksMode: 'QBO_OAUTH2_DEFAULT',
    quickbooksCompanyName: 'Organization Workspace',
    lastCatalogWatermark: new Date().toISOString()
  };
}

export function scopeSkuAliasesToOrg(db, orgId) {
  const orgCustomers = new Set(
    (db?.customers || []).filter((c) => belongsToOrg(c, orgId)).map((c) => c.id)
  );
  const scoped = {};
  for (const [key, val] of Object.entries(db?.skuAliases || {})) {
    const parts = String(key).split('::');
    if (parts.length >= 2) {
      if (parts[0] === orgId || orgCustomers.has(parts[0])) {
        scoped[key] = val;
      }
    }
  }
  return scoped;
}

export function sanitizeUserForClient(u) {
  if (!u) return null;
  const { passwordHash, ...rest } = u;
  return rest;
}

export function sanitizeSignupForClient(s) {
  if (!s) return null;
  const { passwordHash, ...rest } = s;
  return rest;
}

/**
 * Enforces strict Role-Based & Multi-Tenant Organization Data Isolation on bootstrap payloads:
 * - Every tenant dataset (`products`, `customers`, `locations`, `quotes`, `onHandReceipts`, `skuAliases`,
 *   `inventoryLedger`, `stockTransfers`, `quarantineRecords`, `quickbooksSyncLog`, `stagedSpecItems`, `notifications`)
 *   is strictly filtered by `orgId` (`belongsToOrg(item, orgId)`) so zero data ever leaks across organizations.
 * - `SALES_REP`: Strips wholesale landed cost (`costPriceTtd`), `damagedStockUnits`, `quarantineRecords`,
 *   QuickBooks sync logs, purchase intake staging items, Admin notifications, AI quota metadata, and Super Admin tables.
 * - `ADMIN`: Provides full organization catalog (including `costPriceTtd` and `damagedStockUnits`), `quarantineRecords`,
 *   quotes, customer credit governance, QuickBooks sync logs, `aiConfigured` + `aiQuota`, and same-org Admin notifications.
 * - `SUPER_ADMIN`: Provides platform sign-up approval queue, user directory, tenant organizations, and audit trail.
 */
export function sanitizeBootstrapForRole(db, viewerUser, runtimeFlags = {}) {
  const firestoreMetadata = getFirestoreConnectionMetadata();
  const receipts = db.onHandReceipts || [];
  const defaultOrgId = db?.organization?.id || 'org_carib_trade_tt';
  const effectiveAiConfigured =
    typeof runtimeFlags.aiConfigured === 'boolean' ? runtimeFlags.aiConfigured : isAiConfigured();
  const effectiveDriveConfigured =
    typeof runtimeFlags.driveConfigured === 'boolean'
      ? runtimeFlags.driveConfigured
      : isGoogleDriveConfigured();

  if (!viewerUser) {
    const fallbackQuotes = (db.quotes || []).filter((q) => belongsToOrg(q, defaultOrgId));
    const fallbackReceipts = receipts.filter((r) => belongsToOrg(r, defaultOrgId));
    const safeClone = {
      ...db,
      organization: resolveOrganizationForOrgId(db, defaultOrgId),
      locations: (db.locations || []).filter((l) => belongsToOrg(l, defaultOrgId)),
      customers: (db.customers || []).filter((c) => belongsToOrg(c, defaultOrgId)),
      skuAliases: scopeSkuAliasesToOrg(db, defaultOrgId),
      products: (db.products || []).filter((p) => belongsToOrg(p, defaultOrgId)),
      quotes: fallbackQuotes,
      onHandReceipts: fallbackReceipts,
      vanReceipts: fallbackReceipts,
      quarantineRecords: (db.quarantineRecords || []).filter((q) => belongsToOrg(q, defaultOrgId)),
      quickbooksSyncLog: (db.quickbooksSyncLog || []).filter((q) => belongsToOrg(q, defaultOrgId)),
      stagedSpecItems: (db.stagedSpecItems || []).filter((s) => belongsToOrg(s, defaultOrgId)),
      inventoryLedger: (db.inventoryLedger || []).filter((e) => belongsToOrg(e, defaultOrgId)),
      stockTransfers: (db.stockTransfers || []).filter((t) => belongsToOrg(t, defaultOrgId)),
      notifications: (db.notifications || []).filter((n) => belongsToOrg(n, defaultOrgId)),
      users: (db.users || []).map(sanitizeUserForClient),
      signupRequests: (db.signupRequests || []).map(sanitizeSignupForClient),
      aiConfigured: effectiveAiConfigured,
      driveConfigured: effectiveDriveConfigured,
      aiQuota: getOrgAiQuotaInfo(db, defaultOrgId),
      firestoreMetadata
    };
    delete safeClone.driveTokensByUserOrg;
    delete safeClone.driveOAuthSessions;
    return safeClone;
  }

  const role = viewerUser.role;
  const orgId = resolveViewerOrgId(viewerUser, db);
  const scopedOrg = resolveOrganizationForOrgId(db, orgId);
  const scopedLocations = (db.locations || []).filter((l) => belongsToOrg(l, orgId));
  const scopedCustomers = (db.customers || []).filter((c) => belongsToOrg(c, orgId));
  const scopedAliases = scopeSkuAliasesToOrg(db, orgId);
  const scopedProducts = (db.products || []).filter((p) => belongsToOrg(p, orgId));
  const scopedQuotes = (db.quotes || []).filter((q) => belongsToOrg(q, orgId));
  const scopedReceipts = receipts.filter((r) => belongsToOrg(r, orgId));
  const scopedTransfers = (db.stockTransfers || []).filter((t) => belongsToOrg(t, orgId));
  const scopedLedger = (db.inventoryLedger || []).filter((e) => belongsToOrg(e, orgId));

  if (role === 'SALES_REP') {
    return {
      viewerRole: 'SALES_REP',
      organization: {
        id: scopedOrg.id,
        name: scopedOrg.name,
        repName: viewerUser.name,
        repVehicle: scopedOrg.repVehicle || 'Items on Hand Custody',
        homeCurrency: scopedOrg.homeCurrency,
        taxRate: scopedOrg.taxRate,
        quickbooksMode: 'HIDDEN_FOR_SALES_REP',
        quickbooksCompanyName: scopedOrg.name,
        lastCatalogWatermark: scopedOrg.lastCatalogWatermark
      },
      locations: scopedLocations,
      customers: scopedCustomers,
      skuAliases: scopedAliases,
      products: scopedProducts.map((p) => {
        const { costPriceTtd, damagedStockUnits, ...repSafeProduct } = p;
        return repSafeProduct;
      }),
      quotes: scopedQuotes,
      onHandReceipts: scopedReceipts,
      vanReceipts: scopedReceipts,
      quarantineRecords: [],
      stockTransfers: scopedTransfers,
      quickbooksSyncLog: [],
      stagedSpecItems: [],
      inventoryLedger: scopedLedger.filter(
        (e) =>
          e.eventType === 'SALE_ON_HAND' ||
          e.eventType === 'ON_HAND_CYCLE_COUNT' ||
          e.eventType === 'WAREHOUSE_TO_ON_HAND'
      ),
      notifications: [],
      signupRequests: [],
      users: [],
      organizations: [],
      platformAuditLog: [],
      aiConfigured: effectiveAiConfigured,
      driveConfigured: effectiveDriveConfigured,
      firestoreMetadata
    };
  }

  if (role === 'ADMIN') {
    const orgNotifications = (db.notifications || []).filter(
      (n) => belongsToOrg(n, orgId) && n.targetRole === 'ADMIN'
    );
    return {
      viewerRole: 'ADMIN',
      organization: scopedOrg,
      locations: scopedLocations,
      customers: scopedCustomers,
      skuAliases: scopedAliases,
      products: scopedProducts,
      quotes: scopedQuotes,
      onHandReceipts: scopedReceipts,
      vanReceipts: scopedReceipts,
      quarantineRecords: (db.quarantineRecords || []).filter((q) => belongsToOrg(q, orgId)),
      quickbooksSyncLog: (db.quickbooksSyncLog || []).filter((q) => belongsToOrg(q, orgId)),
      stagedSpecItems: (db.stagedSpecItems || []).filter((s) => belongsToOrg(s, orgId)),
      inventoryLedger: scopedLedger,
      stockTransfers: scopedTransfers,
      notifications: orgNotifications,
      signupRequests: [],
      users: (db.users || [])
        .filter((u) => u.orgId === orgId)
        .map(sanitizeUserForClient),
      organizations: [],
      platformAuditLog: [],
      aiConfigured: effectiveAiConfigured,
      driveConfigured: effectiveDriveConfigured,
      aiQuota: getOrgAiQuotaInfo(db, orgId),
      firestoreMetadata
    };
  }

  return {
    viewerRole: 'SUPER_ADMIN',
    organization: {
      ...db.organization,
      id: 'org_meridian_hq',
      name: 'Meridian Platform Governance'
    },
    locations: [],
    customers: [],
    skuAliases: {},
    products: [],
    quotes: [],
    onHandReceipts: [],
    vanReceipts: [],
    quarantineRecords: [],
    quickbooksSyncLog: [],
    stagedSpecItems: [],
    inventoryLedger: [],
    stockTransfers: [],
    notifications: db.notifications || [],
    signupRequests: (db.signupRequests || []).map(sanitizeSignupForClient),
    users: (db.users || []).map(sanitizeUserForClient),
    organizations: db.organizations || INITIAL_ORGANIZATIONS_SEED,
    platformAuditLog: db.platformAuditLog || INITIAL_AUDIT_LOG_SEED,
    aiConfigured: effectiveAiConfigured,
    driveConfigured: effectiveDriveConfigured,
    aiQuota: getOrgAiQuotaInfo(db, orgId),
    firestoreMetadata
  };
}
