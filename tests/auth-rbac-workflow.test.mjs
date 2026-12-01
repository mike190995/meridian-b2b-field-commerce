import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createMeridianApiMiddleware } from '../server/api-middleware.mjs';
import { hashPassword, verifyPassword } from '../server/auth-rbac.mjs';

function makeIsolatedTestEnv(t) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meridian-rbac-test-'));
  t.after(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
  return createMeridianApiMiddleware({
    dbPath: path.join(tmpDir, 'test-db.json'),
    skipCloudSync: true,
    allowResetInTest: true
  });
}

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

test('Auth: verify password hash and authentication for all 3 seeded accounts with mike32550964', async (t) => {
  const api = makeIsolatedTestEnv(t);

  // 1. Super Admin login
  const saRes = await invokeApi(api, 'POST', '/api/v1/auth/login', {
    email: 'hello@senmizu.com',
    password: 'mike32550964'
  });
  assert.equal(saRes.statusCode, 200);
  assert.equal(saRes.json.ok, true);
  assert.equal(saRes.json.user.role, 'SUPER_ADMIN');
  assert.equal(saRes.json.user.email, 'hello@senmizu.com');
  assert.ok(saRes.json.token, 'Super admin must receive a signed session token');

  // 2. Admin login
  const adminRes = await invokeApi(api, 'POST', '/api/v1/auth/login', {
    email: 'mike190995@gmail.com',
    password: 'mike32550964'
  });
  assert.equal(adminRes.statusCode, 200);
  assert.equal(adminRes.json.ok, true);
  assert.equal(adminRes.json.user.role, 'ADMIN');
  assert.equal(adminRes.json.user.email, 'mike190995@gmail.com');
  assert.ok(adminRes.json.token, 'Admin must receive a signed session token');

  // 3. Sales Rep login
  const repRes = await invokeApi(api, 'POST', '/api/v1/auth/login', {
    email: 'mikerongordon@gmail.com',
    password: 'mike32550964'
  });
  assert.equal(repRes.statusCode, 200);
  assert.equal(repRes.json.ok, true);
  assert.equal(repRes.json.user.role, 'SALES_REP');
  assert.equal(repRes.json.user.email, 'mikerongordon@gmail.com');
  assert.ok(repRes.json.token, 'Sales Rep must receive a signed session token');

  // 4. Invalid password rejection
  const badPassRes = await invokeApi(api, 'POST', '/api/v1/auth/login', {
    email: 'hello@senmizu.com',
    password: 'wrong_password_attempt'
  });
  assert.equal(badPassRes.statusCode, 401);
  assert.equal(badPassRes.json.ok, false);
});

test('RBAC Data Isolation: Zero cross-contamination between Sales Rep, Admin, and Super Admin in bootstrap', async (t) => {
  const api = makeIsolatedTestEnv(t);

  // Obtain tokens
  const repLogin = await invokeApi(api, 'POST', '/api/v1/auth/login', {
    email: 'mikerongordon@gmail.com',
    password: 'mike32550964'
  });
  const adminLogin = await invokeApi(api, 'POST', '/api/v1/auth/login', {
    email: 'mike190995@gmail.com',
    password: 'mike32550964'
  });
  const saLogin = await invokeApi(api, 'POST', '/api/v1/auth/login', {
    email: 'hello@senmizu.com',
    password: 'mike32550964'
  });

  const repToken = repLogin.json.token;
  const adminToken = adminLogin.json.token;
  const saToken = saLogin.json.token;

  // 1. Sales Rep Bootstrap Inspection
  const repBootstrap = await invokeApi(api, 'GET', '/api/v1/bootstrap', null, {
    authorization: `Bearer ${repToken}`
  });
  assert.equal(repBootstrap.statusCode, 200);
  const repData = repBootstrap.json.data;
  assert.equal(repData.viewerRole, 'SALES_REP');
  assert.equal(repData.organization.quickbooksMode, 'HIDDEN_FOR_SALES_REP');

  // CRITICAL RBAC CHECK: costPriceTtd must be strictly stripped from all product objects
  for (const prod of repData.products) {
    assert.equal(prod.costPriceTtd, undefined, `Sales rep must never see wholesale cost price on ${prod.sku}`);
  }
  // Admin-only arrays must be empty
  assert.equal(repData.quickbooksSyncLog.length, 0);
  assert.equal(repData.stagedSpecItems.length, 0);
  assert.equal(repData.signupRequests.length, 0);
  assert.equal(repData.users.length, 0);
  assert.equal(repData.organizations.length, 0);
  assert.equal(repData.platformAuditLog.length, 0);

  // 2. Admin Bootstrap Inspection
  const adminBootstrap = await invokeApi(api, 'GET', '/api/v1/bootstrap', null, {
    authorization: `Bearer ${adminToken}`
  });
  assert.equal(adminBootstrap.statusCode, 200);
  const adminData = adminBootstrap.json.data;
  assert.equal(adminData.viewerRole, 'ADMIN');
  // Admin sees costPriceTtd for margins
  const hasCost = adminData.products.some((p) => typeof p.costPriceTtd === 'number');
  assert.ok(hasCost, 'Admin must see wholesale cost prices for accounting');
  assert.ok(adminData.quickbooksSyncLog.length > 0, 'Admin must see QuickBooks sync logs');
  // Super Admin sign-up queue & cross-tenant orgs must be empty for Admin
  assert.equal(adminData.signupRequests.length, 0, 'Tenant Admin cannot see Super Admin sign-up queue');
  assert.equal(adminData.organizations.length, 0);
  assert.equal(adminData.platformAuditLog.length, 0);

  // 3. Super Admin Bootstrap Inspection
  const saBootstrap = await invokeApi(api, 'GET', '/api/v1/bootstrap', null, {
    authorization: `Bearer ${saToken}`
  });
  assert.equal(saBootstrap.statusCode, 200);
  const saData = saBootstrap.json.data;
  assert.equal(saData.viewerRole, 'SUPER_ADMIN');
  assert.ok(saData.signupRequests.length >= 1, 'Super Admin must see pending sign-up requests');
  assert.ok(saData.users.length >= 3, 'Super Admin must see all platform user accounts');
  assert.ok(saData.organizations.length >= 1, 'Super Admin must see tenant organizations');
  assert.ok(saData.platformAuditLog.length >= 1, 'Super Admin must see immutable security audit trail');
});

test('Checkout Flow & Push Notification: Sales Rep checkout dispatches push notification to same-org Admin', async (t) => {
  const api = makeIsolatedTestEnv(t);

  // Reset to clean state
  await invokeApi(api, 'POST', '/api/v1/reset', {});

  // Login as Sales Rep
  const repLogin = await invokeApi(api, 'POST', '/api/v1/auth/login', {
    email: 'mikerongordon@gmail.com',
    password: 'mike32550964'
  });
  const repToken = repLogin.json.token;

  // Sales Rep executes order checkout
  const orderRes = await invokeApi(
    api,
    'POST',
    '/api/v1/orders/split',
    {
      customerId: 'cust_bess_hardware',
      currency: 'TTD',
      idempotencyKey: '7fa00000-0000-7000-8000-000000000001',
      paymentMethod: 'CASH_ON_HANDOVER',
      customerSignatureName: 'Devon Bess',
      lines: [
        {
          id: 'test-line-rep-checkout',
          sku: 'FAN-10W',
          title: '10" BreezePro Desk Fan',
          color: 'Arctic White',
          uom: 'UNIT',
          qty: 2,
          casePackQty: 6,
          unitPriceBaseTtd: 165,
          holdForCustomer: false,
          requestedWorkflow: 'WF1_ON_HAND_IMMEDIATE'
        }
      ]
    },
    { authorization: `Bearer ${repToken}` }
  );

  assert.equal(orderRes.statusCode, 200);
  assert.ok(orderRes.json.createdDocuments.onHandReceipt);

  // Login as Admin in the same organization (org_carib_trade_tt)
  const adminLogin = await invokeApi(api, 'POST', '/api/v1/auth/login', {
    email: 'mike190995@gmail.com',
    password: 'mike32550964'
  });
  const adminToken = adminLogin.json.token;

  // Retrieve notifications for Admin
  const notifRes = await invokeApi(api, 'GET', '/api/v1/notifications', null, {
    authorization: `Bearer ${adminToken}`
  });
  assert.equal(notifRes.statusCode, 200);
  const notifications = notifRes.json.notifications;
  assert.ok(notifications.length >= 1);

  // The latest notification should be the order submitted by Sales Rep
  const orderNotif = notifications.find(
    (n) => n.type === 'ORDER_CHECKOUT_SUBMITTED' && n.targetRole === 'ADMIN'
  );
  assert.ok(orderNotif, 'Admin must receive push notification on Sales Rep order checkout');
  assert.equal(orderNotif.orgId, 'org_carib_trade_tt');
  assert.ok(orderNotif.body.includes('Mikeron Gordon'));

  // Admin marks notification as read
  const markReadRes = await invokeApi(
    api,
    'POST',
    '/api/v1/notifications/read',
    { notificationId: orderNotif.id },
    { authorization: `Bearer ${adminToken}` }
  );
  assert.equal(markReadRes.statusCode, 200);
  assert.equal(markReadRes.json.ok, true);

  // Check read status
  const afterReadRes = await invokeApi(api, 'GET', '/api/v1/notifications', null, {
    authorization: `Bearer ${adminToken}`
  });
  const updatedNotif = afterReadRes.json.notifications.find((n) => n.id === orderNotif.id);
  assert.ok(updatedNotif.readBy.includes('usr_admin_caribtrade'));
});

test('Super Admin Sign-Up Approval & Denial workflow with role-based access control', async (t) => {
  const api = makeIsolatedTestEnv(t);

  // Login as Super Admin
  const saLogin = await invokeApi(api, 'POST', '/api/v1/auth/login', {
    email: 'hello@senmizu.com',
    password: 'mike32550964'
  });
  const saToken = saLogin.json.token;

  // 1. Super Admin ACCEPTS SIGNUP-101 (Tariq Mohammed)
  const acceptRes = await invokeApi(
    api,
    'POST',
    '/api/v1/super-admin/signups/decision',
    {
      signupId: 'SIGNUP-101',
      action: 'ACCEPT',
      assignedRole: 'SALES_REP',
      reason: 'Approved South Corridor Field Representative credential'
    },
    { authorization: `Bearer ${saToken}` }
  );
  assert.equal(acceptRes.statusCode, 200);
  assert.equal(acceptRes.json.ok, true);
  assert.equal(acceptRes.json.signup.status, 'APPROVED');

  // Verify Tariq can now log in
  const tariqLogin = await invokeApi(api, 'POST', '/api/v1/auth/login', {
    email: 'tariq.m@caribtrade.tt',
    password: 'mike32550964'
  });
  assert.equal(tariqLogin.statusCode, 200);
  assert.equal(tariqLogin.json.user.role, 'SALES_REP');

  // 2. Super Admin DENIES SIGNUP-102 (Alicia Persaud)
  const denyRes = await invokeApi(
    api,
    'POST',
    '/api/v1/super-admin/signups/decision',
    {
      signupId: 'SIGNUP-102',
      action: 'DENY',
      reason: 'Incomplete tax registration and duplicate org identifier'
    },
    { authorization: `Bearer ${saToken}` }
  );
  assert.equal(denyRes.statusCode, 200);
  assert.equal(denyRes.json.ok, true);
  assert.equal(denyRes.json.signup.status, 'DENIED');

  // 3. Security: Sales Rep or Admin trying to access Super Admin endpoint must be rejected with 403
  const repLogin = await invokeApi(api, 'POST', '/api/v1/auth/login', {
    email: 'mikerongordon@gmail.com',
    password: 'mike32550964'
  });
  const unauthorizedRes = await invokeApi(
    api,
    'POST',
    '/api/v1/super-admin/signups/decision',
    {
      signupId: 'SIGNUP-102',
      action: 'ACCEPT'
    },
    { authorization: `Bearer ${repLogin.json.token}` }
  );
  assert.equal(unauthorizedRes.statusCode, 403);
});

test('Super Admin Account Suspension toggles active state and prevents suspended logins', async (t) => {
  const api = makeIsolatedTestEnv(t);

  const saLogin = await invokeApi(api, 'POST', '/api/v1/auth/login', {
    email: 'hello@senmizu.com',
    password: 'mike32550964'
  });
  const saToken = saLogin.json.token;

  // Super Admin suspends the Sales Rep account
  const suspendRes = await invokeApi(
    api,
    'POST',
    '/api/v1/super-admin/users/status',
    {
      userId: 'usr_sales_rep_caribtrade',
      status: 'SUSPENDED',
      reason: 'Annual policy audit hold'
    },
    { authorization: `Bearer ${saToken}` }
  );
  assert.equal(suspendRes.statusCode, 200);
  assert.equal(suspendRes.json.user.status, 'SUSPENDED');

  // Sales rep cannot log in while suspended
  const repLoginAttempt = await invokeApi(api, 'POST', '/api/v1/auth/login', {
    email: 'mikerongordon@gmail.com',
    password: 'mike32550964'
  });
  assert.equal(repLoginAttempt.statusCode, 403);
  assert.ok(repLoginAttempt.json.error.includes('suspended'));

  // Super Admin reactivates the account
  const reactivateRes = await invokeApi(
    api,
    'POST',
    '/api/v1/super-admin/users/status',
    {
      userId: 'usr_sales_rep_caribtrade',
      status: 'ACTIVE'
    },
    { authorization: `Bearer ${saToken}` }
  );
  assert.equal(reactivateRes.statusCode, 200);
  assert.equal(reactivateRes.json.user.status, 'ACTIVE');

  // Sales rep can log in again
  const repLoginSuccess = await invokeApi(api, 'POST', '/api/v1/auth/login', {
    email: 'mikerongordon@gmail.com',
    password: 'mike32550964'
  });
  assert.equal(repLoginSuccess.statusCode, 200);
  assert.equal(repLoginSuccess.json.ok, true);

  // Reset database at the end
  await invokeApi(api, 'POST', '/api/v1/reset', {});
});

test('Play Policy Account Deletion: safeguards reviewer seed accounts and permanently purges self-registered accounts', async (t) => {
  const api = makeIsolatedTestEnv(t);
  await invokeApi(api, 'POST', '/api/v1/reset', {});

  // 1. Provisioned reviewer account (mikerongordon@gmail.com) is protected from accidental wipe
  const repLogin = await invokeApi(api, 'POST', '/api/v1/auth/login', {
    email: 'mikerongordon@gmail.com',
    password: 'mike32550964'
  });
  const protectedDel = await invokeApi(
    api,
    'POST',
    '/api/v1/auth/delete-account',
    {},
    { authorization: `Bearer ${repLogin.json.token}` }
  );
  assert.equal(protectedDel.statusCode, 403);

  // 2. Approve SIGNUP-101 (tariq.m@caribtrade.tt), log in, and permanently delete account
  const saLogin = await invokeApi(api, 'POST', '/api/v1/auth/login', {
    email: 'hello@senmizu.com',
    password: 'mike32550964'
  });
  await invokeApi(
    api,
    'POST',
    '/api/v1/super-admin/signups/decision',
    {
      signupId: 'SIGNUP-101',
      action: 'ACCEPT',
      assignedRole: 'SALES_REP'
    },
    { authorization: `Bearer ${saLogin.json.token}` }
  );

  const tariqLogin = await invokeApi(api, 'POST', '/api/v1/auth/login', {
    email: 'tariq.m@caribtrade.tt',
    password: 'mike32550964'
  });
  assert.equal(tariqLogin.statusCode, 200);

  const delRes = await invokeApi(
    api,
    'POST',
    '/api/v1/auth/delete-account',
    {},
    { authorization: `Bearer ${tariqLogin.json.token}` }
  );
  assert.equal(delRes.statusCode, 200);
  assert.equal(delRes.json.deletedEmail, 'tariq.m@caribtrade.tt');

  // Verify deleted user can no longer log in (true backend purge, not partial client logout)
  const postDelLogin = await invokeApi(api, 'POST', '/api/v1/auth/login', {
    email: 'tariq.m@caribtrade.tt',
    password: 'mike32550964'
  });
  assert.equal(postDelLogin.statusCode, 401);

  await invokeApi(api, 'POST', '/api/v1/reset', {});
});
