const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const { DatabaseSync } = require('node:sqlite');

const dataDir = path.join(__dirname, '..', 'data');
const dbPath = process.env.DB_PATH || path.join(dataDir, 'leaveflow.db');

if (dbPath !== ':memory:') {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
}

const db = new DatabaseSync(dbPath);
db.exec('PRAGMA foreign_keys = ON;');

function initSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_code TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('employee', 'manager')),
      department TEXT NOT NULL,
      annual_quota INTEGER NOT NULL DEFAULT 10,
      sick_quota INTEGER NOT NULL DEFAULT 30,
      personal_quota INTEGER NOT NULL DEFAULT 6,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS leave_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      leave_type TEXT NOT NULL CHECK (leave_type IN ('annual', 'sick', 'personal')),
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      days INTEGER NOT NULL CHECK (days > 0),
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
      reviewer_id INTEGER,
      review_note TEXT,
      reviewed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id),
      FOREIGN KEY (reviewer_id) REFERENCES users(id)
    );
  `);
}

function seedSampleLeaves(emp1Id, emp2Id, mgrId) {
  const insertLeave = db.prepare(`
    INSERT INTO leave_requests (user_id, leave_type, start_date, end_date, days, reason, status, reviewer_id, review_note, reviewed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  // Sample historical approved leave & pending leave for realistic demo
  insertLeave.run(
    emp1Id, 'annual', '2026-01-12', '2026-01-13', 2,
    'พักผ่อนประจำปีกับครอบครัว', 'approved', mgrId, 'อนุมัติเรียบร้อย', '2026-01-05 10:15:00'
  );
  insertLeave.run(
    emp1Id, 'sick', '2026-02-03', '2026-02-03', 1,
    'มีไข้และไปพบแพทย์', 'approved', mgrId, 'ดูแลสุขภาพครับ', '2026-02-03 09:00:00'
  );
  insertLeave.run(
    emp2Id, 'personal', '2026-03-10', '2026-03-11', 2,
    'ติดต่อธุระราชการต่างจังหวัด', 'pending', null, null, null
  );
}

function seedIfEmpty() {
  const row = db.prepare('SELECT COUNT(*) AS count FROM users').get();
  if (row.count > 0) return;

  const empHash = bcrypt.hashSync('emp1234', 10);
  const mgrHash = bcrypt.hashSync('mgr1234', 10);

  const insertUser = db.prepare(`
    INSERT INTO users (employee_code, full_name, email, password_hash, role, department, annual_quota, sick_quota, personal_quota)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const emp1 = insertUser.run('EMP-001', 'ปฏิพล อบทม', 'employee@leaveflow.local', empHash, 'employee', 'IT & Digital', 10, 30, 6);
  const emp2 = insertUser.run('EMP-002', 'ณัฐธิดา ใจดี', 'nattida@leaveflow.local', empHash, 'employee', 'Product & QA', 10, 30, 6);
  const mgr = insertUser.run('MGR-001', 'ธนากร หัวหน้าทีม', 'manager@leaveflow.local', mgrHash, 'manager', 'IT & Digital', 12, 30, 6);

  seedSampleLeaves(emp1.lastInsertRowid, emp2.lastInsertRowid, mgr.lastInsertRowid);
}

function resetDemoData() {
  db.exec('DELETE FROM leave_requests;');
  db.exec("DELETE FROM sqlite_sequence WHERE name = 'leave_requests';");

  const emp1 = db.prepare("SELECT id FROM users WHERE employee_code = 'EMP-001'").get();
  const emp2 = db.prepare("SELECT id FROM users WHERE employee_code = 'EMP-002'").get();
  const mgr = db.prepare("SELECT id FROM users WHERE employee_code = 'MGR-001'").get();

  if (emp1 && emp2 && mgr) {
    seedSampleLeaves(emp1.id, emp2.id, mgr.id);
  }
}

/**
 * Calculates real-time used & remaining leave days using SQL GROUP BY.
 * Counts both 'approved' and 'pending' requests so users cannot double-book beyond quota.
 */
function getUserLeaveBalance(userId) {
  const user = db.prepare(`
    SELECT id, employee_code, full_name, email, role, department,
           annual_quota, sick_quota, personal_quota
    FROM users WHERE id = ?
  `).get(userId);

  if (!user) return null;

  const usageRows = db.prepare(`
    SELECT leave_type, COALESCE(SUM(days), 0) AS used_days
    FROM leave_requests
    WHERE user_id = ? AND status IN ('approved', 'pending')
    GROUP BY leave_type
  `).all(userId);

  const used = { annual: 0, sick: 0, personal: 0 };
  for (const r of usageRows) {
    used[r.leave_type] = Number(r.used_days);
  }

  return {
    user,
    balance: {
      annual: { quota: user.annual_quota, used: used.annual, remaining: user.annual_quota - used.annual },
      sick: { quota: user.sick_quota, used: used.sick, remaining: user.sick_quota - used.sick },
      personal: { quota: user.personal_quota, used: used.personal, remaining: user.personal_quota - used.personal }
    }
  };
}

/**
 * Checks whether a new leave date range overlaps with any active (pending/approved) leave.
 */
function findOverlappingLeave(userId, startDate, endDate) {
  return db.prepare(`
    SELECT id, start_date, end_date, status
    FROM leave_requests
    WHERE user_id = ?
      AND status IN ('pending', 'approved')
      AND NOT (end_date < ? OR start_date > ?)
    LIMIT 1
  `).get(userId, startDate, endDate);
}

initSchema();
seedIfEmpty();

module.exports = {
  db,
  getUserLeaveBalance,
  findOverlappingLeave,
  resetDemoData
};
