const path = require('path');
const express = require('express');
const authRoutes = require('./routes/auth.routes');
const leaveRoutes = require('./routes/leave.routes');
const { requireAuth } = require('./middleware/auth');
const { resetDemoData } = require('./db');

const app = express();

app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'public')));

app.get('/api/health', (req, res) => {
  res.status(200).json({ status: 'ok', service: 'leaveflow-api' });
});

app.post('/api/demo/reset', requireAuth, (req, res) => {
  resetDemoData();
  return res.status(200).json({ status: 'ok', message: 'Demo data has been reset to initial sample state' });
});

app.use('/api/auth', authRoutes);
app.use('/api/leaves', leaveRoutes);

// JSON 404 for unknown API paths
app.use('/api/*', (req, res) => {
  res.status(404).json({ error: `Endpoint not found: ${req.method} ${req.originalUrl}` });
});

// Global error handler
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
});

module.exports = app;
