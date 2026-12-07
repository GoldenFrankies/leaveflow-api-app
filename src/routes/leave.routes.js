const express = require('express');
const { db, getUserLeaveBalance, findOverlappingLeave } = require('../db');
const { requireAuth, requireManager } = require('../middleware/auth');

const router = express.Router();

const VALID_TYPES = ['annual', 'sick', 'personal'];
const VALID_STATUSES = ['pending', 'approved', 'rejected', 'cancelled'];
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SICK_BACKDATE_MAX_DAYS = 7;

function getTodayBangkokISO() {
  const now = new Date();
  const bkkMs = now.getTime() + 7 * 60 * 60 * 1000;
  return new Date(bkkMs).toISOString().slice(0, 10);
}

function addDaysISO(isoDate, deltaDays) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

function calculateDaysInclusive(startDate, endDate) {
  const start = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${endDate}T00:00:00Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return null;
  const diffMs = end.getTime() - start.getTime();
  return Math.floor(diffMs / 86400000) + 1;
}

// GET /api/leaves/summary (Manager only — SQL GROUP BY analytics)
router.get('/summary', requireAuth, requireManager, (req, res) => {
  const byStatus = db.prepare(`
    SELECT status, COUNT(*) AS request_count, COALESCE(SUM(days), 0) AS total_days
    FROM leave_requests
    GROUP BY status
  `).all();

  const byType = db.prepare(`
    SELECT leave_type, COUNT(*) AS request_count, COALESCE(SUM(days), 0) AS total_days
    FROM leave_requests
    WHERE status IN ('approved', 'pending')
    GROUP BY leave_type
  `).all();

  return res.status(200).json({ by_status: byStatus, by_type: byType });
});

// GET /api/leaves (Employee: own leaves, Manager: all team leaves)
router.get('/', requireAuth, (req, res) => {
  const { status, type } = req.query;
  const clauses = [];
  const params = [];

  if (req.user.role !== 'manager') {
    clauses.push('lr.user_id = ?');
    params.push(req.user.id);
  }

  if (status) {
    if (!VALID_STATUSES.includes(status)) {
      return res.status(400).json({ error: `Invalid status filter. Allowed: ${VALID_STATUSES.join(', ')}` });
    }
    clauses.push('lr.status = ?');
    params.push(status);
  }

  if (type) {
    if (!VALID_TYPES.includes(type)) {
      return res.status(400).json({ error: `Invalid type filter. Allowed: ${VALID_TYPES.join(', ')}` });
    }
    clauses.push('lr.leave_type = ?');
    params.push(type);
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db.prepare(`
    SELECT
      lr.id, lr.user_id, u.employee_code, u.full_name, u.department,
      lr.leave_type, lr.start_date, lr.end_date, lr.days, lr.reason,
      lr.status, lr.review_note, lr.reviewed_at, lr.created_at,
      r.full_name AS reviewer_name
    FROM leave_requests lr
    JOIN users u ON u.id = lr.user_id
    LEFT JOIN users r ON r.id = lr.reviewer_id
    ${whereSql}
    ORDER BY lr.id DESC
  `).all(...params);

  return res.status(200).json({ data: rows, count: rows.length });
});

// POST /api/leaves (Create a new leave request with validation, overlap check, quota check)
router.post('/', requireAuth, (req, res) => {
  const { leave_type, start_date, end_date, reason } = req.body || {};

  if (!VALID_TYPES.includes(leave_type)) {
    return res.status(400).json({ error: `leave_type must be one of: ${VALID_TYPES.join(', ')}` });
  }
  if (!start_date || !end_date || !ISO_DATE_RE.test(start_date) || !ISO_DATE_RE.test(end_date)) {
    return res.status(400).json({ error: 'start_date and end_date must use YYYY-MM-DD format' });
  }
  if (!reason || String(reason).trim().length < 3) {
    return res.status(400).json({ error: 'reason is required (at least 3 characters)' });
  }

  const days = calculateDaysInclusive(start_date, end_date);
  if (!days || days <= 0) {
    return res.status(400).json({ error: 'end_date must be on or after start_date' });
  }

  // 0) Backdate policy: annual/personal cannot be in the past; sick allowed up to 7 days back
  const todayISO = getTodayBangkokISO();
  if ((leave_type === 'annual' || leave_type === 'personal') && start_date < todayISO) {
    return res.status(400).json({
      error: `ไม่สามารถยื่นลาพักร้อนหรือลากิจย้อนหลังได้ (กรุณาเลือกตั้งแต่วันที่ ${todayISO} เป็นต้นไป)`
    });
  }
  if (leave_type === 'sick') {
    const minSickDate = addDaysISO(todayISO, -SICK_BACKDATE_MAX_DAYS);
    if (start_date < minSickDate) {
      return res.status(400).json({
        error: `สามารถยื่นลาป่วยย้อนหลังได้ไม่เกิน ${SICK_BACKDATE_MAX_DAYS} วัน (ตั้งแต่ ${minSickDate} เป็นต้นไป)`
      });
    }
  }

  // 1) Check date overlap (409 Conflict)
  const overlap = findOverlappingLeave(req.user.id, start_date, end_date);
  if (overlap) {
    return res.status(409).json({
      error: `Date range overlaps with existing leave #${overlap.id} (${overlap.start_date} to ${overlap.end_date})`
    });
  }

  // 2) Check remaining quota (400 Bad Request)
  const profile = getUserLeaveBalance(req.user.id);
  const remaining = profile.balance[leave_type].remaining;
  if (days > remaining) {
    return res.status(400).json({
      error: `Insufficient ${leave_type} leave balance: requested ${days} day(s), remaining ${remaining} day(s)`
    });
  }

  const result = db.prepare(`
    INSERT INTO leave_requests (user_id, leave_type, start_date, end_date, days, reason)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(req.user.id, leave_type, start_date, end_date, days, String(reason).trim());

  const created = db.prepare('SELECT * FROM leave_requests WHERE id = ?').get(result.lastInsertRowid);
  const updatedProfile = getUserLeaveBalance(req.user.id);

  return res.status(201).json({
    data: created,
    balance: updatedProfile.balance
  });
});

// PATCH /api/leaves/:id/decision (Manager approves or rejects a pending leave)
router.patch('/:id/decision', requireAuth, requireManager, (req, res) => {
  const id = Number(req.params.id);
  const { decision, review_note } = req.body || {};

  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'Invalid leave request ID' });
  }
  if (!['approved', 'rejected'].includes(decision)) {
    return res.status(400).json({ error: 'decision must be "approved" or "rejected"' });
  }

  const leave = db.prepare('SELECT * FROM leave_requests WHERE id = ?').get(id);
  if (!leave) {
    return res.status(404).json({ error: `Leave request #${id} not found` });
  }
  if (leave.status !== 'pending') {
    return res.status(409).json({ error: `Leave request #${id} is already ${leave.status} and cannot be modified` });
  }

  db.prepare(`
    UPDATE leave_requests
    SET status = ?, reviewer_id = ?, review_note = ?, reviewed_at = datetime('now')
    WHERE id = ?
  `).run(decision, req.user.id, review_note ? String(review_note).trim() : null, id);

  const updated = db.prepare('SELECT * FROM leave_requests WHERE id = ?').get(id);
  return res.status(200).json({ data: updated });
});

// DELETE /api/leaves/:id (Cancel own pending leave request)
router.delete('/:id', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'Invalid leave request ID' });
  }

  const leave = db.prepare('SELECT * FROM leave_requests WHERE id = ?').get(id);
  if (!leave) {
    return res.status(404).json({ error: `Leave request #${id} not found` });
  }
  if (req.user.role !== 'manager' && leave.user_id !== req.user.id) {
    return res.status(403).json({ error: 'Forbidden: you can only cancel your own leave requests' });
  }
  if (leave.status !== 'pending') {
    return res.status(409).json({ error: `Cannot cancel leave request #${id} because its status is ${leave.status}` });
  }

  db.prepare("UPDATE leave_requests SET status = 'cancelled' WHERE id = ?").run(id);
  const updated = db.prepare('SELECT * FROM leave_requests WHERE id = ?').get(id);
  return res.status(200).json({ data: updated });
});

module.exports = router;
