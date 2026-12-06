const express = require('express');
const bcrypt = require('bcryptjs');
const { db, getUserLeaveBalance } = require('../db');
const { signToken, requireAuth } = require('../middleware/auth');

const router = express.Router();

// POST /api/auth/login
router.post('/login', (req, res) => {
  const { email, password } = req.body || {};

  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required' });
  }

  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(String(email).trim().toLowerCase());
  if (!user || !bcrypt.compareSync(String(password), user.password_hash)) {
    return res.status(401).json({ error: 'Invalid email or password' });
  }

  const token = signToken(user);
  const profile = getUserLeaveBalance(user.id);

  return res.status(200).json({
    token,
    user: profile.user,
    balance: profile.balance
  });
});

// GET /api/auth/me
router.get('/me', requireAuth, (req, res) => {
  const profile = getUserLeaveBalance(req.user.id);
  if (!profile) {
    return res.status(404).json({ error: 'User not found' });
  }
  return res.status(200).json(profile);
});

module.exports = router;
