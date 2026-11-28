const { Router } = require('express');
const { body, param, query } = require('express-validator');
const pool = require('../config/database');
const validate = require('../middleware/validation');
const { authenticate, allowRoles } = require('../middleware/auth');
const { notify } = require('../services/notifications');

const router = Router();
router.use(authenticate);

router.get(
  '/blocks',
  allowRoles('doctor', 'admin'),
  [
    query('doctorId').optional().isInt({ min: 1 }),
    query('blockDate').optional().isISO8601({ strict: true, strictSeparator: true }),
    validate,
  ],
  async (req, res) => {
    const doctorId = req.user.role === 'doctor' ? req.user.id : Number(req.query.doctorId);
    if (!doctorId) return res.status(400).json({ message: 'Selecciona un médico.' });
    const [blocks] = await pool.execute(
      `SELECT b.id, b.doctor_id AS doctorId, u.full_name AS doctorName,
              DATE_FORMAT(b.block_date, '%Y-%m-%d') AS blockDate,
              TIME_FORMAT(b.start_time, '%H:%i') AS startTime,
              TIME_FORMAT(b.end_time, '%H:%i') AS endTime,
              b.reason, b.created_at AS createdAt
       FROM availability_blocks b
       JOIN users u ON u.id = b.doctor_id
       WHERE b.doctor_id = ? AND b.block_date >= CURDATE()
         AND (? IS NULL OR b.block_date = ?)
       ORDER BY b.block_date, b.start_time
       LIMIT 100`,
      [doctorId, req.query.blockDate || null, req.query.blockDate || null],
    );
    return res.json({ blocks });
  },
);

router.patch(
  '/doctors/:doctorId/unavailability',
  allowRoles('admin'),
  [
    param('doctorId').isInt({ min: 1 }),
    body('isUnavailable').isBoolean(),
    body('reason')
      .if((_, { req }) => req.body.isUnavailable === true)
      .trim()
      .isLength({ min: 1, max: 250 }),
    validate,
  ],
  async (req, res) => {
    const doctorId = Number(req.params.doctorId);
    const isUnavailable = req.body.isUnavailable;
    const reason = isUnavailable ? req.body.reason : null;
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [doctors] = await connection.execute(
        `SELECT id, is_temporarily_unavailable AS isUnavailable
         FROM users WHERE id = ? AND role = 'doctor' AND is_active = 1 FOR UPDATE`,
        [doctorId],
      );
      if (!doctors.length) {
        await connection.rollback();
        return res.status(404).json({ message: 'No se encontró un médico activo.' });
      }

      const wasUnavailable = Boolean(doctors[0].isUnavailable);
      await connection.execute(
        `UPDATE users
         SET is_temporarily_unavailable = ?, unavailability_reason = ?
         WHERE id = ?`,
        [isUnavailable, reason, doctorId],
      );

      let restoredAppointments = 0;
      if (isUnavailable && !wasUnavailable) {
        await connection.execute(
          `UPDATE appointments
           SET unavailability_notice_sent_at = NULL
           WHERE doctor_id = ? AND status IN ('pending', 'confirmed')
             AND reschedule_required = 0
             AND TIMESTAMP(appointment_date, start_time) > NOW()`,
          [doctorId],
        );
      } else if (!isUnavailable && wasUnavailable) {
        const [appointments] = await connection.execute(
          `SELECT id, patient_id AS patientId, appointment_date AS appointmentDate,
                  start_time AS startTime
           FROM appointments
           WHERE doctor_id = ? AND status IN ('pending', 'confirmed')
             AND reschedule_required = 1 AND unavailability_notice_sent_at IS NOT NULL
             AND TIMESTAMP(appointment_date, start_time) > NOW()
           FOR UPDATE`,
          [doctorId],
        );
        for (const appointment of appointments) {
          await connection.execute(
            `UPDATE appointments
             SET reschedule_required = 0, unavailability_notice_sent_at = NULL
             WHERE id = ?`,
            [appointment.id],
          );
          await notify(
            connection,
            appointment.patientId,
            appointment.id,
            'availability',
            `El médico volvió a estar disponible. Tu cita del ${String(appointment.appointmentDate).slice(0, 10)} a las ${String(appointment.startTime).slice(0, 5)} se mantiene programada.`,
          );
          restoredAppointments += 1;
        }
      }

      await connection.commit();
      return res.json({
        message: isUnavailable
          ? 'Médico marcado como indispuesto. Se avisará a cada paciente 10 minutos antes de su cita si continúa indispuesto.'
          : `Médico disponible nuevamente.${restoredAppointments ? ` Se conservaron ${restoredAppointments} citas ya programadas.` : ''}`,
        isUnavailable,
        reason,
        restoredAppointments,
      });
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  },
);

router.post(
  '/blocks',
  allowRoles('doctor', 'admin'),
  [
    body('doctorId').optional().isInt({ min: 1 }),
    body('blockDate').isISO8601({ strict: true, strictSeparator: true }),
    body('startTime').optional({ values: 'falsy' }).matches(/^([01]\d|2[0-3]):[0-5]\d$/),
    body('endTime').optional({ values: 'falsy' }).matches(/^([01]\d|2[0-3]):[0-5]\d$/),
    body('reason').optional({ values: 'falsy' }).trim().isLength({ max: 250 }),
    body('blocks')
      .optional()
      .isArray({ min: 1, max: 50 })
      .bail()
      .custom((blocks, { req }) => {
        if (req.body.startTime || req.body.endTime) return false;
        const validTime = (time) => /^([01]\d|2[0-3]):[0-5]\d$/.test(time || '');
        if (blocks.some((block) => !block || !validTime(block.startTime)
          || !validTime(block.endTime) || block.endTime <= block.startTime)) {
          return false;
        }
        const ordered = [...blocks].sort((left, right) => left.startTime.localeCompare(right.startTime));
        return ordered.every((block, index) => index === 0 || ordered[index - 1].endTime <= block.startTime);
      }),
    validate,
  ],
  async (req, res) => {
    const doctorId = req.user.role === 'doctor' ? req.user.id : Number(req.body.doctorId);
    const { blockDate, startTime, endTime, reason } = req.body;
    if (!doctorId) return res.status(400).json({ message: 'Selecciona un médico.' });
    const intervals = Array.isArray(req.body.blocks)
      ? [...req.body.blocks].sort((left, right) => left.startTime.localeCompare(right.startTime))
      : startTime && endTime
        ? [{ startTime, endTime }]
        : [];
    if (
      Boolean(startTime) !== Boolean(endTime) ||
      (startTime && endTime <= startTime) ||
      (req.body.blocks && (startTime || endTime))
    ) {
      return res.status(400).json({ message: 'Proporciona ambas horas y asegúrate de que la hora final sea posterior.' });
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [doctors] = await connection.execute(
        `SELECT id FROM users
         WHERE id = ? AND role = 'doctor' AND is_active = 1 FOR UPDATE`,
        [doctorId],
      );
      if (!doctors.length) {
        await connection.rollback();
        return res.status(404).json({ message: 'No se encontró un médico activo.' });
      }

      for (const interval of (intervals.length ? intervals : [null])) {
        const intervalStart = interval?.startTime || null;
        const [dateChecks] = await connection.execute(
          `SELECT CAST(? AS DATE) > CURDATE()
             OR (CAST(? AS DATE) = CURDATE() AND (? IS NULL OR CAST(? AS TIME) > CURTIME()))
             AS is_future`,
          [blockDate, blockDate, intervalStart, intervalStart],
        );
        if (!dateChecks[0].is_future) {
          await connection.rollback();
          return res.status(400).json({ message: 'El bloqueo debe corresponder a una fecha y hora futuras.' });
        }
      }

      const overlapCondition = intervals.length
        ? intervals.map(() => '(start_time < ? AND end_time > ?)').join(' OR ')
        : '1 = 1';
      const overlapValues = intervals.flatMap((interval) => [interval.endTime, interval.startTime]);
      const [conflicts] = await connection.execute(
        `SELECT id, patient_id AS patientId, reschedule_required AS rescheduleRequired
         FROM appointments
         WHERE doctor_id = ? AND appointment_date = ?
           AND status IN ('pending', 'confirmed')
           AND (${overlapCondition})
         FOR UPDATE`,
        [doctorId, blockDate, ...overlapValues],
      );
      const blockIntervals = intervals.length ? intervals : [null];
      const blockIds = [];
      for (const interval of blockIntervals) {
        const [result] = await connection.execute(
          `INSERT INTO availability_blocks
           (doctor_id, block_date, start_time, end_time, reason, created_by)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [
            doctorId,
            blockDate,
            interval?.startTime || null,
            interval?.endTime || null,
            reason || null,
            req.user.id,
          ],
        );
        blockIds.push(result.insertId);
      }
      let notifiedPatients = 0;
      for (const appointment of conflicts) {
        if (appointment.rescheduleRequired) continue;
        const [updated] = await connection.execute(
          'UPDATE appointments SET reschedule_required = 1 WHERE id = ? AND reschedule_required = 0',
          [appointment.id],
        );
        if (!updated.affectedRows) continue;
        await notify(
          connection,
          appointment.patientId,
          appointment.id,
          'rescheduled',
          'El médico no podrá atenderte en el horario reservado. Elige otro horario disponible para reprogramar tu cita.',
        );
        notifiedPatients += 1;
      }
      await connection.commit();
      return res.status(201).json({
        id: blockIds[0],
        ids: blockIds,
        message: notifiedPatients
          ? 'Bloqueos creados. Se notificó a los pacientes afectados para que reprogramen sus citas.'
          : 'Bloqueo de agenda creado.',
      });
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  },
);

router.delete(
  '/blocks/:id',
  allowRoles('doctor', 'admin'),
  [param('id').isInt({ min: 1 }), validate],
  async (req, res) => {
    const conditions = req.user.role === 'doctor'
      ? 'WHERE id = ? AND doctor_id = ?'
      : 'WHERE id = ?';
    const values = req.user.role === 'doctor'
      ? [req.params.id, req.user.id]
      : [req.params.id];
    const [result] = await pool.execute(
      `DELETE FROM availability_blocks ${conditions}`,
      values,
    );
    if (!result.affectedRows) return res.status(404).json({ message: 'No se encontró ese bloqueo.' });
    return res.json({ message: 'Bloqueo eliminado.' });
  },
);

router.get(
  '/slots',
  [
    query('doctorId').isInt({ min: 1 }),
    query('date').isISO8601({ strict: true, strictSeparator: true }),
    query('excludeAppointmentId').optional().isInt({ min: 1 }),
    validate,
  ],
  async (req, res) => {
    const doctorId = Number(req.query.doctorId);
    const appointmentDate = req.query.date;
    const excludeAppointmentId = Number(req.query.excludeAppointmentId || 0);
    if (excludeAppointmentId) {
      const [appointments] = await pool.execute(
        `SELECT patient_id FROM appointments
         WHERE id = ? AND status IN ('pending', 'confirmed')`,
        [excludeAppointmentId],
      );
      if (
        !appointments.length ||
        (req.user.role === 'patient' && appointments[0].patient_id !== req.user.id) ||
        (req.user.role === 'doctor')
      ) {
        return res.status(404).json({ message: 'No se encontró esa cita.' });
      }
    }

    const [doctors] = await pool.execute(
      `SELECT appointment_duration_minutes AS duration,
              is_temporarily_unavailable AS isUnavailable
       FROM users WHERE id = ? AND role = 'doctor' AND is_active = 1`,
      [doctorId],
    );
    if (!doctors.length) return res.status(404).json({ message: 'No se encontró ese médico.' });
    if (doctors[0].isUnavailable) return res.json({ slots: [] });

    const [hours] = await pool.execute(
      `SELECT TIME_FORMAT(start_time, '%H:%i') AS startTime,
              TIME_FORMAT(end_time, '%H:%i') AS endTime
       FROM date_availabilities
       WHERE doctor_id = ? AND available_date = ? AND is_active = 1
       ORDER BY start_time`,
      [doctorId, appointmentDate],
    );
    if (!hours.length) return res.json({ slots: [] });

    const [blocks] = await pool.execute(
      `SELECT TIME_FORMAT(start_time, '%H:%i') AS startTime,
              TIME_FORMAT(end_time, '%H:%i') AS endTime
       FROM availability_blocks
       WHERE doctor_id = ? AND block_date = ?`,
      [doctorId, appointmentDate],
    );
    const [booked] = await pool.execute(
      `SELECT TIME_FORMAT(start_time, '%H:%i') AS startTime,
              TIME_FORMAT(end_time, '%H:%i') AS endTime
       FROM appointments
       WHERE doctor_id = ? AND appointment_date = ?
         AND status IN ('pending', 'confirmed')
         AND id <> ?`,
      [doctorId, appointmentDate, excludeAppointmentId],
    );
    const [[clock]] = await pool.execute(
      `SELECT DATE_FORMAT(CURDATE(), '%Y-%m-%d') AS today,
              TIME_FORMAT(CURTIME(), '%H:%i') AS currentTime`,
    );
    if (appointmentDate < clock.today) return res.json({ slots: [] });
    const duration = Number(doctors[0].duration);
    const toMinutes = (time) => {
      const [hoursPart, minutesPart] = time.split(':').map(Number);
      return hoursPart * 60 + minutesPart;
    };
    const slots = [];
    for (const range of hours) {
      const rangeStart = toMinutes(range.startTime);
      const rangeEnd = toMinutes(range.endTime);
      for (let start = rangeStart; start + duration <= rangeEnd; start += duration) {
        const end = start + duration;
        const time = `${String(Math.floor(start / 60)).padStart(2, '0')}:${String(start % 60).padStart(2, '0')}`;
        if (appointmentDate === clock.today && start <= toMinutes(clock.currentTime)) continue;
        const overlaps = booked.some(
          (appointment) => start < toMinutes(appointment.endTime) && end > toMinutes(appointment.startTime),
        );
        const blocked = blocks.some(
          (block) => !block.startTime
            || (start < toMinutes(block.endTime) && end > toMinutes(block.startTime)),
        );
        if (!overlaps && !blocked) slots.push(time);
      }
    }
    return res.json({ slots: [...new Set(slots)] });
  },
);

router.get('/doctors', async (req, res) => {
  const [doctors] = await pool.execute(
    `SELECT id, full_name AS fullName, specialty,
            appointment_duration_minutes AS appointmentDurationMinutes,
            is_temporarily_unavailable AS isTemporarilyUnavailable,
            unavailability_reason AS unavailabilityReason
     FROM users
     WHERE role = 'doctor' AND is_active = 1
       AND (? <> 'patient' OR is_temporarily_unavailable = 0)
     ORDER BY full_name`,
    [req.user.role],
  );
  return res.json({ doctors });
});

router.get(
  '/',
  [
    query('doctorId').optional().isInt({ min: 1 }),
    query('startDate').isISO8601({ strict: true, strictSeparator: true }),
    query('endDate').isISO8601({ strict: true, strictSeparator: true }),
    validate,
  ],
  async (req, res) => {
  const doctorId = Number(req.query.doctorId || req.user.id);
  const { startDate, endDate } = req.query;
  if (
    !Number.isInteger(doctorId) ||
    (req.user.role === 'doctor' && doctorId !== req.user.id) ||
    (req.user.role === 'patient' && !req.query.doctorId)
  ) {
    return res.status(403).json({ message: 'No tienes permiso para consultar esa disponibilidad.' });
  }
  if (startDate > endDate) {
    return res.status(400).json({ message: 'La fecha inicial debe ser anterior o igual a la fecha final.' });
  }
  const [availability] = await pool.execute(
    `SELECT id, DATE_FORMAT(available_date, '%Y-%m-%d') AS date,
            TIME_FORMAT(start_time, '%H:%i') AS startTime,
            TIME_FORMAT(end_time, '%H:%i') AS endTime
     FROM date_availabilities
     WHERE doctor_id = ? AND available_date BETWEEN ? AND ? AND is_active = 1
     ORDER BY available_date, start_time`,
    [doctorId, startDate, endDate],
  );
  return res.json({ availability });
  },
);

router.put(
  '/',
  allowRoles('doctor', 'admin'),
  [
    body('startDate').isISO8601({ strict: true, strictSeparator: true }),
    body('endDate').isISO8601({ strict: true, strictSeparator: true }),
    body('availability').isArray({ max: 50 }),
    body('availability.*.date').isISO8601({ strict: true, strictSeparator: true }),
    body('availability.*.startTime').matches(/^([01]\d|2[0-3]):[0-5]\d$/),
    body('availability.*.endTime').matches(/^([01]\d|2[0-3]):[0-5]\d$/),
    validate,
  ],
  async (req, res) => {
    const doctorId = req.user.role === 'doctor' ? req.user.id : Number(req.body.doctorId);
    const { startDate, endDate } = req.body;
    if (!Number.isInteger(doctorId) || doctorId < 1) {
      return res.status(400).json({ message: 'Selecciona un médico.' });
    }
    if (startDate > endDate) {
      return res.status(400).json({ message: 'La fecha inicial debe ser anterior o igual a la fecha final.' });
    }
    if (req.body.availability.some((slot) => slot.date < startDate || slot.date > endDate)) {
      return res.status(400).json({ message: 'Cada horario debe estar dentro de las fechas seleccionadas.' });
    }
    if (
      req.body.availability.some((slot) => slot.endTime <= slot.startTime)
    ) {
      return res.status(400).json({ message: 'La hora de fin debe ser posterior a la hora de inicio.' });
    }
    const orderedSlots = [...req.body.availability].sort(
      (left, right) => left.date.localeCompare(right.date) || left.startTime.localeCompare(right.startTime),
    );
    for (let index = 1; index < orderedSlots.length; index += 1) {
      const previous = orderedSlots[index - 1];
      const current = orderedSlots[index];
      if (previous.date === current.date && previous.endTime > current.startTime) {
        return res.status(400).json({ message: 'Los horarios de una misma fecha no pueden superponerse.' });
      }
    }
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [doctors] = await connection.execute(
        "SELECT id FROM users WHERE id = ? AND role = 'doctor' AND is_active = 1 FOR UPDATE",
        [doctorId],
      );
      if (!doctors.length) {
        await connection.rollback();
        return res.status(404).json({ message: 'No se encontró ese médico.' });
      }
      for (const date of new Set(req.body.availability.map((slot) => slot.date))) {
        const [dateChecks] = await connection.execute(
          'SELECT CAST(? AS DATE) >= CURDATE() AS is_future',
          [date],
        );
        if (!dateChecks[0].is_future) {
          await connection.rollback();
          return res.status(400).json({ message: 'No puedes configurar disponibilidad en fechas pasadas.' });
        }
      }
      await connection.execute(
        `DELETE FROM date_availabilities
         WHERE doctor_id = ? AND available_date BETWEEN ? AND ? AND available_date >= CURDATE()`,
        [doctorId, startDate, endDate],
      );
      for (const slot of req.body.availability) {
        await connection.execute(
          `INSERT INTO date_availabilities (doctor_id, available_date, start_time, end_time)
           VALUES (?, ?, ?, ?)`,
          [doctorId, slot.date, slot.startTime, slot.endTime],
        );
      }
      await connection.commit();
      return res.json({ message: 'Disponibilidad actualizada para las fechas futuras seleccionadas.' });
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  },
);

module.exports = router;
