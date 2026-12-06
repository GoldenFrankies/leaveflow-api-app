const app = require('./app');

const PORT = Number(process.env.PORT) || 3001;
const HOST = process.env.HOST || '0.0.0.0';

app.listen(PORT, HOST, () => {
  console.log(`LeaveFlow server running at http://${HOST === '0.0.0.0' ? '127.0.0.1' : HOST}:${PORT}`);
});
