const pool = require('../config/database');

const MAX_ATTEMPTS = 5;
const LOCK_MINUTES = 3;

async function sendEmail(delivery) {
  const response = await fetch('https://api.sendgrid.com/v3/mail/send', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.SENDGRID_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      personalizations: [{ to: [{ email: delivery.recipient }] }],
      from: { email: process.env.SENDGRID_FROM },
      subject: 'Aviso de tu cita médica',
      content: [{ type: 'text/plain', value: delivery.message }],
    }),
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error(`Twilio SendGrid respondió HTTP ${response.status}.`);
}

async function sendSms(delivery) {
  const apiKeySid = process.env.TWILIO_API_KEY_SID;
  const apiKeySecret = process.env.TWILIO_API_KEY_SECRET;
  const credentials = Buffer.from(
    `${apiKeySid || process.env.TWILIO_ACCOUNT_SID}:${apiKeySecret || process.env.TWILIO_AUTH_TOKEN}`,
  ).toString('base64');
  const body = new URLSearchParams({
    To: delivery.recipient,
    From: process.env.TWILIO_FROM_NUMBER,
    Body: delivery.message,
  });
  const response = await fetch(
    `https://api.twilio.com/2010-04-01/Accounts/${process.env.TWILIO_ACCOUNT_SID}/Messages.json`,
    {
      method: 'POST',
      headers: {
        Authorization: `Basic ${credentials}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body,
      signal: AbortSignal.timeout(10000),
    },
  );
  if (!response.ok) throw new Error(`Twilio respondió HTTP ${response.status}.`);
}

async function deliver(delivery) {
  if (delivery.channel === 'email') return sendEmail(delivery);
  if (delivery.channel === 'sms') return sendSms(delivery);
  throw new Error(`Canal desconocido: ${delivery.channel}.`);
}

async function processNotificationDeliveries() {
  if (!(process.env.NOTIFICATION_CHANNELS || '').trim()) return;
  const connection = await pool.getConnection();
  let deliveries;
  try {
    await connection.beginTransaction();
    const [rows] = await connection.query(
      `SELECT id, channel, recipient, message, attempts
       FROM notification_deliveries
       WHERE (status = 'pending' AND available_at <= NOW())
          OR (status = 'processing' AND locked_until < NOW())
       ORDER BY id
       LIMIT 20 FOR UPDATE SKIP LOCKED`,
    );
    deliveries = rows;
    for (const row of rows) {
      await connection.execute(
        `UPDATE notification_deliveries
         SET status = 'processing', locked_until = DATE_ADD(NOW(), INTERVAL ? MINUTE)
         WHERE id = ?`,
        [LOCK_MINUTES, row.id],
      );
    }
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }

  for (const delivery of deliveries) {
    try {
      await deliver(delivery);
      await pool.execute(
        `UPDATE notification_deliveries
         SET status = 'sent', sent_at = NOW(), locked_until = NULL, last_error = NULL
         WHERE id = ?`,
        [delivery.id],
      );
    } catch (error) {
      const attempts = Number(delivery.attempts) + 1;
      const failed = attempts >= MAX_ATTEMPTS;
      const delayMinutes = Math.min(60, 2 ** attempts);
      await pool.execute(
        `UPDATE notification_deliveries
         SET status = ?, attempts = ?, available_at = DATE_ADD(NOW(), INTERVAL ? MINUTE),
             locked_until = NULL, last_error = ?
         WHERE id = ?`,
        [failed ? 'failed' : 'pending', attempts, delayMinutes, String(error.message).slice(0, 500), delivery.id],
      );
      console.error(`No se pudo enviar la notificación externa ${delivery.id} (${delivery.channel}):`, error.message);
    }
  }
}

module.exports = { processNotificationDeliveries, sendEmail };
