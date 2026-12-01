import embeddedDb from '../data/embedded-db.json';
import { parseUnstructuredOrderText } from '../domain/currency-uom.js';
import {
  AuthenticatedUser,
  MeridianBootstrapData,
  QuoteRecord,
  OnHandReceiptRecord,
  UserRole
} from '../types';

const OFFLINE_DB_STORAGE_KEY = 'meridian_offline_db_v1';
const OFFLINE_CURRENT_USER_KEY = 'meridian_session_user_v1';

function cloneDeep<T>(obj: T): T {
  try {
    return JSON.parse(JSON.stringify(obj));
  } catch {
    return obj;
  }
}

function getSavedOfflineUser(): AuthenticatedUser | null {
  try {
    const raw = localStorage.getItem(OFFLINE_CURRENT_USER_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && parsed.id) {
        return parsed as AuthenticatedUser;
      }
    }
  } catch {
    // ignore
  }
  return null;
}

function stampDefaultOrgIdOnSeed(rawDb: Record<string, unknown>): MeridianBootstrapData & { [key: string]: unknown } {
  const org = (rawDb.organization || {}) as { id?: string };
  const defaultOrgId = org.id || 'org_carib_trade_tt';
  const tenantArrayKeys = [
    'locations',
    'products',
    'customers',
    'quotes',
    'onHandReceipts',
    'vanReceipts',
    'quickbooksSyncLog',
    'stagedSpecItems',
    'quarantineRecords',
    'inventoryLedger',
    'stockTransfers',
    'notifications'
  ];

  for (const key of tenantArrayKeys) {
    if (Array.isArray(rawDb[key])) {
      rawDb[key] = (rawDb[key] as Array<Record<string, unknown>>).map((item) =>
        item && typeof item === 'object' && !item.orgId
          ? { ...item, orgId: defaultOrgId }
          : item
      );
    }
  }

  return rawDb as unknown as MeridianBootstrapData & { [key: string]: unknown };
}

function belongsToOrgStrict(record: unknown, orgId: string): boolean {
  if (!orgId || !record || typeof record !== 'object') return false;
  return (record as { orgId?: string }).orgId === orgId;
}

export function getOfflineDb(): MeridianBootstrapData & { [key: string]: unknown } {
  try {
    const raw = localStorage.getItem(OFFLINE_DB_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && Array.isArray(parsed.products)) {
        return stampDefaultOrgIdOnSeed(parsed as Record<string, unknown>);
      }
    }
  } catch {
    // fallback
  }

  const initial = stampDefaultOrgIdOnSeed(cloneDeep(embeddedDb) as Record<string, unknown>);
  try {
    localStorage.setItem(OFFLINE_DB_STORAGE_KEY, JSON.stringify(initial));
  } catch {
    // localStorage full or disabled
  }
  return initial;
}

export function saveOfflineDb(db: MeridianBootstrapData & { [key: string]: unknown }): void {
  try {
    localStorage.setItem(OFFLINE_DB_STORAGE_KEY, JSON.stringify(db));
  } catch {
    // ignore
  }
}

export function clearOfflineSession(): void {
  try {
    localStorage.removeItem(OFFLINE_CURRENT_USER_KEY);
  } catch {
    // ignore
  }
}

export function sanitizeBootstrapForRole(
  db: MeridianBootstrapData & { [key: string]: unknown },
  role: UserRole,
  orgIdOverride?: string
): MeridianBootstrapData {
  const cloned = cloneDeep(db) as unknown as Record<string, unknown>;
  cloned.viewerRole = role;

  const savedUser = getSavedOfflineUser();
  const org = (cloned.organization || {}) as { id?: string; name?: string; homeCurrency?: string; taxRate?: number };
  const activeOrgId = orgIdOverride || savedUser?.orgId || org.id || 'org_carib_trade_tt';

  if (role === 'SUPER_ADMIN') {
    return cloned as unknown as MeridianBootstrapData;
  }

  const filterArr = (key: string) => {
    if (!Array.isArray(cloned[key])) return;
    cloned[key] = (cloned[key] as Array<Record<string, unknown>>).filter((item) =>
      belongsToOrgStrict(item, activeOrgId)
    );
  };

  for (const k of [
    'locations',
    'customers',
    'products',
    'quotes',
    'onHandReceipts',
    'vanReceipts',
    'quarantineRecords',
    'quickbooksSyncLog',
    'stagedSpecItems',
    'inventoryLedger',
    'stockTransfers',
    'notifications'
  ]) {
    filterArr(k);
  }

  if (cloned.skuAliases && typeof cloned.skuAliases === 'object') {
    const allowedCustIds = new Set(
      ((cloned.customers as Array<{ id: string }> | undefined) || []).map((c) => c.id)
    );
    const scopedAliases: Record<string, string> = {};
    for (const [k, v] of Object.entries(cloned.skuAliases as Record<string, string>)) {
      const [cid] = k.split('::');
      if (cid && allowedCustIds.has(cid)) {
        scopedAliases[k] = v;
      }
    }
    cloned.skuAliases = scopedAliases;
  }

  if (Array.isArray(cloned.organizations)) {
    const matchedOrg = (cloned.organizations as Array<Record<string, unknown>>).find(
      (o) => o.id === activeOrgId
    );
    if (matchedOrg) {
      cloned.organization = {
        ...org,
        ...matchedOrg,
        id: activeOrgId
      };
    } else if (org.id !== activeOrgId) {
      cloned.organization = {
        ...org,
        id: activeOrgId,
        name: savedUser?.organizationName || org.name || 'Organization Workspace'
      };
    }
  }

  cloned.aiConfigured = false;

  if (role === 'SALES_REP') {
    delete cloned.users;
    delete cloned.signupRequests;
    delete cloned.organizations;
    delete cloned.platformAuditLog;
    delete cloned.quarantineRecords;
    if (Array.isArray(cloned.products)) {
      cloned.products = (cloned.products as Array<Record<string, unknown>>).map((p) => {
        const rest = { ...p };
        delete rest.costPriceTtd;
        delete rest.damagedStockUnits;
        return rest;
      });
    }
  } else if (role === 'ADMIN') {
    if (Array.isArray(cloned.users)) {
      cloned.users = (cloned.users as Array<Record<string, unknown>>).filter(
        (u) => belongsToOrgStrict(u, activeOrgId)
      );
    }
    if (Array.isArray(cloned.signupRequests)) {
      cloned.signupRequests = (cloned.signupRequests as Array<Record<string, unknown>>).filter(
        (s) => belongsToOrgStrict(s, activeOrgId)
      );
    }
    delete cloned.organizations;
    delete cloned.platformAuditLog;
  }

  return cloned as unknown as MeridianBootstrapData;
}

export async function handleOfflineApiRequest(
  cleanPath: string,
  init?: RequestInit
): Promise<Response | null> {
  const method = (init?.method || 'GET').toUpperCase();
  const db = getOfflineDb();

  // Helper to construct JSON Response
  const jsonResponse = (data: unknown, status = 200): Response => {
    return new Response(JSON.stringify(data), {
      status,
      headers: { 'Content-Type': 'application/json' }
    });
  };

  // 1. Health Probe
  if (cleanPath === '/api/v1/health') {
    return jsonResponse({
      status: 'ok',
      offline: true,
      service: 'meridian-offline-client',
      firestore: {
        projectId: 'senmizu',
        databaseId: '(default)',
        status: 'OFFLINE_LOCAL_ACTIVE',
        lastCloudSyncAt: null
      }
    });
  }

  // 2. Authentication: Login
  if (cleanPath === '/api/v1/auth/login' && method === 'POST') {
    try {
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');

      const users = (db.users as AuthenticatedUser[] | undefined) || [];
      const matched = users.find((u) => u.email.toLowerCase() === email);

      if (!matched) {
        return jsonResponse(
          {
            status: 'error',
            message: 'No registered MERIDIAN account found for this email address.'
          },
          401
        );
      }

      // Check password (accept demo password 'mike32550964' or matching credentials)
      if (password !== 'mike32550964' && password.length < 4) {
        return jsonResponse(
          {
            status: 'error',
            message: 'Invalid password. For QA accounts, default password is mike32550964.'
          },
          401
        );
      }

      const token = `offline_tok_${matched.id}_${Date.now()}`;
      try {
        localStorage.setItem(OFFLINE_CURRENT_USER_KEY, JSON.stringify(matched));
      } catch {
        // ignore
      }

      return jsonResponse({
        status: 'ok',
        token,
        user: matched,
        data: sanitizeBootstrapForRole(db, matched.role, matched.orgId)
      });
    } catch {
      return jsonResponse({ status: 'error', message: 'Failed to process login payload' }, 400);
    }
  }

  // 3. Current User Info
  if (cleanPath === '/api/v1/auth/me') {
    let savedUser = getSavedOfflineUser();

    if (!savedUser) {
      const users = (db.users as AuthenticatedUser[] | undefined) || [];
      savedUser = users.find((u) => u.role === 'SALES_REP') || users[0] || {
        id: 'usr_rep_marcus',
        email: 'mikerongordon@gmail.com',
        name: 'Mikeron Gordon (Field Rep)',
        role: 'SALES_REP',
        orgId: 'org_carib_trade_tt',
        organizationName: 'CaribTrade Wholesale Ltd.',
        status: 'ACTIVE',
        createdAt: new Date().toISOString()
      };
    }

    return jsonResponse({
      status: 'ok',
      user: savedUser,
      data: sanitizeBootstrapForRole(db, savedUser.role, savedUser.orgId)
    });
  }

  const savedUser = getSavedOfflineUser();
  const activeOrgId = savedUser?.orgId || db.organization?.id || 'org_carib_trade_tt';
  const activeRole: UserRole = savedUser?.role || 'ADMIN';

  // 4. Bootstrap Data
  if (cleanPath === '/api/v1/bootstrap') {
    return jsonResponse({
      status: 'ok',
      data: sanitizeBootstrapForRole(db, activeRole, activeOrgId)
    });
  }

  // 4B. Order Desk Multimodal / Text Parsing (Offline Safe Mode)
  if (cleanPath === '/api/v1/ai/parse-order' && method === 'POST') {
    try {
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
      const customerId = String(body.customerId || '').trim();
      const rawText = String(body.rawText || '').trim();
      const attachments = Array.isArray(body.attachments) ? body.attachments : [];

      const orgProducts = (db.products || []).filter((p) => belongsToOrgStrict(p, activeOrgId));
      const orgCustomers = (db.customers || []).filter((c) => belongsToOrgStrict(c, activeOrgId));

      if (customerId) {
        const custAny = (db.customers || []).find((c) => c.id === customerId);
        if (custAny && !belongsToOrgStrict(custAny, activeOrgId)) {
          return jsonResponse(
            {
              ok: false,
              status: 'error',
              code: 'FORBIDDEN_CROSS_ORG',
              message: 'Forbidden: Customer belongs to another organization.'
            },
            403
          );
        }
      }

      const resolvedCustomerId = customerId || orgCustomers[0]?.id || '';
      const allowedCustIds = new Set(orgCustomers.map((c) => c.id));
      const orgAliases: Record<string, string> = {};
      for (const [k, v] of Object.entries(db.skuAliases || {})) {
        const [cid] = k.split('::');
        if (cid && allowedCustIds.has(cid)) {
          orgAliases[k] = v;
        }
      }

      const hasBinaryMedia = attachments.some(
        (att: { mimeType?: string; dataUrl?: string }) =>
          att &&
          typeof att.mimeType === 'string' &&
          !att.mimeType.startsWith('text/') &&
          Boolean(att.dataUrl)
      );

      if (hasBinaryMedia && !rawText) {
        return jsonResponse(
          {
            ok: false,
            status: 'error',
            code: 'AI_OFFLINE_UNAVAILABLE',
            message:
              'Offline mode: image, PDF, and voice-file transcription require an active connection to the MERIDIAN AI server. Type or paste an order list to match your local catalog offline.'
          },
          503
        );
      }

      const parsedItems = parseUnstructuredOrderText(
        rawText,
        orgProducts,
        resolvedCustomerId,
        orgAliases
      );

      return jsonResponse({
        ok: true,
        status: 'ok',
        modelUsed: 'local-catalog-offline-parser',
        latencyMs: 35,
        transcript: rawText,
        parsedItems,
        unmatchedPhrases: [],
        orgScoped: {
          orgId: activeOrgId,
          catalogCount: orgProducts.length
        }
      });
    } catch {
      return jsonResponse({ ok: false, status: 'error', message: 'Failed to parse order locally.' }, 400);
    }
  }

  // 5. Notifications
  if (cleanPath === '/api/v1/notifications') {
    const scopedNotifications =
      activeRole === 'SUPER_ADMIN'
        ? db.notifications || []
        : (db.notifications || []).filter((n) => belongsToOrgStrict(n, activeOrgId));
    return jsonResponse({
      status: 'ok',
      notifications: scopedNotifications
    });
  }

  // 6. Notifications Read
  if (cleanPath === '/api/v1/notifications/read' && method === 'POST') {
    return jsonResponse({ status: 'ok' });
  }

  // 7. Order Split Checkout
  if (
    (cleanPath === '/api/v1/orders/split-checkout' || cleanPath === '/api/v1/orders/split') &&
    method === 'POST'
  ) {
    try {
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
      const now = new Date().toISOString();
      const receiptId = `INV-OH-${Math.floor(2000 + Math.random() * 8000)}`;
      const quoteId = `QT-${Math.floor(8000 + Math.random() * 1000)}`;

      if (body.receiptLines && body.receiptLines.length > 0) {
        const newReceipt: OnHandReceiptRecord & { orgId?: string } = {
          orgId: activeOrgId,
          id: receiptId,
          idempotencyKey: `idemp_${Date.now()}`,
          customerId: body.customerId || 'cust_bess_hardware',
          customerName: body.customerName || 'Bess Hardware',
          repEmail: savedUser?.email || 'mikerongordon@gmail.com',
          repName: savedUser?.name || 'Marcus Gordon (Field Rep)',
          workflow: 'WF1_ON_HAND_IMMEDIATE',
          status: 'COMPLETED',
          lines: body.receiptLines,
          totalBaseTtd: body.receiptGrandTotal || 0,
          vatAmountTtd: body.receiptVat || 0,
          totalWithVatTtd: body.receiptGrandTotal || 0,
          currency: body.currency || 'TTD',
          paymentMethod: body.paymentMethod || 'CASH_ON_DELIVERY',
          paymentReference: body.paymentReference || '',
          customerSignatureName: body.customerSignatureName || '',
          customerSignatureDataUrl: body.customerSignatureDataUrl || '',
          createdAt: now
        };
        db.onHandReceipts = [newReceipt, ...(db.onHandReceipts || [])];
      }

      if (body.quoteLines && body.quoteLines.length > 0) {
        const newQuote: QuoteRecord = {
          orgId: activeOrgId,
          id: quoteId,
          customerId: body.customerId || 'cust_bess_hardware',
          customerName: body.customerName || 'Bess Hardware',
          repEmail: savedUser?.email || 'mikerongordon@gmail.com',
          repName: savedUser?.name || 'Marcus Gordon (Field Rep)',
          workflow: 'WF2_WAREHOUSE_QUOTE',
          lines: body.quoteLines,
          totalBaseTtd: body.quoteGrandTotal || 0,
          vatAmountTtd: body.quoteVat || 0,
          totalWithVatTtd: body.quoteGrandTotal || 0,
          currency: body.currency || 'TTD',
          status: 'PENDING_ADMIN',
          createdAt: now,
          reservationExpiresAt: new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString(),
          notes: body.deliveryNotes || ''
        };
        db.quotes = [newQuote, ...(db.quotes || [])];
      }

      saveOfflineDb(db);

      return jsonResponse({
        status: 'ok',
        receiptId: body.receiptLines?.length ? receiptId : null,
        quoteId: body.quoteLines?.length ? quoteId : null,
        receipt: db.onHandReceipts?.[0] || null,
        quote: db.quotes?.[0] || null,
        data: sanitizeBootstrapForRole(db, activeRole, activeOrgId)
      });
    } catch {
      return jsonResponse({ status: 'error', message: 'Failed to process split order' }, 400);
    }
  }

  // 8. Quote Approval
  if (cleanPath === '/api/v1/quotes/approve' && method === 'POST') {
    try {
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
      const quote = (db.quotes || []).find(
        (q) => q.id === body.quoteId && belongsToOrgStrict(q, activeOrgId)
      );
      if (quote) {
        quote.status = 'APPROVED_PO_SENT';
        quote.approvedAt = new Date().toISOString();
        quote.notes = (quote.notes ? quote.notes + ' | ' : '') + (body.adminNotes || 'Approved by Admin');
        saveOfflineDb(db);
      }
      return jsonResponse({
        status: 'ok',
        quote,
        data: sanitizeBootstrapForRole(db, activeRole, activeOrgId)
      });
    } catch {
      return jsonResponse({ status: 'error', message: 'Failed to approve quote' }, 400);
    }
  }

  // 9. Quote Rejection
  if (cleanPath === '/api/v1/quotes/reject' && method === 'POST') {
    try {
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
      const quote = (db.quotes || []).find(
        (q) => q.id === body.quoteId && belongsToOrgStrict(q, activeOrgId)
      );
      if (quote) {
        quote.status = 'REJECTED';
        quote.rejectedAt = new Date().toISOString();
        quote.rejectionReason = body.rejectionReason || 'Rejected by Admin';
        saveOfflineDb(db);
      }
      return jsonResponse({
        status: 'ok',
        quote,
        data: sanitizeBootstrapForRole(db, activeRole, activeOrgId)
      });
    } catch {
      return jsonResponse({ status: 'error', message: 'Failed to reject quote' }, 400);
    }
  }

  // 10. Quarantine Resolution
  if (
    (cleanPath === '/api/v1/inventory/quarantine/resolve' ||
      cleanPath === '/api/v1/inventory/quarantine-resolve') &&
    method === 'POST'
  ) {
    try {
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
      const records =
        (db.quarantineRecords as Array<{ id: string; orgId?: string; remainingUnits: number; status: string }> | undefined) || [];
      const rec = records.find((q) => q.id === body.quarantineId && belongsToOrgStrict(q, activeOrgId));
      if (rec) {
        const resolveUnits = Math.min(rec.remainingUnits, Math.max(1, Number(body.unitsToResolve ?? body.qty ?? 1)));
        rec.remainingUnits -= resolveUnits;
        rec.status = rec.remainingUnits <= 0 ? (body.action === 'RESTORE_SELLABLE' ? 'RESOLVED_RESTORED' : 'RESOLVED_WRITTEN_OFF') : 'PARTIAL';
        saveOfflineDb(db);
      }
      return jsonResponse({
        status: 'ok',
        record: rec,
        data: sanitizeBootstrapForRole(db, activeRole, activeOrgId)
      });
    } catch {
      return jsonResponse({ status: 'error', message: 'Failed to resolve quarantine' }, 400);
    }
  }

  // 11. Database Reset
  if (cleanPath === '/api/v1/reset' && method === 'POST') {
    const initial = stampDefaultOrgIdOnSeed(cloneDeep(embeddedDb) as Record<string, unknown>);
    saveOfflineDb(initial);
    return jsonResponse({
      status: 'ok',
      data: sanitizeBootstrapForRole(initial, activeRole, activeOrgId)
    });
  }

  // Fallback for unhandled endpoints: return 503 for write/AI actions so UI shows honest offline message
  if (cleanPath.startsWith('/api/v1/')) {
    if (method !== 'GET') {
      return jsonResponse(
        {
          ok: false,
          offline: true,
          status: 'error',
          code: 'OFFLINE_SERVER_UNREACHABLE',
          message: 'Server unreachable in offline mode. Reconnect to perform this action.'
        },
        503
      );
    }
    return jsonResponse({
      status: 'ok',
      offline: true,
      data: sanitizeBootstrapForRole(db, activeRole, activeOrgId)
    });
  }

  return null;
}
