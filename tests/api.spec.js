const { test, expect } = require('@playwright/test');

let empToken = '';
let mgrToken = '';
let empUserId = 0;
let createdLeaveId = 0;

function offsetDate(deltaDays) {
  const bkkMs = Date.now() + 7 * 60 * 60 * 1000;
  const d = new Date(bkkMs);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

test.describe.serial('LeaveFlow REST API — Auth, Business Logic, RBAC & SQL QA', () => {
  test('API-01: GET /api/health returns 200 OK', async ({ request }) => {
    const res = await request.get('/api/health');
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body.status).toBe('ok');
  });

  test('API-02: POST /api/auth/login with missing credentials returns 400', async ({ request }) => {
    const res = await request.post('/api/auth/login', { data: { email: '' } });
    expect(res.status()).toBe(400);
  });

  test('API-03: POST /api/auth/login with wrong password returns 401', async ({ request }) => {
    const res = await request.post('/api/auth/login', {
      data: { email: 'employee@leaveflow.local', password: 'wrong-password' }
    });
    expect(res.status()).toBe(401);
  });

  test('API-04: POST /api/auth/login succeeds for Employee and Manager with JWT + balance', async ({ request }) => {
    const empRes = await request.post('/api/auth/login', {
      data: { email: 'employee@leaveflow.local', password: 'emp1234' }
    });
    expect(empRes.status()).toBe(200);
    const empBody = await empRes.json();
    expect(empBody.token).toBeTruthy();
    expect(empBody.user.role).toBe('employee');
    expect(empBody.balance.annual.remaining).toBe(8); // 10 quota - 2 seeded approved days
    empToken = empBody.token;
    empUserId = empBody.user.id;

    const mgrRes = await request.post('/api/auth/login', {
      data: { email: 'manager@leaveflow.local', password: 'mgr1234' }
    });
    expect(mgrRes.status()).toBe(200);
    const mgrBody = await mgrRes.json();
    expect(mgrBody.token).toBeTruthy();
    expect(mgrBody.user.role).toBe('manager');
    mgrToken = mgrBody.token;
  });

  test('API-05: GET /api/auth/me without Bearer token returns 401', async ({ request }) => {
    const res = await request.get('/api/auth/me');
    expect(res.status()).toBe(401);
  });

  test('API-06: GET /api/leaves as Employee returns only own leave records', async ({ request }) => {
    const res = await request.get('/api/leaves', {
      headers: { Authorization: `Bearer ${empToken}` }
    });
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body.count).toBeGreaterThan(0);
    for (const item of body.data) {
      expect(item.user_id).toBe(empUserId);
    }
  });

  test('API-07: GET /api/leaves as Manager returns all team leave records', async ({ request }) => {
    const res = await request.get('/api/leaves', {
      headers: { Authorization: `Bearer ${mgrToken}` }
    });
    expect(res.status()).toBe(200);
    const body = await res.json();
    const distinctUsers = new Set(body.data.map((r) => r.user_id));
    expect(distinctUsers.size).toBeGreaterThan(1);
  });

  test('API-08: POST /api/leaves rejects end_date earlier than start_date (400)', async ({ request }) => {
    const res = await request.post('/api/leaves', {
      headers: { Authorization: `Bearer ${empToken}` },
      data: {
        leave_type: 'annual',
        start_date: offsetDate(20),
        end_date: offsetDate(18),
        reason: 'Invalid date range test'
      }
    });
    expect(res.status()).toBe(400);
  });

  test('API-09: POST /api/leaves rejects request exceeding remaining quota (400)', async ({ request }) => {
    const res = await request.post('/api/leaves', {
      headers: { Authorization: `Bearer ${empToken}` },
      data: {
        leave_type: 'personal',
        start_date: offsetDate(30),
        end_date: offsetDate(44), // 15 days > 6 personal quota
        reason: 'Exceeds quota negative test'
      }
    });
    expect(res.status()).toBe(400);
    const body = await res.json();
    expect(body.error).toContain('Insufficient personal leave balance');
  });

  test('API-10: POST /api/leaves creates valid leave (201) and updates SQL balance', async ({ request }) => {
    const res = await request.post('/api/leaves', {
      headers: { Authorization: `Bearer ${empToken}` },
      data: {
        leave_type: 'annual',
        start_date: offsetDate(10),
        end_date: offsetDate(12),
        reason: 'เดินทางไปเยี่ยมญาติต่างจังหวัด'
      }
    });
    expect(res.status()).toBe(201);
    const body = await res.json();
    expect(body.data.days).toBe(3);
    expect(body.data.status).toBe('pending');
    expect(body.balance.annual.remaining).toBe(5); // 8 - 3 = 5
    createdLeaveId = body.data.id;
  });

  test('API-11: POST /api/leaves rejects overlapping dates with 409 Conflict', async ({ request }) => {
    const res = await request.post('/api/leaves', {
      headers: { Authorization: `Bearer ${empToken}` },
      data: {
        leave_type: 'annual',
        start_date: offsetDate(11),
        end_date: offsetDate(14),
        reason: 'Overlapping date conflict test'
      }
    });
    expect(res.status()).toBe(409);
    const body = await res.json();
    expect(body.error).toContain('overlaps');
  });

  test('API-12: PATCH /api/leaves/:id/decision by Employee returns 403 Forbidden', async ({ request }) => {
    const res = await request.patch(`/api/leaves/${createdLeaveId}/decision`, {
      headers: { Authorization: `Bearer ${empToken}` },
      data: { decision: 'approved' }
    });
    expect(res.status()).toBe(403);
  });

  test('API-13: PATCH /api/leaves/:id/decision by Manager approves pending leave (200)', async ({ request }) => {
    const res = await request.patch(`/api/leaves/${createdLeaveId}/decision`, {
      headers: { Authorization: `Bearer ${mgrToken}` },
      data: { decision: 'approved', review_note: 'อนุมัติเรียบร้อย' }
    });
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body.data.status).toBe('approved');
    expect(body.data.review_note).toBe('อนุมัติเรียบร้อย');
  });

  test('API-14: PATCH /api/leaves/:id/decision on already-approved leave returns 409 Conflict', async ({ request }) => {
    const res = await request.patch(`/api/leaves/${createdLeaveId}/decision`, {
      headers: { Authorization: `Bearer ${mgrToken}` },
      data: { decision: 'rejected' }
    });
    expect(res.status()).toBe(409);
  });

  test('API-15: DELETE /api/leaves/:id cancels own pending leave (200), rejects missing ID (404) & others (403)', async ({ request }) => {
    // Create a fresh pending leave to cancel
    const createRes = await request.post('/api/leaves', {
      headers: { Authorization: `Bearer ${empToken}` },
      data: {
        leave_type: 'personal',
        start_date: offsetDate(60),
        end_date: offsetDate(60),
        reason: 'ธุระส่วนตัว (ทดสอบยกเลิก)'
      }
    });
    expect(createRes.status()).toBe(201);
    const { data: tempLeave } = await createRes.json();

    // Cancel own pending leave -> 200
    const delRes = await request.delete(`/api/leaves/${tempLeave.id}`, {
      headers: { Authorization: `Bearer ${empToken}` }
    });
    expect(delRes.status()).toBe(200);
    expect((await delRes.json()).data.status).toBe('cancelled');

    // Missing leave ID -> 404
    const notFoundRes = await request.delete('/api/leaves/99999', {
      headers: { Authorization: `Bearer ${empToken}` }
    });
    expect(notFoundRes.status()).toBe(404);

    // Seeded leave #3 belongs to emp2 -> Employee #1 trying to cancel gets 403
    const forbiddenRes = await request.delete('/api/leaves/3', {
      headers: { Authorization: `Bearer ${empToken}` }
    });
    expect(forbiddenRes.status()).toBe(403);
  });

  test('API-16: GET /api/leaves/summary returns 403 for Employee and 200 SQL summary for Manager', async ({ request }) => {
    const empRes = await request.get('/api/leaves/summary', {
      headers: { Authorization: `Bearer ${empToken}` }
    });
    expect(empRes.status()).toBe(403);

    const mgrRes = await request.get('/api/leaves/summary', {
      headers: { Authorization: `Bearer ${mgrToken}` }
    });
    expect(mgrRes.status()).toBe(200);
    const body = await mgrRes.json();
    expect(Array.isArray(body.by_status)).toBe(true);
    expect(Array.isArray(body.by_type)).toBe(true);
    expect(body.by_status.length).toBeGreaterThan(0);
  });

  test('API-17: Backdate policy blocks past annual/personal (400), blocks sick >7 days (400), allows sick within 7 days (201)', async ({ request }) => {
    const pastAnnual = await request.post('/api/leaves', {
      headers: { Authorization: `Bearer ${empToken}` },
      data: {
        leave_type: 'annual',
        start_date: offsetDate(-2),
        end_date: offsetDate(-2),
        reason: 'Past annual negative test'
      }
    });
    expect(pastAnnual.status()).toBe(400);

    const oldSick = await request.post('/api/leaves', {
      headers: { Authorization: `Bearer ${empToken}` },
      data: {
        leave_type: 'sick',
        start_date: offsetDate(-10),
        end_date: offsetDate(-10),
        reason: 'Sick leave older than 7 days negative test'
      }
    });
    expect(oldSick.status()).toBe(400);

    const validBackdatedSick = await request.post('/api/leaves', {
      headers: { Authorization: `Bearer ${empToken}` },
      data: {
        leave_type: 'sick',
        start_date: offsetDate(-2),
        end_date: offsetDate(-2),
        reason: 'อาหารเป็นพิษและไปพบแพทย์'
      }
    });
    expect(validBackdatedSick.status()).toBe(201);
  });

  test('API-18: POST /api/demo/reset restores initial 3 seeded leave requests (200)', async ({ request }) => {
    const resetRes = await request.post('/api/demo/reset', {
      headers: { Authorization: `Bearer ${empToken}` }
    });
    expect(resetRes.status()).toBe(200);

    const listRes = await request.get('/api/leaves', {
      headers: { Authorization: `Bearer ${mgrToken}` }
    });
    expect(listRes.status()).toBe(200);
    const body = await listRes.json();
    expect(body.count).toBe(3);
  });
});
