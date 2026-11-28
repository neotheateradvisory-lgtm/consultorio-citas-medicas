require('dotenv').config();
const express = require('express');
const fs = require('node:fs');
const path = require('node:path');
const cors = require('cors');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');

const isProduction = process.env.NODE_ENV === 'production';
if (isProduction) {
  const required = ['JWT_SECRET', 'FRONTEND_ORIGIN'];
  const missing = required.filter((name) => !process.env[name]?.trim());
  const missingDatabase = [
    ['MYSQL_HOST', 'MYSQLHOST'],
    ['MYSQL_DATABASE', 'MYSQLDATABASE'],
    ['MYSQL_USER', 'MYSQLUSER'],
    ['MYSQL_PASSWORD', 'MYSQLPASSWORD'],
  ].filter((names) => !names.some((name) => process.env[name]?.trim())).map(([name]) => name);
  if (missingDatabase.length) missing.push(...missingDatabase);
  if (missing.length) throw new Error(`Faltan variables obligatorias de producción: ${missing.join(', ')}.`);
  const placeholders = required.filter((name) => process.env[name].includes('CAMBIAR_'));
  if (placeholders.length) throw new Error(`Reemplaza los valores de ejemplo antes de iniciar: ${placeholders.join(', ')}.`);
  if (process.env.JWT_SECRET.length < 32 || process.env.JWT_SECRET.includes('replace-this')) {
    throw new Error('JWT_SECRET debe ser propio, aleatorio y tener al menos 32 caracteres.');
  }
  let frontendUrl;
  try { frontendUrl = new URL(process.env.FRONTEND_ORIGIN); } catch {
    throw new Error('FRONTEND_ORIGIN debe ser una URL válida con HTTPS.');
  }
  if (frontendUrl.protocol !== 'https:') throw new Error('FRONTEND_ORIGIN debe usar HTTPS en producción.');
  process.env.FRONTEND_ORIGIN = frontendUrl.origin;
}

const pool = require('./config/database');
const { notFound, errorHandler } = require('./middleware/errors');
const { sendReminders } = require('./services/reminders');
const { processNotificationDeliveries } = require('./services/notification-delivery');

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  throw new Error('Configura JWT_SECRET con al menos 32 caracteres.');
}

const notificationChannels = (process.env.NOTIFICATION_CHANNELS || '')
  .split(',').map((channel) => channel.trim().toLowerCase()).filter(Boolean);
const uniqueNotificationChannels = [...new Set(notificationChannels)];
if (uniqueNotificationChannels.some((channel) => !['email', 'sms'].includes(channel))) {
  throw new Error('NOTIFICATION_CHANNELS solo acepta email y/o sms.');
}
if (uniqueNotificationChannels.includes('email') && (!process.env.RESEND_API_KEY || !process.env.RESEND_FROM)) {
  throw new Error('Configura RESEND_API_KEY y RESEND_FROM para activar el correo.');
}
if (uniqueNotificationChannels.includes('sms') && (
  !process.env.TWILIO_ACCOUNT_SID || !process.env.TWILIO_AUTH_TOKEN || !process.env.TWILIO_FROM_NUMBER
)) {
  throw new Error('Configura las credenciales de Twilio para activar los SMS.');
}

const app = express();
if (isProduction && process.env.TRUST_PROXY === 'true') app.set('trust proxy', 1);
app.use(helmet());
app.use(cors({ origin: process.env.FRONTEND_ORIGIN || 'http://localhost:4200' }));
app.use(express.json({ limit: '1mb' }));
const authRateLimit = process.env.NODE_ENV === 'test' ? 1000 : 30;
app.use('/api/auth', rateLimit({ windowMs: 15 * 60 * 1000, limit: authRateLimit }));
app.get('/api/health', async (req, res) => {
  await pool.query('SELECT 1');
  return res.json({ status: 'ok' });
});

app.use('/api/auth', require('./routes/auth'));
const appointmentsRouter = require('./routes/appointments');
app.use('/api/appointments', appointmentsRouter);
app.use('/api/citas', appointmentsRouter);
app.use('/api/availability', require('./routes/availability'));
const usersRouter = require('./routes/users');
app.use('/api/users', usersRouter);
app.use('/api/usuarios', usersRouter);
app.use('/api/dashboard', require('./routes/dashboard'));
const frontendPath = path.resolve(__dirname, '../../frontend/dist/frontend/browser');
if (fs.existsSync(path.join(frontendPath, 'index.html'))) {
  app.use(express.static(frontendPath, { index: false, maxAge: '1y', immutable: true }));
  app.get(/.*/, (req, res, next) => {
    if (req.method !== 'GET' || req.path === '/api' || req.path.startsWith('/api/')) return next();
    if (!req.accepts('html')) return next();
    return res.sendFile(path.join(frontendPath, 'index.html'));
  });
}
app.use(notFound);
app.use(errorHandler);

const port = Number(process.env.PORT || 3000);
const server = app.listen(port, () => {
  console.log(`API lista en http://localhost:${port}`);
  const runReminders = () => {
    sendReminders().catch((error) => console.error('No se pudieron generar recordatorios:', error));
    processNotificationDeliveries().catch((error) => console.error('No se pudo procesar la cola de avisos:', error));
  };
  runReminders();
  const reminders = setInterval(runReminders, 60 * 1000);
  reminders.unref();
});

async function shutdown() {
  server.close(async () => {
    await pool.end();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

module.exports = app;
