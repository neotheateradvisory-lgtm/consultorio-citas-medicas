const { Router } = require('express');
const { param } = require('express-validator');
const pool = require('../config/database');
const validate = require('../middleware/validation');
const { authenticate, allowRoles } = require('../middleware/auth');

const router = Router();
router.use(authenticate);

router.get('/metrics', allowRoles('admin', 'doctor'), async (req, res) => {
  const doctorFilter = req.user.role === 'doctor' ? ' AND doctor_id = ?' : '';
  const values = req.user.role === 'doctor' ? [req.user.id] : [];
  const [today] = await pool.execute(
    `SELECT COUNT(*) AS total,
            SUM(status = 'attended') AS completed,
            SUM(status = 'cancelled') AS cancelled,
            SUM(status IN ('pending', 'confirmed')) AS scheduled,
            SUM(status = 'pending') AS pending,
            SUM(status = 'confirmed') AS confirmed
     FROM appointments WHERE appointment_date = CURDATE()${doctorFilter}`,
    values,
  );
  const [noShows] = await pool.execute(
    `SELECT COUNT(*) AS total FROM appointments
     WHERE status = 'no_show'${doctorFilter}`,
    values,
  );
  const [people] = req.user.role === 'admin'
    ? await pool.execute(
      `SELECT SUM(role = 'patient' AND is_active = 1) AS patients,
              SUM(role = 'doctor' AND is_active = 1) AS doctors
       FROM users`,
    )
    : [[{ patients: null, doctors: null }]];
  return res.json({ metrics: { ...today[0], noShows: noShows[0].total, ...people[0] } });
});

router.get(
  '/notifications',
  async (req, res) => {
    const [notifications] = await pool.execute(
      `SELECT id, appointment_id AS appointmentId, type, message,
              is_read AS isRead, created_at AS createdAt
       FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 50`,
      [req.user.id],
    );
    return res.json({ notifications });
  },
);

router.patch(
  '/notifications/:id/read',
  [param('id').isInt({ min: 1 }), validate],
  async (req, res) => {
    const [result] = await pool.execute(
      'UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?',
      [req.params.id, req.user.id],
    );
    if (!result.affectedRows) return res.status(404).json({ message: 'No se encontró la notificación.' });
    return res.json({ message: 'Notificación marcada como leída.' });
  },
);

module.exports = router;
