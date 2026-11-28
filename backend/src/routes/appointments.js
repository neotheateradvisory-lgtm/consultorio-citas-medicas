const { Router } = require('express');
const { body, param } = require('express-validator');
const pool = require('../config/database');
const validate = require('../middleware/validation');
const { authenticate, allowRoles } = require('../middleware/auth');
const { notify, statusMessage } = require('../services/notifications');

const router = Router();
router.use(authenticate);

async function createBooking(req, res, appointmentId) {
  const { doctorId, appointmentDate, startTime, reason, patientId } = req.body;
  const selectedPatient = req.user.role === 'patient' ? req.user.id : Number(patientId);
  if (!selectedPatient) {
    return res.status(400).json({ message: 'Selecciona un paciente para la cita.' });
  }

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [validDates] = await connection.execute(
      'SELECT CAST(? AS DATE) > CURDATE() OR (CAST(? AS DATE) = CURDATE() AND CAST(? AS TIME) > CURTIME()) AS is_future',
      [appointmentDate, appointmentDate, startTime],
    );
    if (!validDates[0].is_future) {
      await connection.rollback();
      return res.status(400).json({ message: 'Selecciona una fecha y hora futuras.' });
    }
    const [doctors] = await connection.execute(
      `SELECT id, full_name, appointment_duration_minutes,
              is_temporarily_unavailable AS isUnavailable, unavailability_reason AS unavailabilityReason
       FROM users WHERE id = ? AND role = 'doctor' AND is_active = 1 FOR UPDATE`,
      [doctorId],
    );
    if (!doctors.length) {
      await connection.rollback();
      return res.status(404).json({ message: 'El médico seleccionado no está disponible.' });
    }
    if (doctors[0].isUnavailable) {
      await connection.rollback();
      return res.status(409).json({
        message: `El médico está temporalmente indispuesto${doctors[0].unavailabilityReason ? `: ${doctors[0].unavailabilityReason}` : ''}. Elige otro horario.`,
      });
    }
    if (appointmentId) {
      const [existing] = await connection.execute(
        `SELECT patient_id FROM appointments
         WHERE id = ? AND status IN ('pending', 'confirmed') FOR UPDATE`,
        [appointmentId],
      );
      if (!existing.length || existing[0].patient_id !== selectedPatient) {
        await connection.rollback();
        return res.status(404).json({ message: 'No se encontró una cita activa para reprogramar.' });
      }
    }
    const [blocked] = await connection.execute(
      `SELECT id FROM availability_blocks
       WHERE doctor_id = ? AND block_date = ?
         AND (
           start_time IS NULL OR
           (start_time < ADDTIME(?, SEC_TO_TIME(? * 60)) AND end_time > ?)
         )
       LIMIT 1`,
      [
        doctorId,
        appointmentDate,
        startTime,
        doctors[0].appointment_duration_minutes,
        startTime,
      ],
    );
    if (blocked.length) {
      await connection.rollback();
      return res.status(409).json({ message: 'El horario seleccionado está bloqueado por el médico.' });
    }
    const [patients] = await connection.execute(
      `SELECT id FROM users WHERE id = ? AND role = 'patient' AND is_active = 1`,
      [selectedPatient],
    );
    if (!patients.length) {
      await connection.rollback();
      return res.status(404).json({ message: 'No se encontró un paciente activo.' });
    }

    const [slots] = await connection.execute(
      `SELECT id FROM date_availabilities
       WHERE doctor_id = ? AND available_date = ? AND is_active = 1
         AND start_time <= ? AND end_time >=
           ADDTIME(?, SEC_TO_TIME(? * 60))
       LIMIT 1`,
      [doctorId, appointmentDate, startTime, startTime, doctors[0].appointment_duration_minutes],
    );
    if (!slots.length) {
      await connection.rollback();
      return res.status(400).json({ message: 'El horario no está dentro de la disponibilidad del médico.' });
    }

    const [conflicts] = await connection.execute(
      `SELECT id FROM appointments
       WHERE doctor_id = ? AND appointment_date = ?
         AND status IN ('pending', 'confirmed')
         AND id <> ?
         AND start_time < ADDTIME(?, SEC_TO_TIME(? * 60))
         AND end_time > ?
       LIMIT 1`,
      [
        doctorId,
        appointmentDate,
        appointmentId || 0,
        startTime,
        doctors[0].appointment_duration_minutes,
        startTime,
      ],
    );
    if (conflicts.length) {
      await connection.rollback();
      return res.status(409).json({ message: 'Ese horario acaba de ser reservado. Elige otro.' });
    }

    const endTime = await connection.execute(
      'SELECT ADDTIME(?, SEC_TO_TIME(? * 60)) AS end_time',
      [startTime, doctors[0].appointment_duration_minutes],
    );
    const calculatedEndTime = endTime[0][0].end_time;
    let id = appointmentId;
    if (appointmentId) {
      await connection.execute(
        `UPDATE appointments
         SET doctor_id = ?, appointment_date = ?, start_time = ?, end_time = ?,
             reason = ?, reminder_1h_sent = 0, reschedule_required = 0,
             unavailability_notice_sent_at = NULL
         WHERE id = ?`,
        [doctorId, appointmentDate, startTime, calculatedEndTime, reason || null, appointmentId],
      );
    } else {
      const [result] = await connection.execute(
        `INSERT INTO appointments
         (patient_id, doctor_id, appointment_date, start_time, end_time, reason)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [selectedPatient, doctorId, appointmentDate, startTime, calculatedEndTime, reason || null],
      );
      id = result.insertId;
    }

    const message = appointmentId
      ? `Tu cita fue reprogramada para el ${appointmentDate} a las ${startTime.slice(0, 5)}.`
      : statusMessage('pending', appointmentDate, startTime);
    await notify(connection, selectedPatient, id, appointmentId ? 'rescheduled' : 'booked', message);
    await notify(
      connection,
      doctors[0].id,
      id,
      appointmentId ? 'rescheduled' : 'booked',
      `Tienes una cita ${appointmentId ? 'reprogramada' : 'nueva'} para el ${appointmentDate} a las ${startTime.slice(0, 5)}.`,
    );
    await connection.commit();
    return res.status(appointmentId ? 200 : 201).json({ message, id });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

router.get('/', async (req, res) => {
  const clauses = [];
  const values = [];
  if (req.user.role === 'patient') {
    clauses.push('a.patient_id = ?');
    values.push(req.user.id);
  } else if (req.user.role === 'doctor') {
    clauses.push('a.doctor_id = ?');
    values.push(req.user.id);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const [appointments] = await pool.execute(
    `SELECT a.id, a.patient_id AS patientId, p.full_name AS patientName,
            a.doctor_id AS doctorId, d.full_name AS doctorName, d.specialty,
            DATE_FORMAT(a.appointment_date, '%Y-%m-%d') AS appointmentDate,
            TIME_FORMAT(a.start_time, '%H:%i') AS startTime,
            TIME_FORMAT(a.end_time, '%H:%i') AS endTime,
            a.status, a.reschedule_required AS rescheduleRequired,
            a.reason, a.diagnosis, a.created_at AS createdAt
     FROM appointments a
     JOIN users p ON p.id = a.patient_id
     JOIN users d ON d.id = a.doctor_id
     ${where}
     ORDER BY a.appointment_date DESC, a.start_time DESC`,
    values,
  );
  return res.json({ appointments });
});

router.get(
  '/patients/:patientId/history',
  allowRoles('doctor', 'admin'),
  [param('patientId').isInt({ min: 1 }), validate],
  async (req, res) => {
    const patientId = Number(req.params.patientId);
    if (req.user.role === 'doctor') {
      const [authorized] = await pool.execute(
        `SELECT 1 FROM appointments
         WHERE doctor_id = ? AND patient_id = ? AND status = 'attended'
         LIMIT 1`,
        [req.user.id, patientId],
      );
      if (!authorized.length) {
        return res.status(403).json({ message: 'Solo puedes consultar el historial de pacientes que hayas atendido.' });
      }
    }
    const [appointments] = await pool.execute(
      `SELECT a.id, a.patient_id AS patientId, p.full_name AS patientName,
              a.doctor_id AS doctorId, d.full_name AS doctorName, d.specialty,
              DATE_FORMAT(a.appointment_date, '%Y-%m-%d') AS appointmentDate,
              TIME_FORMAT(a.start_time, '%H:%i') AS startTime,
              TIME_FORMAT(a.end_time, '%H:%i') AS endTime,
              a.status, a.reschedule_required AS rescheduleRequired,
              a.reason, a.diagnosis, a.created_at AS createdAt
       FROM appointments a
       JOIN users p ON p.id = a.patient_id
       JOIN users d ON d.id = a.doctor_id
       WHERE a.patient_id = ?
       ORDER BY a.appointment_date DESC, a.start_time DESC`,
      [patientId],
    );
    return res.json({ appointments });
  },
);

router.post(
  '/',
  allowRoles('patient', 'admin'),
  [
    body('doctorId').isInt({ min: 1 }),
    body('appointmentDate').isISO8601({ strict: true, strictSeparator: true }),
    body('startTime').matches(/^([01]\d|2[0-3]):[0-5]\d$/),
    body('reason').optional({ values: 'falsy' }).trim().isLength({ max: 500 }),
    body('patientId').optional().isInt({ min: 1 }),
    validate,
  ],
  (req, res) => createBooking(req, res),
);

router.patch(
  '/:id/reschedule',
  allowRoles('patient', 'admin'),
  [
    param('id').isInt({ min: 1 }),
    body('doctorId').isInt({ min: 1 }),
    body('appointmentDate').isISO8601({ strict: true, strictSeparator: true }),
    body('startTime').matches(/^([01]\d|2[0-3]):[0-5]\d$/),
    body('reason').optional({ values: 'falsy' }).trim().isLength({ max: 500 }),
    validate,
  ],
  async (req, res) => {
    const [rows] = await pool.execute(
      `SELECT patient_id FROM appointments
       WHERE id = ? AND status IN ('pending', 'confirmed')`,
      [req.params.id],
    );
    if (!rows.length || (req.user.role === 'patient' && rows[0].patient_id !== req.user.id)) {
      return res.status(404).json({ message: 'No se encontró esa cita.' });
    }
    req.body.patientId = rows[0].patient_id;
    return createBooking(req, res, Number(req.params.id));
  },
);

router.delete('/:id', allowRoles('patient', 'admin'), [param('id').isInt({ min: 1 }), validate], async (req, res) => {
  const [rows] = await pool.execute(
    `SELECT patient_id, doctor_id FROM appointments
     WHERE id = ? AND status IN ('pending', 'confirmed')`,
    [req.params.id],
  );
  if (!rows.length || (req.user.role === 'patient' && rows[0].patient_id !== req.user.id)) {
    return res.status(404).json({ message: 'No se encontró una cita activa.' });
  }
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [result] = await connection.execute(
      `UPDATE appointments SET status = 'cancelled'
       WHERE id = ? AND status IN ('pending', 'confirmed')`,
      [req.params.id],
    );
    if (!result.affectedRows) {
      await connection.rollback();
      return res.status(404).json({ message: 'La cita ya no está activa.' });
    }
    await notify(connection, rows[0].patient_id, req.params.id, 'cancelled', 'Tu cita fue cancelada.');
    await notify(connection, rows[0].doctor_id, req.params.id, 'cancelled', 'Un paciente canceló una cita de tu agenda.');
    await connection.commit();
    return res.json({ message: 'Cita cancelada.' });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
});

router.patch(
  '/:id/confirm',
  allowRoles('doctor', 'admin'),
  [param('id').isInt({ min: 1 }), validate],
  async (req, res) => {
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [appointments] = await connection.execute(
        `SELECT patient_id, doctor_id, appointment_date, start_time
         FROM appointments
         WHERE id = ? AND status = 'pending' AND reschedule_required = 0
         FOR UPDATE`,
        [req.params.id],
      );
      const appointment = appointments[0];
      if (!appointment || (req.user.role === 'doctor' && appointment.doctor_id !== req.user.id)) {
        await connection.rollback();
        return res.status(404).json({ message: 'No se encontró una cita pendiente que puedas confirmar.' });
      }
      await connection.execute(
        "UPDATE appointments SET status = 'confirmed' WHERE id = ?",
        [req.params.id],
      );
      await notify(
        connection,
        appointment.patient_id,
        req.params.id,
        'confirmed',
        statusMessage('confirmed', appointment.appointment_date, appointment.start_time),
      );
      await connection.commit();
      return res.json({ message: 'Cita confirmada y paciente notificado.' });
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  },
);

router.patch(
  '/:id/diagnosis',
  allowRoles('doctor', 'admin'),
  [param('id').isInt({ min: 1 }), body('diagnosis').trim().isLength({ min: 1, max: 4000 }), validate],
  async (req, res) => {
    const [rows] = await pool.execute(
      `SELECT patient_id FROM appointments
       WHERE id = ? AND status = 'attended' AND (? = 'admin' OR doctor_id = ?)`,
      [req.params.id, req.user.role, req.user.id],
    );
    if (!rows.length) {
      return res.status(404).json({ message: 'No se encontró una consulta completada para actualizar.' });
    }
    await pool.execute('UPDATE appointments SET diagnosis = ? WHERE id = ?', [
      req.body.diagnosis,
      req.params.id,
    ]);
    return res.json({ message: 'Diagnóstico guardado.' });
  },
);

router.patch(
  '/:id/complete',
  allowRoles('doctor', 'admin'),
  [param('id').isInt({ min: 1 }), validate],
  async (req, res) => {
    const [result] = await pool.execute(
      `UPDATE appointments SET status = 'attended'
       WHERE id = ? AND status = 'confirmed' AND reschedule_required = 0
         AND (? = 'admin' OR doctor_id = ?)`,
      [req.params.id, req.user.role, req.user.id],
    );
    if (!result.affectedRows) return res.status(404).json({ message: 'No se encontró una cita confirmada.' });
    return res.json({ message: 'Consulta marcada como completada.' });
  },
);

router.patch(
  '/:id/no-show',
  allowRoles('doctor', 'admin'),
  [param('id').isInt({ min: 1 }), validate],
  async (req, res) => {
    const [result] = await pool.execute(
      `UPDATE appointments SET status = 'no_show'
       WHERE id = ? AND status IN ('pending', 'confirmed') AND reschedule_required = 0
         AND (? = 'admin' OR doctor_id = ?)`,
      [req.params.id, req.user.role, req.user.id],
    );
    if (!result.affectedRows) return res.status(404).json({ message: 'No se encontró una cita activa.' });
    return res.json({ message: 'Cita marcada como inasistencia.' });
  },
);

module.exports = router;
