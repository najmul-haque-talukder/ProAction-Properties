const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { PassThrough } = require('node:stream');
const { createApp } = require('../server/index');
const { PIPELINE_STAGES } = require('../server/seedData');

function setupTestApp(options = {}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'proaction-test-'));
  const app = createApp({
    dbPath: path.join(tmpDir, 'test.db'),
    uploadDir: path.join(tmpDir, 'uploads'),
    seedDefaultAdmin: options.seedDefaultAdmin
  });

  async function request(method, urlPath, { headers = {}, body = null, token = null } = {}) {
    const socket = new PassThrough();
    socket.remoteAddress = '127.0.0.1';
    const req = new http.IncomingMessage(socket);
    req.method = method.toUpperCase();
    req.url = urlPath;

    const normalizedHeaders = {};
    for (const [k, v] of Object.entries(headers)) {
      normalizedHeaders[k.toLowerCase()] = v;
    }
    if (token && !normalizedHeaders.authorization) {
      normalizedHeaders.authorization = `Bearer ${token}`;
    }

    let payloadBuffer = Buffer.alloc(0);
    if (body instanceof FormData) {
      const tempReq = new Request('http://localhost' + urlPath, { method: 'POST', body });
      normalizedHeaders['content-type'] = tempReq.headers.get('content-type');
      payloadBuffer = Buffer.from(await tempReq.arrayBuffer());
      normalizedHeaders['content-length'] = String(payloadBuffer.length);
    } else if (body !== null && typeof body === 'object') {
      payloadBuffer = Buffer.from(JSON.stringify(body), 'utf8');
      normalizedHeaders['content-type'] = normalizedHeaders['content-type'] || 'application/json';
      normalizedHeaders['content-length'] = String(payloadBuffer.length);
    } else if (typeof body === 'string') {
      payloadBuffer = Buffer.from(body, 'utf8');
      normalizedHeaders['content-length'] = String(payloadBuffer.length);
    }

    req.headers = normalizedHeaders;

    return new Promise((resolve, reject) => {
      const res = new http.ServerResponse(req);
      const chunks = [];

      // Capture writes without attaching a socket so large static files never backpressure
      const origWrite = res.write.bind(res);
      const origEnd = res.end.bind(res);
      res.write = (chunk, encoding, cb) => {
        if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
        if (typeof encoding === 'function') encoding();
        else if (typeof cb === 'function') cb();
        return true;
      };
      res.end = (chunk, encoding, cb) => {
        if (chunk && typeof chunk !== 'function') {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
        }
        const raw = Buffer.concat(chunks);
        const text = raw.toString('utf8');
        let json = null;
        try {
          json = JSON.parse(text);
        } catch {
          json = null;
        }
        if (typeof chunk === 'function') chunk();
        else if (typeof encoding === 'function') encoding();
        else if (typeof cb === 'function') cb();
        resolve({ status: res.statusCode, headers: res.getHeaders(), text, json });
        return origEnd();
      };

      res.on('error', reject);
      app(req, res);

      process.nextTick(() => {
        if (payloadBuffer.length > 0) req.push(payloadBuffer);
        req.push(null);
      });
    });
  }

  return {
    request,
    close: () => {
      app.closeDb();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  };
}

test('Seeds default admin amtaylor80@gmail.com with zero dummy properties, requires auth, and supports login/user management/reset', async () => {
  const srv = setupTestApp();
  try {
    // 1. Fresh DB has default Admin seeded (needsBootstrap: false) & blocks unauthenticated API calls
    const status1 = (await srv.request('GET', '/api/auth/status')).json;
    assert.equal(status1.needsBootstrap, false);
    assert.equal(status1.authenticated, false);

    const unauthDash = await srv.request('GET', '/api/dashboard');
    assert.equal(unauthDash.status, 401);

    // 2. Default Admin logs in with amtaylor80@gmail.com / Amtaylor80@
    const adminLogin = await srv.request('POST', '/api/auth/login', {
      body: {
        email: 'amtaylor80@gmail.com',
        password: 'Amtaylor80@'
      }
    });
    assert.equal(adminLogin.status, 200);
    assert.equal(adminLogin.json.user.role, 'Admin');
    assert.equal(adminLogin.json.user.email, 'amtaylor80@gmail.com');
    const adminToken = adminLogin.json.token;

    // 3. Verify zero dummy properties exist
    const propsRes = await srv.request('GET', '/api/properties', { token: adminToken });
    assert.equal(propsRes.status, 200);
    assert.equal(propsRes.json.properties.length, 0);

    // 4. Subsequent public self-registration cannot become Admin
    const regTC = await srv.request('POST', '/api/auth/register', {
      body: {
        name: 'Coordinator User',
        email: 'tc@proaction.test',
        password: 'password123',
        role: 'Admin' // attempt escalation
      }
    });
    assert.equal(regTC.status, 201);
    assert.notEqual(regTC.json.user.role, 'Admin');
    assert.equal(regTC.json.user.role, 'Transaction Coordinator');

    // 5. Admin creates a Field Inspector & tests login/logout/password change
    const createInspector = await srv.request('POST', '/api/users', {
      token: adminToken,
      body: {
        name: 'Field Inspector',
        email: 'inspector@proaction.test',
        password: 'secret123',
        role: 'Field Inspector'
      }
    });
    assert.equal(createInspector.status, 201);
    assert.equal(createInspector.json.user.role, 'Field Inspector');

    const loginRes = await srv.request('POST', '/api/auth/login', {
      body: { email: 'inspector@proaction.test', password: 'secret123' }
    });
    assert.equal(loginRes.status, 200);
    const inspectorToken = loginRes.json.token;

    // 6. Logout invalidates token
    await srv.request('POST', '/api/auth/logout', { token: inspectorToken });
    const afterLogout = await srv.request('GET', '/api/auth/me', { token: inspectorToken });
    assert.equal(afterLogout.status, 401);

    // 7. Forgot password & reset password flow
    const loginAgain = await srv.request('POST', '/api/auth/login', {
      body: { email: 'inspector@proaction.test', password: 'secret123' }
    });
    const oldToken = loginAgain.json.token;

    const forgotRes = await srv.request('POST', '/api/auth/forgot-password', {
      body: { email: 'inspector@proaction.test' }
    });
    assert.equal(forgotRes.status, 200);
    assert.ok(forgotRes.json.resetCode);

    const badReset = await srv.request('POST', '/api/auth/reset-password', {
      body: { email: 'inspector@proaction.test', code: '000000', newPassword: 'newpassword99' }
    });
    assert.equal(badReset.status, 400);

    const goodReset = await srv.request('POST', '/api/auth/reset-password', {
      body: { email: 'inspector@proaction.test', code: forgotRes.json.resetCode, newPassword: 'newpassword99' }
    });
    assert.equal(goodReset.status, 200);

    // Old sessions are revoked after password reset
    const oldSessionCheck = await srv.request('GET', '/api/auth/me', { token: oldToken });
    assert.equal(oldSessionCheck.status, 401);

    // Old password fails, new password succeeds
    const failOldPw = await srv.request('POST', '/api/auth/login', {
      body: { email: 'inspector@proaction.test', password: 'secret123' }
    });
    assert.equal(failOldPw.status, 401);

    const okNewPw = await srv.request('POST', '/api/auth/login', {
      body: { email: 'inspector@proaction.test', password: 'newpassword99' }
    });
    assert.equal(okNewPw.status, 200);
  } finally {
    srv.close();
  }
});

test('12 stages & exact template checklist items match requirements', async () => {
  const srv = setupTestApp();
  try {
    const login = await srv.request('POST', '/api/auth/login', {
      body: { email: 'amtaylor80@gmail.com', password: 'Amtaylor80@' }
    });
    const token = login.json.token;

    const res = await srv.request('GET', '/api/templates', { token });
    assert.equal(res.status, 200);
    assert.equal(res.json.stages.length, 12);

    for (let i = 0; i < PIPELINE_STAGES.length; i += 1) {
      const expected = PIPELINE_STAGES[i];
      const actual = res.json.stages[i];
      assert.equal(actual.id, expected.id);
      assert.equal(actual.name, expected.name);
      assert.deepEqual(
        actual.items.map((x) => x.title),
        expected.checklist
      );
    }
  } finally {
    srv.close();
  }
});

test('Website intake creates property with checklists & custom items + reorder + audit stamps + preserved across stage moves', async () => {
  const srv = setupTestApp({ seedDefaultAdmin: false });
  try {
    const reg = await srv.request('POST', '/api/auth/register', {
      body: { name: 'Jordan Lee', email: 'jordan@test.com', password: 'password123' }
    });
    const token = reg.json.token;

    // 1. Public website intake (no auth required)
    const intakeRes = await srv.request('POST', '/api/leads/intake', {
      body: {
        address: '999 Palm Bay Rd',
        city: 'Miami',
        state: 'FL',
        zip: '33131',
        sellerName: 'Carlos Mendez',
        sellerPhone: '(305) 555-0100',
        referralSource: 'Website Short Sale Form'
      }
    });
    assert.equal(intakeRes.status, 201);
    const { propertyId } = intakeRes.json;

    // 2. Fetch property file & add custom checklist item in Stage 1
    let detail = (await srv.request('GET', `/api/properties/${propertyId}`, { token })).json;
    assert.equal(detail.property.current_stage_id, 1);
    assert.equal(detail.stages[0].progress.total, 4);

    const customRes = await srv.request('POST', `/api/properties/${propertyId}/checklists`, {
      token,
      body: {
        stageId: 1,
        title: 'Verify wholesaler JV agreement',
        assignedToId: reg.json.user.id,
        dueDate: '2026-12-15'
      }
    });
    assert.equal(customRes.status, 201);
    const { item: customItem } = customRes.json;

    // 3. Reorder checklist items
    const stage1Ids = detail.stages[0].items.map((x) => x.id);
    const reorderedIds = [customItem.id, ...stage1Ids];
    const reorderRes = await srv.request('POST', `/api/properties/${propertyId}/checklists/reorder`, {
      token,
      body: { orderedIds: reorderedIds }
    });
    assert.equal(reorderRes.status, 200);

    // 4. Complete task and verify authenticated user stamp
    const checkRes = await srv.request('PATCH', `/api/properties/${propertyId}/checklists/${customItem.id}`, {
      token,
      body: { isCompleted: true }
    });
    assert.equal(checkRes.status, 200);
    assert.equal(checkRes.json.item.is_completed, 1);
    assert.equal(checkRes.json.item.completed_by_name, 'Jordan Lee');
    assert.ok(checkRes.json.item.completed_at);

    // 5. Move property manually from Stage 1 to Stage 6 and confirm Stage 1 checklist stays saved
    const moveRes = await srv.request('POST', `/api/properties/${propertyId}/move-stage`, {
      token,
      body: { targetStageId: 6, reason: 'Fast-tracked seller already has docs' }
    });
    assert.equal(moveRes.status, 200);

    detail = (await srv.request('GET', `/api/properties/${propertyId}`, { token })).json;
    assert.equal(detail.property.current_stage_id, 6);
    assert.equal(detail.stages[0].progress.completed, 1);
    assert.equal(detail.stages[0].progress.total, 5);
    assert.equal(detail.stages[0].items[0].id, customItem.id);

    // 6. Export pipeline CSV
    const csvRes = await srv.request('GET', '/api/export/pipeline.csv', { token });
    assert.equal(csvRes.status, 200);
    assert.ok(csvRes.text.includes('999 Palm Bay Rd'));
  } finally {
    srv.close();
  }
});

test('Modifying stage template does NOT alter existing deals unless explicitly chosen', async () => {
  const srv = setupTestApp();
  try {
    const login = await srv.request('POST', '/api/auth/login', {
      body: { email: 'amtaylor80@gmail.com', password: 'Amtaylor80@' }
    });
    const token = login.json.token;

    const existingDeal = (await srv.request('POST', '/api/properties', {
      token,
      body: { address: '418 Existing St' }
    })).json.property;

    const beforeProp = (await srv.request('GET', `/api/properties/${existingDeal.id}`, { token })).json;
    const beforeStage2Count = beforeProp.stages[1].progress.total;

    const tplRes1 = await srv.request('POST', '/api/templates/2/items', {
      token,
      body: {
        title: 'Confirm HOA monthly dues',
        applyToExistingDeals: false
      }
    });
    assert.equal(tplRes1.status, 201);
    assert.equal(tplRes1.json.updatedDealsCount, 0);

    const midProp = (await srv.request('GET', `/api/properties/${existingDeal.id}`, { token })).json;
    assert.equal(midProp.stages[1].progress.total, beforeStage2Count);

    const newDeal = (await srv.request('POST', '/api/properties', {
      token,
      body: { address: '123 New Template St' }
    })).json.property;
    const newDealDetail = (await srv.request('GET', `/api/properties/${newDeal.id}`, { token })).json;
    assert.equal(newDealDetail.stages[1].progress.total, beforeStage2Count + 1);

    const syncRes = await srv.request('POST', '/api/templates/2/sync-existing', {
      token,
      body: { propertyIds: [existingDeal.id] }
    });
    assert.equal(syncRes.json.addedItems, 1);

    const afterProp = (await srv.request('GET', `/api/properties/${existingDeal.id}`, { token })).json;
    assert.equal(afterProp.stages[1].progress.total, beforeStage2Count + 1);
  } finally {
    srv.close();
  }
});

test('Document upload enforces role-based access restrictions, reminders, foreclosure postponement, GHL webhook, and static assets', async () => {
  const srv = setupTestApp();
  try {
    const adminLogin = await srv.request('POST', '/api/auth/login', {
      body: { email: 'amtaylor80@gmail.com', password: 'Amtaylor80@' }
    });
    const adminToken = adminLogin.json.token;

    await srv.request('POST', '/api/users', {
      token: adminToken,
      body: { name: 'Inspector', email: 'insp@test.com', password: 'password123', role: 'Field Inspector' }
    });
    const inspLogin = await srv.request('POST', '/api/auth/login', {
      body: { email: 'insp@test.com', password: 'password123' }
    });
    const inspToken = inspLogin.json.token;

    const prop = (await srv.request('POST', '/api/properties', {
      token: adminToken,
      body: { address: '700 Harbor Dr', foreclosureDate: '2026-12-10' }
    })).json.property;

    const fd = new FormData();
    fd.append('file', new Blob(['Confidential settlement terms'], { type: 'text/plain' }), 'approval.txt');
    fd.append('title', 'Confidential Lender Approval');
    fd.append('category', 'Lender Approvals');
    fd.append('accessLevel', 'admin_only');

    const upRes = await srv.request('POST', `/api/properties/${prop.id}/documents`, {
      token: adminToken,
      body: fd
    });
    assert.equal(upRes.status, 201);
    const { document: doc } = upRes.json;

    const deniedRes = await srv.request('GET', `/api/documents/${doc.id}/download`, { token: inspToken });
    assert.equal(deniedRes.status, 403);

    const allowedRes = await srv.request('GET', `/api/documents/${doc.id}/download`, { token: adminToken });
    assert.equal(allowedRes.status, 200);
    assert.equal(allowedRes.text, 'Confidential settlement terms');

    const ppRes = await srv.request('POST', `/api/properties/${prop.id}/foreclosure/postponement`, {
      token: adminToken,
      body: {
        newDate: '2027-02-15',
        verifiedBy: 'Marcus Vance',
        verificationSource: 'Lender Written Confirmation',
        confirmationNumber: 'PP-7788'
      }
    });
    assert.equal(ppRes.status, 201);

    const remRes = await srv.request('POST', `/api/properties/${prop.id}/reminders`, {
      token: adminToken,
      body: {
        title: 'Confirm title receipt of postponement',
        reminderType: 'Title / Closing',
        dueAt: '2026-12-20T14:00:00.000Z',
        assignedToId: adminLogin.json.user.id
      }
    });
    assert.equal(remRes.status, 201);

    const ghlRes = await srv.request('POST', '/api/ghl/webhook', {
      headers: { 'x-ghl-secret': 'proaction-ghl-secret' },
      body: {
        opportunityId: 'ghl-test-opp-1',
        contactId: 'ghl-test-cnt-1',
        property_address: '2020 Brickell Ave',
        full_name: 'Sofia Chen',
        stageName: 'Seller Contacted'
      }
    });
    assert.equal(ghlRes.status, 201);
    assert.equal(ghlRes.json.action, 'created');

    const ghlProp = (await srv.request('GET', `/api/properties/${ghlRes.json.propertyId}`, { token: adminToken })).json;
    assert.equal(ghlProp.property.current_stage_id, 2);

    const dash = (await srv.request('GET', '/api/dashboard', { token: adminToken })).json;
    assert.equal(dash.stageCounts.length, 12);
    assert.equal(dash.teamAccountability.length, 2);

    // Verify public pages and local Flaticon UIcons CSS
    const htmlRes = await srv.request('GET', '/');
    assert.equal(htmlRes.status, 200);
    assert.ok(htmlRes.text.includes('/vendor/flaticon/css/regular/rounded.css'));
    assert.ok(htmlRes.text.includes('openForgotPwBtn'));
    assert.ok(htmlRes.text.includes('data-toggle-pw'));

    const leadFormRes = await srv.request('GET', '/lead-form.html');
    assert.equal(leadFormRes.status, 200);
    assert.ok(leadFormRes.text.includes('Short-Sale Property Intake Portal'));

    const flaticonReg = await srv.request('GET', '/vendor/flaticon/css/regular/rounded.css');
    assert.equal(flaticonReg.status, 200);
    assert.ok(flaticonReg.text.includes('uicons-regular-rounded'));
  } finally {
    srv.close();
  }
});
