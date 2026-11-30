const pool = require('../config/database');
const { notify } = require('./notifications');
const REMINDER_LEAD_MINUTES = 60;

async function markNoShows() {
  const [result] = await pool.execute(
    `UPDATE appointments
     SET status = 'no_show'
     WHERE status IN ('pending', 'confirmed')
       AND reschedule_required = 0
       AND (
         appointment_date < CURDATE()
         OR (appointment_date = CURDATE() AND end_time <= CURTIME())
       )`,
  );
  return result.affectedRows;
}

async function sendReminders() {
  await markNoShows();
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [appointments] = await connection.query(
      `SELECT a.id, a.patient_id, a.appointment_date, a.start_time
       FROM appointments a
       WHERE a.status IN ('pending', 'confirmed')
         AND a.reschedule_required = 0
         AND a.appointment_date = CURDATE()
         AND a.start_time BETWEEN CURTIME() AND ADDTIME(CURTIME(), SEC_TO_TIME(? * 60))
         AND a.reminder_1h_sent = 0
         AND NOT EXISTS (
           SELECT 1 FROM users d
           WHERE d.id = a.doctor_id AND d.is_temporarily_unavailable = 1
         )
      FOR UPDATE`,
      [REMINDER_LEAD_MINUTES],
    );
    for (const appointment of appointments) {
      await notify(
        connection,
        appointment.patient_id,
        appointment.id,
        'reminder',
        `Te recordamos que se acerca tu cita de hoy, programada para las ${appointment.start_time.slice(0, 5)}.`,
      );
      await connection.execute(
        'UPDATE appointments SET reminder_1h_sent = 1 WHERE id = ?',
        [appointment.id],
      );
    }
    await connection.commit();

    await connection.beginTransaction();
    const [unavailableAppointments] = await connection.query(
      `SELECT a.id, a.patient_id AS patientId, a.doctor_id AS doctorId,
              a.appointment_date AS appointmentDate, a.start_time AS startTime,
              d.unavailability_reason AS reason
       FROM appointments a
       JOIN users d ON d.id = a.doctor_id
       WHERE a.status IN ('pending', 'confirmed')
         AND a.reschedule_required = 0
         AND a.unavailability_notice_sent_at IS NULL
         AND d.is_active = 1 AND d.is_temporarily_unavailable = 1
         AND TIMESTAMP(a.appointment_date, a.start_time)
             BETWEEN NOW() AND DATE_ADD(NOW(), INTERVAL 10 MINUTE)`,
    );
    for (const appointment of unavailableAppointments) {
      const [doctors] = await connection.execute(
        `SELECT id FROM users
         WHERE id = ? AND is_active = 1 AND is_temporarily_unavailable = 1
         FOR UPDATE`,
        [appointment.doctorId],
      );
      if (!doctors.length) continue;
      const [updated] = await connection.execute(
        `UPDATE appointments
         SET reschedule_required = 1, unavailability_notice_sent_at = NOW()
         WHERE id = ? AND status IN ('pending', 'confirmed')
           AND reschedule_required = 0 AND unavailability_notice_sent_at IS NULL
           AND TIMESTAMP(appointment_date, start_time)
             BETWEEN NOW() AND DATE_ADD(NOW(), INTERVAL 10 MINUTE)`,
        [appointment.id],
      );
      if (!updated.affectedRows) continue;
      const reason = appointment.reason
        ? ` Motivo: ${appointment.reason}.`
        : '';
      await notify(
        connection,
        appointment.patientId,
        appointment.id,
        'rescheduled',
        `El médico no podrá atender tu cita del ${String(appointment.appointmentDate).slice(0, 10)} a las ${String(appointment.startTime).slice(0, 5)}.${reason} Reprográmala en la aplicación.`,
      );
    }
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

module.exports = { sendReminders, markNoShows };
