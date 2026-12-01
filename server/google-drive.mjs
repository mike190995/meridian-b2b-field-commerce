import crypto from 'node:crypto';

const ALLOWED_GOOGLE_API_HOSTS = new Set([
  'oauth2.googleapis.com',
  'www.googleapis.com'
]);

function assertPublicHttpUrlOrFailClosed(rawUrl) {
  const parsed = new URL(String(rawUrl));
  if (parsed.protocol !== 'https:' || !ALLOWED_GOOGLE_API_HOSTS.has(parsed.hostname)) {
    const err = new Error(`Blocked disallowed outbound URL host: ${parsed.hostname}`);
    err.statusCode = 403;
    err.code = 'FORBIDDEN_OUTBOUND_HOST';
    throw err;
  }
}

const GOOGLE_DRIVE_SCOPE =
  'https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/userinfo.email';
const DRIVE_ID_RE = /^(?:root|[a-zA-Z0-9_-]{3,128})$/;

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|heic|heif|bmp)$/i;
const PDF_EXT_RE = /\.pdf$/i;
const AUDIO_EXT_RE = /\.(ogg|mp3|wav|m4a|webm|aac|opus)$/i;
const TEXT_EXT_RE = /\.(txt|csv|tsv)$/i;

export function isGoogleDriveConfigured(env = process.env, overrideCreds = {}) {
  const clientId = String(overrideCreds.clientId ?? env.GOOGLE_DRIVE_CLIENT_ID ?? '').trim();
  const clientSecret = String(
    overrideCreds.clientSecret ?? env.GOOGLE_DRIVE_CLIENT_SECRET ?? ''
  ).trim();
  return Boolean(clientId && clientSecret);
}

export function getGoogleDriveCredentials(env = process.env, overrideCreds = {}) {
  return {
    clientId: String(overrideCreds.clientId ?? env.GOOGLE_DRIVE_CLIENT_ID ?? '').trim(),
    clientSecret: String(
      overrideCreds.clientSecret ?? env.GOOGLE_DRIVE_CLIENT_SECRET ?? ''
    ).trim(),
    redirectUri: String(
      overrideCreds.redirectUri ?? env.GOOGLE_DRIVE_REDIRECT_URI ?? ''
    ).trim()
  };
}

export function assertValidDriveId(folderId = 'root') {
  const clean = String(folderId || 'root').trim();
  if (!DRIVE_ID_RE.test(clean)) {
    const err = new Error(`Invalid Google Drive folder or file identifier: ${clean}`);
    err.statusCode = 400;
    err.code = 'INVALID_DRIVE_ID';
    throw err;
  }
  return clean;
}

export function createDriveOAuthState(payload, secret) {
  const body = {
    orgId: String(payload.orgId || ''),
    userId: String(payload.userId || ''),
    sessionKey: String(payload.sessionKey || ''),
    platform: payload.platform === 'android' ? 'android' : 'web',
    redirectUri: String(payload.redirectUri || ''),
    exp: Date.now() + 10 * 60 * 1000
  };
  const encoded = Buffer.from(JSON.stringify(body), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', String(secret)).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyDriveOAuthState(stateToken, secret) {
  if (!stateToken || typeof stateToken !== 'string' || !stateToken.includes('.')) {
    return null;
  }
  const [encoded, sig] = stateToken.split('.');
  if (!encoded || !sig) return null;
  const expectedSig = crypto
    .createHmac('sha256', String(secret))
    .update(encoded)
    .digest('base64url');
  try {
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return null;
    }
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!parsed || typeof parsed !== 'object' || Number(parsed.exp || 0) < Date.now()) {
      return null;
    }
    if (!parsed.orgId || !parsed.userId || !parsed.sessionKey) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function buildDriveAuthUrl({ clientId, redirectUri, state }) {
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.searchParams.set('client_id', clientId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', GOOGLE_DRIVE_SCOPE);
  url.searchParams.set('access_type', 'offline');
  url.searchParams.set('include_granted_scopes', 'true');
  url.searchParams.set('prompt', 'consent');
  url.searchParams.set('state', state);
  return url.toString();
}

export async function exchangeDriveCodeForToken({
  code,
  clientId,
  clientSecret,
  redirectUri,
  fetchImpl = globalThis.fetch
}) {
  const tokenUrl = 'https://oauth2.googleapis.com/token';
  assertPublicHttpUrlOrFailClosed(tokenUrl);

  const form = new URLSearchParams({
    code: String(code || ''),
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code'
  });

  const res = await fetchImpl(tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString()
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.access_token) {
    const err = new Error(json.error_description || json.error || 'Google Drive OAuth token exchange failed.');
    err.statusCode = 502;
    err.code = 'DRIVE_OAUTH_EXCHANGE_FAILED';
    throw err;
  }

  let email = '';
  try {
    const infoUrl = 'https://www.googleapis.com/oauth2/v2/userinfo';
    assertPublicHttpUrlOrFailClosed(infoUrl);
    const infoRes = await fetchImpl(infoUrl, {
      headers: { Authorization: `Bearer ${json.access_token}` }
    });
    if (infoRes.ok) {
      const infoJson = await infoRes.json();
      email = String(infoJson.email || '').trim();
    }
  } catch {
    // Email badge is optional metadata
  }

  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token || '',
    expiresAtMs: Date.now() + Math.max(0, Number(json.expires_in || 3600) - 60) * 1000,
    email
  };
}

export async function refreshDriveAccessToken({
  refreshToken,
  clientId,
  clientSecret,
  fetchImpl = globalThis.fetch
}) {
  const tokenUrl = 'https://oauth2.googleapis.com/token';
  assertPublicHttpUrlOrFailClosed(tokenUrl);

  const form = new URLSearchParams({
    refresh_token: refreshToken,
    client_id: clientId,
    client_secret: clientSecret,
    grant_type: 'refresh_token'
  });

  const res = await fetchImpl(tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString()
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.access_token) {
    const err = new Error('Google Drive session expired. Reconnect Google Drive.');
    err.statusCode = 401;
    err.code = 'DRIVE_REAUTH_REQUIRED';
    throw err;
  }

  return {
    accessToken: json.access_token,
    expiresAtMs: Date.now() + Math.max(0, Number(json.expires_in || 3600) - 60) * 1000
  };
}

export function classifyDriveFileKind(mimeType = '', name = '') {
  const mime = String(mimeType || '').trim().toLowerCase();
  const lower = String(name || '').trim().toLowerCase();
  if (mime === 'application/vnd.google-apps.folder') return 'folder';
  if (mime.startsWith('image/') || IMAGE_EXT_RE.test(lower)) return 'image';
  if (mime === 'application/pdf' || PDF_EXT_RE.test(lower)) return 'pdf';
  if (mime.startsWith('audio/') || AUDIO_EXT_RE.test(lower)) return 'audio';
  if (mime.startsWith('text/') || TEXT_EXT_RE.test(lower)) return 'text';
  return 'other';
}

export function inferDriveFileMimeType(mimeType = '', name = '') {
  const explicit = String(mimeType || '').trim().toLowerCase();
  if (explicit && explicit !== 'application/octet-stream') return explicit;
  const lower = String(name || '').toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.heic')) return 'image/heic';
  if (IMAGE_EXT_RE.test(lower)) return 'image/jpeg';
  if (PDF_EXT_RE.test(lower)) return 'application/pdf';
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  if (lower.endsWith('.wav')) return 'audio/wav';
  if (lower.endsWith('.m4a')) return 'audio/mp4';
  if (lower.endsWith('.ogg') || lower.endsWith('.opus')) return 'audio/ogg';
  if (lower.endsWith('.webm')) return 'audio/webm';
  if (lower.endsWith('.csv')) return 'text/csv';
  if (TEXT_EXT_RE.test(lower)) return 'text/plain';
  return explicit || 'application/octet-stream';
}

async function listFolderRawChildren({
  accessToken,
  folderId,
  pageToken = '',
  fetchImpl = globalThis.fetch
}) {
  const safeId = assertValidDriveId(folderId);
  const url = new URL('https://www.googleapis.com/drive/v3/files');
  url.searchParams.set('q', `'${safeId}' in parents and trashed = false`);
  url.searchParams.set('orderBy', 'folder,name');
  url.searchParams.set('pageSize', '100');
  url.searchParams.set('supportsAllDrives', 'true');
  url.searchParams.set('includeItemsFromAllDrives', 'true');
  url.searchParams.set('fields', 'nextPageToken,files(id,name,mimeType,size,modifiedTime)');
  if (pageToken) {
    url.searchParams.set('pageToken', String(pageToken));
  }
  assertPublicHttpUrlOrFailClosed(url.toString());

  const res = await fetchImpl(url.toString(), {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  const json = await res.json().catch(() => ({}));
  if (res.status === 401) {
    const err = new Error('Google Drive authorization expired. Please reconnect.');
    err.statusCode = 401;
    err.code = 'DRIVE_REAUTH_REQUIRED';
    throw err;
  }
  if (!res.ok) {
    const err = new Error(json.error?.message || `Google Drive list failed (${res.status}).`);
    err.statusCode = 502;
    err.code = 'DRIVE_API_ERROR';
    throw err;
  }

  return {
    nextPageToken: json.nextPageToken || null,
    files: Array.isArray(json.files) ? json.files : []
  };
}

export async function getDriveFolderName({
  accessToken,
  folderId = 'root',
  fetchImpl = globalThis.fetch
}) {
  const safeId = assertValidDriveId(folderId);
  if (safeId === 'root') return 'My Drive';
  try {
    const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
      safeId
    )}?fields=id,name,mimeType&supportsAllDrives=true`;
    assertPublicHttpUrlOrFailClosed(url);
    const res = await fetchImpl(url, {
      headers: { Authorization: `Bearer ${accessToken}` }
    });
    if (!res.ok) return 'Selected Drive Folder';
    const json = await res.json();
    return String(json.name || 'Selected Drive Folder');
  } catch {
    return 'Selected Drive Folder';
  }
}

export async function listDriveFolderContents({
  accessToken,
  folderId = 'root',
  acceptKinds = ['image'],
  searchQuery = '',
  pageToken = '',
  fetchImpl = globalThis.fetch
}) {
  const allowedSet = new Set(Array.isArray(acceptKinds) ? acceptKinds : ['image']);
  const folderName = await getDriveFolderName({ accessToken, folderId, fetchImpl });
  const raw = await listFolderRawChildren({
    accessToken,
    folderId,
    pageToken,
    fetchImpl
  });

  const cleanSearch = String(searchQuery || '').trim().toLowerCase();
  const entries = [];

  for (const item of raw.files) {
    const name = String(item.name || '');
    if (cleanSearch && !name.toLowerCase().includes(cleanSearch)) {
      continue;
    }
    const kind = classifyDriveFileKind(item.mimeType, name);
    const isFolder = kind === 'folder';
    if (!isFolder && !allowedSet.has(kind)) {
      continue;
    }
    entries.push({
      id: item.id,
      name,
      mimeType: isFolder ? item.mimeType : inferDriveFileMimeType(item.mimeType, name),
      isFolder,
      sizeBytes: item.size ? Number(item.size) : undefined,
      modifiedTime: item.modifiedTime || undefined,
      kind: isFolder ? undefined : kind
    });
  }

  return {
    folderId: assertValidDriveId(folderId),
    folderName,
    nextPageToken: raw.nextPageToken,
    entries
  };
}

async function downloadDriveFileBase64({
  accessToken,
  fileId,
  maxBytes = 12 * 1024 * 1024,
  fetchImpl = globalThis.fetch
}) {
  const safeId = assertValidDriveId(fileId);
  const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
    safeId
  )}?alt=media&supportsAllDrives=true`;
  assertPublicHttpUrlOrFailClosed(url);

  const res = await fetchImpl(url, {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (res.status === 401) {
    const err = new Error('Google Drive authorization expired.');
    err.statusCode = 401;
    err.code = 'DRIVE_REAUTH_REQUIRED';
    throw err;
  }
  if (!res.ok) {
    const err = new Error(`Unable to download Drive file ${safeId} (${res.status}).`);
    err.statusCode = 502;
    err.code = 'DRIVE_DOWNLOAD_FAILED';
    throw err;
  }

  const arrBuf = await res.arrayBuffer();
  if (arrBuf.byteLength > maxBytes) {
    const err = new Error(`Drive file ${safeId} exceeds ${Math.round(maxBytes / (1024 * 1024))}MB safety cap.`);
    err.statusCode = 413;
    err.code = 'DRIVE_FILE_TOO_LARGE';
    throw err;
  }

  return {
    sizeBytes: arrBuf.byteLength,
    base64: Buffer.from(arrBuf).toString('base64')
  };
}

export async function importDriveFolderFiles({
  accessToken,
  folderId = 'root',
  acceptKinds = ['image'],
  includeSubfolders = false,
  maxFiles = 24,
  fetchImpl = globalThis.fetch
}) {
  const allowedSet = new Set(Array.isArray(acceptKinds) ? acceptKinds : ['image']);
  const safeCap = Math.min(24, Math.max(1, Math.floor(Number(maxFiles) || 24)));
  const rootFolderId = assertValidDriveId(folderId);
  const folderName = await getDriveFolderName({
    accessToken,
    folderId: rootFolderId,
    fetchImpl
  });

  const folderQueue = [rootFolderId];
  const visitedFolders = new Set();
  const matchedMeta = [];
  const maxFoldersToScan = includeSubfolders ? 10 : 1;

  while (folderQueue.length > 0 && visitedFolders.size < maxFoldersToScan) {
    const currFolder = folderQueue.shift();
    if (!currFolder || visitedFolders.has(currFolder)) continue;
    visitedFolders.add(currFolder);

    let pageToken = '';
    do {
      const page = await listFolderRawChildren({
        accessToken,
        folderId: currFolder,
        pageToken,
        fetchImpl
      });
      for (const item of page.files) {
        const kind = classifyDriveFileKind(item.mimeType, item.name);
        if (kind === 'folder') {
          if (includeSubfolders && !visitedFolders.has(item.id)) {
            folderQueue.push(item.id);
          }
          continue;
        }
        if (allowedSet.has(kind)) {
          matchedMeta.push({
            id: item.id,
            name: String(item.name || `drive-file-${matchedMeta.length + 1}`),
            mimeType: inferDriveFileMimeType(item.mimeType, item.name),
            kind,
            declaredSize: item.size ? Number(item.size) : 0
          });
        }
      }
      pageToken = page.nextPageToken || '';
    } while (pageToken && matchedMeta.length < 200);
  }

  const totalMatchingFound = matchedMeta.length;
  const targetFiles = matchedMeta.slice(0, safeCap);
  const truncatedCount = Math.max(0, totalMatchingFound - targetFiles.length);

  const downloadedFiles = [];
  for (const meta of targetFiles) {
    if (meta.declaredSize > 12 * 1024 * 1024) {
      continue;
    }
    const content = await downloadDriveFileBase64({
      accessToken,
      fileId: meta.id,
      fetchImpl
    });
    downloadedFiles.push({
      id: meta.id,
      name: meta.name,
      mimeType: meta.mimeType,
      sizeBytes: content.sizeBytes,
      base64: content.base64
    });
  }

  return {
    folderId: rootFolderId,
    folderName,
    totalMatchingFound,
    truncatedCount,
    files: downloadedFiles
  };
}
