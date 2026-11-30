async function notify(connection, userId, appointmentId, type, message) {
  const [result] = await connection.execute(
    `INSERT INTO notifications (user_id, appointment_id, type, message)
     VALUES (?, ?, ?, ?)`,
    [userId, appointmentId || null, type, message],
  );
  const channels = (process.env.NOTIFICATION_CHANNELS || '')
    .split(',').map((channel) => channel.trim().toLowerCase()).filter(Boolean);
  if (!channels.length) return;

  const [users] = await connection.execute('SELECT email, phone FROM users WHERE id = ?', [userId]);
  const user = users[0];
  if (!user) return;
  const deliveries = [];
  if (channels.includes('email') && user.email) deliveries.push(['email', user.email]);
  if (channels.includes('sms') && type === 'reminder' && user.phone && isPeruvianMobile(user.phone)) {
    deliveries.push(['sms', toE164Peru(user.phone)]);
  }
  for (const [channel, recipient] of deliveries) {
    await connection.execute(
      `INSERT INTO notification_deliveries (notification_id, channel, recipient, message)
       VALUES (?, ?, ?, ?)`,
      [result.insertId, channel, recipient, message],
    );
  }
}

function normalizePeruvianPhone(value) {
  let phone = String(value || '').trim().replace(/[\s().-]/g, '');
  if (phone.startsWith('+')) return phone;
  if (phone.startsWith('51') && (phone.length === 11 || phone.length === 12)) return `+${phone}`;
  if (phone.length === 9 && phone.startsWith('0')) phone = phone.slice(1);
  return `+51${phone}`;
}

function isPeruvianMobile(value) {
  let phone = String(value || '').trim().replace(/[\s().-]/g, '');
  if (phone.startsWith('+')) {
    if (!phone.startsWith('+51')) return false;
    phone = phone.slice(3);
  } else if (phone.startsWith('51') && (phone.length === 11 || phone.length === 12)) {
    phone = phone.slice(2);
  }
  if (phone.length === 10 && phone.startsWith('0')) phone = phone.slice(1);
  return /^9\d{8}$/.test(phone);
}

function toE164Peru(value) {
  return normalizePeruvianPhone(value);
}

function statusMessage(status, appointmentDate, startTime) {
  const date = appointmentDate instanceof Date
    ? appointmentDate.toISOString().slice(0, 10)
    : String(appointmentDate).slice(0, 10);
  const time = String(startTime).slice(0, 5);
  const messages = {
    pending: `Recibimos tu solicitud de cita para el ${date} a las ${time}.`,
    confirmed: `Tu cita fue confirmada para el ${date} a las ${time}.`,
    cancelled: 'Tu cita fue cancelada.',
    attended: 'Tu consulta fue marcada como atendida.',
  };
  return messages[status] || `Tu cita fue actualizada para el ${date} a las ${time}.`;
}

module.exports = { notify, statusMessage };
