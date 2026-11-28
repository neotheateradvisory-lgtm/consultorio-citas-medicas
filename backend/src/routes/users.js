const { Router } = require('express');
const bcrypt = require('bcryptjs');
const { body, param } = require('express-validator');
const pool = require('../config/database');
const validate = require('../middleware/validation');
const { authenticate, allowRoles } = require('../middleware/auth');
const { isPeruvianPhone } = require('../utils/contact-validation');

const router = Router();
router.use(authenticate);

router.patch(
  '/me',
  [
    body('fullName').optional().trim().isLength({ min: 2, max: 120 }),
    body('phone').trim().notEmpty().withMessage('El teléfono es obligatorio.')
      .bail().custom(isPeruvianPhone)
      .withMessage('Ingresa un número peruano válido: móvil de 9 dígitos o fijo de 8; +51 es opcional.'),
    validate,
  ],
  async (req, res) => {
    const updates = [];
    const values = [];
    if (Object.hasOwn(req.body, 'fullName')) {
      updates.push('full_name = ?');
      values.push(req.body.fullName);
    }
    if (Object.hasOwn(req.body, 'phone')) {
      updates.push('phone = ?');
      values.push(req.body.phone || null);
    }
    if (!updates.length) return res.status(400).json({ message: 'No hay cambios para guardar.' });
    values.push(req.user.id);
    await pool.execute(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`, values);
    const [users] = await pool.execute(
      `SELECT id, full_name AS fullName, email, role, phone, specialty
       FROM users WHERE id = ?`,
      [req.user.id],
    );
    return res.json({ user: users[0] });
  },
);

router.use(allowRoles('admin'));

router.get('/', async (req, res) => {
  const [users] = await pool.execute(
    `SELECT id, full_name AS fullName, email, role, phone, specialty,
            appointment_duration_minutes AS appointmentDurationMinutes,
            IF(is_active = 1, TRUE, FALSE) AS isActive,
            IF(is_temporarily_unavailable = 1, TRUE, FALSE) AS isTemporarilyUnavailable,
            unavailability_reason AS unavailabilityReason, created_at AS createdAt
     FROM users ORDER BY full_name`,
  );
  return res.json({ users });
});

router.post(
  '/',
  [
    body('fullName').trim().isLength({ min: 2, max: 120 }),
    body('email').trim().isEmail().normalizeEmail(),
    body('password').isString().isLength({ min: 8, max: 72 }),
    body('role').isIn(['patient', 'doctor', 'admin']),
    body('phone').trim().notEmpty().withMessage('El teléfono es obligatorio.')
      .bail().custom(isPeruvianPhone)
      .withMessage('Ingresa un número peruano válido: móvil de 9 dígitos o fijo de 8; +51 es opcional.'),
    body('specialty').optional({ values: 'falsy' }).trim().isLength({ max: 120 }),
    validate,
  ],
  async (req, res) => {
    const passwordHash = await bcrypt.hash(req.body.password, 12);
    const [result] = await pool.execute(
      `INSERT INTO users (full_name, email, password_hash, role, phone, specialty)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        req.body.fullName,
        req.body.email,
        passwordHash,
        req.body.role,
        req.body.phone || null,
        req.body.specialty || null,
      ],
    );
    return res.status(201).json({ id: result.insertId, message: 'Usuario creado.' });
  },
);

router.put(
  '/:id',
  [
    param('id').isInt({ min: 1 }),
    body('fullName').optional().trim().isLength({ min: 2, max: 120 }),
    body('email').optional().trim().isEmail().normalizeEmail(),
    body('role').optional().isIn(['patient', 'doctor', 'admin']),
    body('phone').optional().trim().notEmpty().withMessage('El teléfono es obligatorio.')
      .bail().custom(isPeruvianPhone)
      .withMessage('Ingresa un número peruano válido: móvil de 9 dígitos o fijo de 8; +51 es opcional.'),
    body('specialty').optional({ values: 'falsy' }).trim().isLength({ max: 120 }),
    body('isActive').optional().isBoolean(),
    body('password').optional().isString().isLength({ min: 8, max: 72 }),
    validate,
  ],
  async (req, res) => {
    const targetId = Number(req.params.id);
    const [targets] = await pool.execute(
      'SELECT role, is_active FROM users WHERE id = ?',
      [targetId],
    );
    if (!targets.length) return res.status(404).json({ message: 'No se encontró ese usuario.' });
    if (targetId === req.user.id && req.body.role && req.body.role !== 'admin') {
      return res.status(400).json({ message: 'No puedes cambiar tu propio rol de administrador.' });
    }
    if (targetId === req.user.id && req.body.isActive === false) {
      return res.status(400).json({ message: 'No puedes desactivar tu propia cuenta.' });
    }
    const removesActiveAdmin = targets[0].role === 'admin'
      && targets[0].is_active
      && (req.body.role && req.body.role !== 'admin' || req.body.isActive === false);
    if (removesActiveAdmin) {
      const [admins] = await pool.execute(
        "SELECT COUNT(*) AS total FROM users WHERE role = 'admin' AND is_active = 1",
      );
      if (admins[0].total <= 1) {
        return res.status(409).json({ message: 'Debe permanecer al menos un administrador activo.' });
      }
    }
    const fields = {
      fullName: 'full_name',
      email: 'email',
      role: 'role',
      phone: 'phone',
      specialty: 'specialty',
      isActive: 'is_active',
    };
    const updates = [];
    const values = [];
    for (const [key, column] of Object.entries(fields)) {
      if (Object.hasOwn(req.body, key)) {
        updates.push(`${column} = ?`);
        values.push(key === 'isActive' ? Boolean(req.body[key]) : req.body[key] || null);
      }
    }
    if (req.body.password) {
      updates.push('password_hash = ?');
      values.push(await bcrypt.hash(req.body.password, 12));
    }
    if (!updates.length) return res.status(400).json({ message: 'No hay cambios para guardar.' });
    values.push(req.params.id);
    await pool.execute(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`, values);
    return res.json({ message: 'Usuario actualizado.' });
  },
);

router.delete('/:id', [param('id').isInt({ min: 1 }), validate], async (req, res) => {
  const targetId = Number(req.params.id);
  if (targetId === req.user.id) {
    return res.status(400).json({ message: 'No puedes desactivar tu propia cuenta.' });
  }
  const [targets] = await pool.execute('SELECT role, is_active FROM users WHERE id = ?', [targetId]);
  if (!targets.length) return res.status(404).json({ message: 'No se encontró ese usuario.' });
  if (targets[0].role === 'admin' && targets[0].is_active) {
    const [admins] = await pool.execute(
      "SELECT COUNT(*) AS total FROM users WHERE role = 'admin' AND is_active = 1",
    );
    if (admins[0].total <= 1) {
      return res.status(409).json({ message: 'Debe permanecer al menos un administrador activo.' });
    }
  }
  await pool.execute('UPDATE users SET is_active = 0 WHERE id = ?', [targetId]);
  return res.json({ message: 'Usuario desactivado.' });
});

module.exports = router;
