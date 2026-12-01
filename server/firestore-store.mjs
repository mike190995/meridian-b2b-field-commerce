import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { Firestore } from '@google-cloud/firestore';

const GCP_PROJECT_ID = process.env.GCP_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || 'senmizu';
const FIRESTORE_DATABASE_ID = process.env.FIRESTORE_DATABASE_ID || '(default)';
const FIRESTORE_COLLECTION = 'meridian_platform_state';
const FIRESTORE_DOC_ID = 'active_state_v2';

const FIRESTORE_WARN_BYTES = 819200; // 800 KiB
const FIRESTORE_MAX_BYTES = 1048576; // 1 MiB

let firestoreClient = null;
let firestoreInitAttempted = false;
let lastCloudSyncAt = null;
let lastCloudSyncStatus = 'INITIALIZING';
let lastSyncedHash = '';
let cachedAccessToken = null;
let cachedTokenExpiresAt = 0;

let activeSyncPromise = null;
let queuedStatePayload = null;

/**
 * Obtains an OAuth2 access token from the GCP Metadata Server (Cloud Run)
 * or falls back to local `gcloud auth print-access-token` with a 10-minute in-memory cache.
 */
export async function resolveAccessToken() {
  if (process.env.MERIDIAN_SKIP_CLOUD_SYNC === 'true') {
    return null;
  }

  if (cachedAccessToken && Date.now() < cachedTokenExpiresAt) {
    return cachedAccessToken;
  }

  // 1. Try GCP Metadata Server (Cloud Run / GCE)
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 700);
    const res = await fetch(
      'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token',
      {
        headers: { 'Metadata-Flavor': 'Google' },
        signal: controller.signal
      }
    );
    clearTimeout(timeout);
    if (res.ok) {
      const json = await res.json();
      if (json.access_token) {
        cachedAccessToken = json.access_token;
        cachedTokenExpiresAt = Date.now() + 10 * 60 * 1000;
        return cachedAccessToken;
      }
    }
  } catch {
    // Not on GCP metadata network; proceed to local gcloud fallback
  }

  // 2. Fallback to local `gcloud auth print-access-token`
  try {
    const cmd = process.platform === 'win32' ? 'gcloud.cmd' : 'gcloud';
    const token = execFileSync(cmd, ['auth', 'print-access-token'], {
      encoding: 'utf8',
      timeout: 3500,
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim();
    if (token && token.length > 20) {
      cachedAccessToken = token;
      cachedTokenExpiresAt = Date.now() + 10 * 60 * 1000;
      return cachedAccessToken;
    }
  } catch {
    // gcloud CLI token not available
  }

  return null;
}

async function patchFirestoreRestDoc(token, collectionName, docId, fieldsObj) {
  const dbSegment = encodeURIComponent(FIRESTORE_DATABASE_ID);
  const safeId = encodeURIComponent(String(docId));
  const url = `https://firestore.googleapis.com/v1/projects/${GCP_PROJECT_ID}/databases/${dbSegment}/documents/${collectionName}/${safeId}`;
  return fetch(url, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ fields: fieldsObj })
  });
}

async function executeSingleFirestoreSync(statePayload) {
  const serialized = JSON.stringify(statePayload);
  const byteLength = Buffer.byteLength(serialized, 'utf8');

  if (byteLength >= FIRESTORE_MAX_BYTES) {
    console.error(
      JSON.stringify({
        severity: 'ERROR',
        component: 'firestore-store',
        event: 'FIRESTORE_DOC_LIMIT_EXCEEDED',
        stateBytes: byteLength,
        maxBytes: FIRESTORE_MAX_BYTES
      })
    );
    lastCloudSyncStatus = 'DOC_SIZE_EXCEEDED';
    return { synced: false, mode: lastCloudSyncStatus, error: 'FIRESTORE_DOC_LIMIT_EXCEEDED' };
  }

  if (byteLength >= FIRESTORE_WARN_BYTES) {
    console.warn(
      JSON.stringify({
        severity: 'WARNING',
        component: 'firestore-store',
        event: 'FIRESTORE_DOC_HIGH_WATERMARK',
        stateBytes: byteLength,
        warnBytes: FIRESTORE_WARN_BYTES
      })
    );
  }

  if (serialized === lastSyncedHash && lastCloudSyncAt) {
    return { synced: true, mode: lastCloudSyncStatus, lastCloudSyncAt, stateBytes: byteLength };
  }

  try {
    const token = await resolveAccessToken();
    if (token) {
      const nowIso = new Date().toISOString();
      const res = await patchFirestoreRestDoc(token, FIRESTORE_COLLECTION, FIRESTORE_DOC_ID, {
        updatedAt: { stringValue: nowIso },
        organizationId: { stringValue: statePayload?.organization?.id || 'org_carib_trade_tt' },
        usersCount: { integerValue: String((statePayload?.users || []).length) },
        signupsCount: { integerValue: String((statePayload?.signupRequests || []).length) },
        notificationsCount: { integerValue: String((statePayload?.notifications || []).length) },
        stateBytes: { integerValue: String(byteLength) },
        stateJson: { stringValue: serialized }
      });

      if (res.ok) {
        lastSyncedHash = serialized;
        lastCloudSyncAt = nowIso;
        lastCloudSyncStatus = 'CONNECTED';

        Promise.allSettled([
          patchFirestoreRestDoc(
            token,
            'organizations',
            statePayload?.organization?.id || 'org_carib_trade_tt',
            {
              name: { stringValue: statePayload?.organization?.name || 'CaribTrade Wholesale Ltd.' },
              homeCurrency: { stringValue: statePayload?.organization?.homeCurrency || 'TTD' },
              productsCount: { integerValue: String((statePayload?.products || []).length) },
              quotesCount: { integerValue: String((statePayload?.quotes || []).length) },
              updatedAt: { stringValue: nowIso }
            }
          ),
          ...(statePayload?.users || []).slice(0, 10).map((u) =>
            patchFirestoreRestDoc(token, 'users', u.id || u.email, {
              email: { stringValue: String(u.email || '') },
              name: { stringValue: String(u.name || '') },
              role: { stringValue: String(u.role || '') },
              orgId: { stringValue: String(u.orgId || '') },
              status: { stringValue: String(u.status || 'ACTIVE') },
              updatedAt: { stringValue: nowIso }
            })
          ),
          ...(statePayload?.signupRequests || []).slice(0, 10).map((s) =>
            patchFirestoreRestDoc(token, 'signup_requests', s.id, {
              email: { stringValue: String(s.email || '') },
              name: { stringValue: String(s.name || '') },
              requestedRole: { stringValue: String(s.requestedRole || 'SALES_REP') },
              organizationName: { stringValue: String(s.organizationName || '') },
              status: { stringValue: String(s.status || 'PENDING_APPROVAL') },
              createdAt: { stringValue: String(s.createdAt || nowIso) }
            })
          ),
          ...(statePayload?.notifications || []).slice(0, 10).map((n) =>
            patchFirestoreRestDoc(token, 'notifications', n.id, {
              orgId: { stringValue: String(n.orgId || 'org_carib_trade_tt') },
              targetRole: { stringValue: String(n.targetRole || 'ADMIN') },
              title: { stringValue: String(n.title || '') },
              body: { stringValue: String(n.body || '') },
              createdAt: { stringValue: String(n.createdAt || nowIso) }
            })
          )
        ]).catch(() => {});

        return { synced: true, mode: lastCloudSyncStatus, lastCloudSyncAt, stateBytes: byteLength };
      }
    }

    if (!firestoreInitAttempted) {
      firestoreInitAttempted = true;
      firestoreClient = new Firestore({
        projectId: GCP_PROJECT_ID,
        databaseId: FIRESTORE_DATABASE_ID
      });
    }
    if (firestoreClient) {
      const nowIso = new Date().toISOString();
      await firestoreClient
        .collection(FIRESTORE_COLLECTION)
        .doc(FIRESTORE_DOC_ID)
        .set({
          updatedAt: nowIso,
          organizationId: statePayload?.organization?.id || 'org_carib_trade_tt',
          usersCount: (statePayload?.users || []).length,
          signupsCount: (statePayload?.signupRequests || []).length,
          notificationsCount: (statePayload?.notifications || []).length,
          stateBytes: byteLength,
          stateJson: serialized
        });
      lastSyncedHash = serialized;
      lastCloudSyncAt = nowIso;
      lastCloudSyncStatus = 'CONNECTED';
      return { synced: true, mode: lastCloudSyncStatus, lastCloudSyncAt, stateBytes: byteLength };
    }
  } catch {
    lastCloudSyncStatus = 'LOCAL_FALLBACK';
  }

  return { synced: false, mode: lastCloudSyncStatus, lastCloudSyncAt };
}

/**
 * Single-flight coalescing Cloud Firestore state sync.
 * Ensures concurrent mutations never race out-of-order PATCH requests.
 */
export async function syncStateToCloudFirestore(statePayload) {
  if (process.env.MERIDIAN_SKIP_CLOUD_SYNC === 'true') {
    lastCloudSyncStatus = 'LOCAL_TEST_ISOLATION';
    return { synced: false, mode: lastCloudSyncStatus };
  }

  queuedStatePayload = statePayload;
  if (activeSyncPromise) {
    return activeSyncPromise;
  }

  activeSyncPromise = (async () => {
    let lastResult = { synced: false, mode: lastCloudSyncStatus };
    while (queuedStatePayload !== null) {
      const snapshot = queuedStatePayload;
      queuedStatePayload = null;
      lastResult = await executeSingleFirestoreSync(snapshot);
    }
    return lastResult;
  })().finally(() => {
    activeSyncPromise = null;
  });

  return activeSyncPromise;
}

/**
 * Hydrates state from Cloud Firestore on cold start when enabled.
 */
export async function hydrateFromCloudFirestoreIfAvailable(dbFilePath) {
  if (process.env.MERIDIAN_SKIP_CLOUD_SYNC === 'true') {
    return null;
  }

  try {
    const token = await resolveAccessToken();
    if (!token) return null;

    const dbSegment = encodeURIComponent(FIRESTORE_DATABASE_ID);
    const url = `https://firestore.googleapis.com/v1/projects/${GCP_PROJECT_ID}/databases/${dbSegment}/documents/${FIRESTORE_COLLECTION}/${FIRESTORE_DOC_ID}`;
    const res = await fetch(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` }
    });

    if (!res.ok) return null;
    const doc = await res.json();
    const rawJson = doc?.fields?.stateJson?.stringValue;
    if (!rawJson) return null;

    const parsed = JSON.parse(rawJson);
    lastSyncedHash = rawJson;
    lastCloudSyncAt = doc?.fields?.updatedAt?.stringValue || new Date().toISOString();
    lastCloudSyncStatus = 'CONNECTED';

    if (dbFilePath) {
      const dir = path.dirname(dbFilePath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(dbFilePath, JSON.stringify(parsed, null, 2), 'utf8');
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Returns sanitized connection status without exposing internal GCP project or collection names.
 */
export function getFirestoreConnectionMetadata() {
  return {
    status: lastCloudSyncStatus,
    lastCloudSyncAt
  };
}
