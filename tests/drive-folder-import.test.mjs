import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createMeridianApiMiddleware } from '../server/api-middleware.mjs';
import {
  classifyDriveFileKind,
  inferDriveFileMimeType
} from '../server/google-drive.mjs';

function invokeApi(middleware, method, url, body = null, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = new EventEmitter();
    req.method = method;
    req.url = url;
    req.headers = {
      host: 'localhost:5173',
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
        const raw = typeof payload === 'string' ? payload : Buffer.from(payload || '').toString('utf8');
        const ctype = String(this.headers['Content-Type'] || this.headers['content-type'] || '');
        if (ctype.includes('text/html')) {
          resolve({ statusCode: this.statusCode, html: raw, json: null });
          return;
        }
        try {
          resolve({
            statusCode: this.statusCode,
            json: raw ? JSON.parse(raw) : null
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
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meridian-drive-test-'));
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
  return { api, tmpDir, dbPath };
}

async function loginAs(api, email) {
  const res = await invokeApi(api, 'POST', '/api/v1/auth/login', {
    email,
    password: 'mike32550964'
  });
  assert.equal(res.statusCode, 200);
  return res.json.token;
}

test('Google Drive mime classification handles generic octet-stream and missing MIME extensions cleanly', () => {
  assert.equal(classifyDriveFileKind('application/octet-stream', 'FAN-10W.JPG'), 'image');
  assert.equal(classifyDriveFileKind('', 'warehouse-photo.heic'), 'image');
  assert.equal(classifyDriveFileKind('application/octet-stream', 'Supplier_Bill.PDF'), 'pdf');
  assert.equal(classifyDriveFileKind('', 'voice_note.m4a'), 'audio');
  assert.equal(classifyDriveFileKind('application/vnd.google-apps.folder', 'Catalog'), 'folder');
  assert.equal(classifyDriveFileKind('video/mp4', 'demo.mp4'), 'other');

  assert.equal(inferDriveFileMimeType('application/octet-stream', 'FAN-10W.png'), 'image/png');
  assert.equal(inferDriveFileMimeType('', 'PVC-ELB-20.webp'), 'image/webp');
  assert.equal(inferDriveFileMimeType('application/octet-stream', 'invoice.pdf'), 'application/pdf');
});

test('Google Drive endpoints fail closed with 503 DRIVE_NOT_CONFIGURED when OAuth credentials are unset', async (t) => {
  const { api } = makeIsolatedEnv(t, {
    enforceStrictAuth: true,
    driveClientId: '',
    driveClientSecret: ''
  });
  const adminToken = await loginAs(api, 'mike190995@gmail.com');

  const statusRes = await invokeApi(api, 'GET', '/api/v1/drive/status', null, {
    authorization: `Bearer ${adminToken}`
  });
  assert.equal(statusRes.statusCode, 200);
  assert.equal(statusRes.json.configured, false);
  assert.equal(statusRes.json.connected, false);

  const authUrlRes = await invokeApi(
    api,
    'POST',
    '/api/v1/drive/auth-url',
    { platform: 'android' },
    { authorization: `Bearer ${adminToken}` }
  );
  assert.equal(authUrlRes.statusCode, 503);
  assert.equal(authUrlRes.json.code, 'DRIVE_NOT_CONFIGURED');

  const filesRes = await invokeApi(api, 'GET', '/api/v1/drive/files?folderId=root', null, {
    authorization: `Bearer ${adminToken}`
  });
  assert.equal(filesRes.statusCode, 503);
  assert.equal(filesRes.json.code, 'DRIVE_NOT_CONFIGURED');
});

test('Google Drive OAuth2 state binding, per-(orgId,userId) token isolation, folder listing, refresh & import-folder work deterministically', async (t) => {
  let tokenRefreshCount = 0;

  const mockFetch = async (url, init = {}) => {
    const parsed = new URL(String(url));

    // OAuth code exchange & refresh
    if (parsed.hostname === 'oauth2.googleapis.com' && parsed.pathname === '/token') {
      const bodyStr = String(init.body || '');
      if (bodyStr.includes('grant_type=refresh_token')) {
        tokenRefreshCount += 1;
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              access_token: 'access_refreshed_tok',
              expires_in: 3600
            };
          }
        };
      }
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            access_token: 'access_initial_tok',
            refresh_token: 'refresh_tok_org_a',
            expires_in: 1 // expires immediately (<60s window => forces refresh on next call)
          };
        }
      };
    }

    if (parsed.hostname === 'www.googleapis.com' && parsed.pathname === '/oauth2/v2/userinfo') {
      return {
        ok: true,
        status: 200,
        async json() {
          return { email: 'mike190995@gmail.com' };
        }
      };
    }

    // Drive v3 metadata & listing & alt=media download
    if (parsed.hostname === 'www.googleapis.com' && parsed.pathname.startsWith('/drive/v3/files')) {
      const alt = parsed.searchParams.get('alt');
      if (alt === 'media') {
        const id = parsed.pathname.split('/').pop();
        const bytes = Buffer.from(`fake-image-payload-${id}`, 'utf8');
        return {
          ok: true,
          status: 200,
          async arrayBuffer() {
            return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
          }
        };
      }

      // Single folder metadata request
      if (parsed.pathname !== '/drive/v3/files') {
        const folderId = parsed.pathname.split('/').pop();
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              id: folderId,
              name: folderId === 'fld_catalog' ? 'Catalog Photos' : 'Subfolder Shelf A',
              mimeType: 'application/vnd.google-apps.folder'
            };
          }
        };
      }

      // Children listing query
      const q = parsed.searchParams.get('q') || '';
      if (q.includes("'fld_catalog' in parents")) {
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              files: [
                {
                  id: 'fld_sub_shelf',
                  name: 'Shelf A',
                  mimeType: 'application/vnd.google-apps.folder'
                },
                {
                  id: 'file_fan_jpg',
                  name: 'FAN-10W.jpg',
                  mimeType: 'application/octet-stream', // tests Android/Drive generic MIME fallback
                  size: '1024'
                },
                {
                  id: 'file_pvc_webp',
                  name: 'PVC-ELB-20.webp',
                  mimeType: 'image/webp',
                  size: '2048'
                },
                {
                  id: 'file_ignored_doc',
                  name: 'Notes.docx',
                  mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                  size: '512'
                }
              ]
            };
          }
        };
      }

      if (q.includes("'fld_sub_shelf' in parents")) {
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              files: [
                {
                  id: 'file_led_png',
                  name: 'LED-FLD-200.png',
                  mimeType: 'image/png',
                  size: '1500'
                }
              ]
            };
          }
        };
      }

      // Root listing
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            files: [
              {
                id: 'fld_catalog',
                name: 'Catalog Photos',
                mimeType: 'application/vnd.google-apps.folder'
              },
              {
                id: 'file_root_photo',
                name: 'WarehouseHero.jpg',
                mimeType: 'image/jpeg',
                size: '900'
              }
            ]
          };
        }
      };
    }

    throw new Error(`Unexpected external fetch URL in Drive test: ${url}`);
  };

  const { api } = makeIsolatedEnv(t, {
    enforceStrictAuth: true,
    driveClientId: 'test-drive-client-id',
    driveClientSecret: 'test-drive-client-secret',
    driveRedirectUri: 'http://localhost:5173/api/v1/drive/oauth-callback',
    fetchImpl: mockFetch
  });

  const saToken = await loginAs(api, 'hello@senmizu.com');
  const orgAAdminToken = await loginAs(api, 'mike190995@gmail.com');
  const orgARepToken = await loginAs(api, 'mikerongordon@gmail.com');

  // Provision Org B user for cross-tenant token/session isolation check
  const signupB = await invokeApi(api, 'POST', '/api/v1/auth/signup', {
    name: 'Org B Admin',
    email: 'admin@demerara.gy',
    password: 'mike32550964',
    requestedRole: 'ADMIN',
    orgId: 'org_demerara_gy',
    organizationName: 'Demerara Wholesale Ltd.',
    acceptedPrivacyPolicy: true
  });
  await invokeApi(
    api,
    'POST',
    '/api/v1/super-admin/signups/decision',
    { signupId: signupB.json.signupRequest.id, action: 'ACCEPT', assignedRole: 'ADMIN' },
    { authorization: `Bearer ${saToken}` }
  );
  const orgBAdminToken = await loginAs(api, 'admin@demerara.gy');

  // 1. Org A Admin initiates Drive OAuth URL
  const authUrlRes = await invokeApi(
    api,
    'POST',
    '/api/v1/drive/auth-url',
    { platform: 'android' },
    { authorization: `Bearer ${orgAAdminToken}` }
  );
  assert.equal(authUrlRes.statusCode, 200);
  const authUrl = new URL(authUrlRes.json.authUrl);
  assert.ok(authUrl.searchParams.get('scope').includes('drive.readonly'));
  const stateParam = authUrl.searchParams.get('state');
  const sessionKey = authUrlRes.json.sessionKey;

  // 2. Tampered OAuth state must fail closed with 403
  const tamperedCb = await invokeApi(
    api,
    'GET',
    `/api/v1/drive/oauth-callback?code=fake_code&state=${encodeURIComponent(stateParam + 'tamper')}`
  );
  assert.equal(tamperedCb.statusCode, 403);
  assert.equal(tamperedCb.json.code, 'INVALID_OAUTH_STATE');

  // 3. Cross-org poll attempt by Org B Admin must fail with 403
  const crossPoll = await invokeApi(
    api,
    'GET',
    `/api/v1/drive/poll?sessionKey=${encodeURIComponent(sessionKey)}`,
    null,
    { authorization: `Bearer ${orgBAdminToken}` }
  );
  assert.equal(crossPoll.statusCode, 403);
  assert.equal(crossPoll.json.code, 'FORBIDDEN_CROSS_ORG');

  // 4. Valid OAuth callback connects Drive for Org A Admin and emits Android deep link HTML
  const validCb = await invokeApi(
    api,
    'GET',
    `/api/v1/drive/oauth-callback?code=auth_code_123&state=${encodeURIComponent(stateParam)}`
  );
  assert.equal(validCb.statusCode, 200);
  assert.ok(validCb.html.includes('com.senmizu.meridian://drive-auth?status=connected'));

  const pollConnected = await invokeApi(
    api,
    'GET',
    `/api/v1/drive/poll?sessionKey=${encodeURIComponent(sessionKey)}`,
    null,
    { authorization: `Bearer ${orgAAdminToken}` }
  );
  assert.equal(pollConnected.statusCode, 200);
  assert.equal(pollConnected.json.status, 'CONNECTED');
  assert.equal(pollConnected.json.email, 'mike190995@gmail.com');

  // 5. Token isolation: neither Org A Sales Rep nor Org B Admin sees Org A Admin's Drive token; bootstrap never leaks tokens
  const repStatus = await invokeApi(api, 'GET', '/api/v1/drive/status', null, {
    authorization: `Bearer ${orgARepToken}`
  });
  assert.equal(repStatus.json.connected, false);

  const orgBStatus = await invokeApi(api, 'GET', '/api/v1/drive/status', null, {
    authorization: `Bearer ${orgBAdminToken}`
  });
  assert.equal(orgBStatus.json.connected, false);

  const adminBoot = await invokeApi(api, 'GET', '/api/v1/bootstrap', null, {
    authorization: `Bearer ${orgAAdminToken}`
  });
  assert.equal(adminBoot.json.data.driveTokensByUserOrg, undefined);
  assert.equal(adminBoot.json.data.driveOAuthSessions, undefined);
  assert.equal(adminBoot.json.data.driveConfigured, true);

  // 6. Invalid Drive folderId rejected with 400
  const badFolder = await invokeApi(api, 'GET', '/api/v1/drive/files?folderId=../secret', null, {
    authorization: `Bearer ${orgAAdminToken}`
  });
  assert.equal(badFolder.statusCode, 400);
  assert.equal(badFolder.json.code, 'INVALID_DRIVE_ID');

  // 7. Listing fld_catalog auto-refreshes expired token, includes subfolder & octet-stream image, skips Notes.docx
  const listRes = await invokeApi(
    api,
    'GET',
    '/api/v1/drive/files?folderId=fld_catalog&kinds=image',
    null,
    { authorization: `Bearer ${orgAAdminToken}` }
  );
  assert.equal(listRes.statusCode, 200);
  assert.equal(tokenRefreshCount, 1);
  assert.equal(listRes.json.folderName, 'Catalog Photos');
  assert.deepEqual(
    listRes.json.entries.map((e) => e.name),
    ['Shelf A', 'FAN-10W.jpg', 'PVC-ELB-20.webp']
  );

  // 8. Import entire folder recursively with maxFiles=2 caps output & computes truncatedCount
  const importRes = await invokeApi(
    api,
    'POST',
    '/api/v1/drive/import-folder',
    {
      folderId: 'fld_catalog',
      acceptKinds: ['image'],
      includeSubfolders: true,
      maxFiles: 2
    },
    { authorization: `Bearer ${orgAAdminToken}` }
  );
  assert.equal(importRes.statusCode, 200);
  assert.equal(importRes.json.folderName, 'Catalog Photos');
  assert.equal(importRes.json.totalMatchingFound, 3);
  assert.equal(importRes.json.truncatedCount, 1);
  assert.equal(importRes.json.files.length, 2);
  assert.equal(importRes.json.files[0].name, 'FAN-10W.jpg');
  assert.equal(importRes.json.files[0].mimeType, 'image/jpeg');
  assert.equal(
    Buffer.from(importRes.json.files[0].base64, 'base64').toString('utf8'),
    'fake-image-payload-file_fan_jpg'
  );

  // 9. Disconnect revokes token cleanly
  const discRes = await invokeApi(api, 'POST', '/api/v1/drive/disconnect', {}, {
    authorization: `Bearer ${orgAAdminToken}`
  });
  assert.equal(discRes.statusCode, 200);
  assert.equal(discRes.json.connected, false);
});
