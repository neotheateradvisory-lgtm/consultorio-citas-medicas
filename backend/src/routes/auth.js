const { Router } = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { body } = require('express-validator');
const pool = require('../config/database');
const validate = require('../middleware/validation');
const { authenticate } = require('../middleware/auth');
const { isPeruvianPhone } = require('../utils/contact-validation');
const { clearSessionCookie, setSessionCookie } = require('../utils/cookies');
const { csrfProtection, issueCsrfToken } = require('../middleware/csrf');

const router = Router();

router.get('/csrf', issueCsrfToken);

router.post(
  '/register',
  [
    body('fullName').trim().isLength({ min: 2, max: 120 }),
    body('email').trim().isEmail().normalizeEmail(),
    body('password').isString().isLength({ min: 8, max: 72 }),
    body('phone').trim().notEmpty().withMessage('El teléfono es obligatorio.')
      .bail().custom(isPeruvianPhone)
      .withMessage('Ingresa un número peruano válido: móvil de 9 dígitos o fijo de 8; +51 es opcional.'),
    validate,
  ],
  async (req, res) => {
    const { fullName, email, password, phone } = req.body;
    const passwordHash = await bcrypt.hash(password, 12);
    const [result] = await pool.execute(
      `INSERT INTO users (full_name, email, password_hash, role, phone)
       VALUES (?, ?, ?, 'patient', ?)`,
      [fullName, email, passwordHash, phone || null],
    );
    const [users] = await pool.execute(
      'SELECT id, full_name, email, role, specialty FROM users WHERE id = ?',
      [result.insertId],
    );
    return res.status(201).json({ user: users[0] });
  },
);

router.post(
  '/login',
  [
    body('email').trim().isEmail().normalizeEmail(),
    body('password').isString().notEmpty(),
    validate,
  ],
  async (req, res) => {
    const [users] = await pool.execute(
      `SELECT id, full_name AS fullName, email, password_hash, role, phone, specialty,
              IF(is_active = 1, TRUE, FALSE) AS isActive,
              IF(is_temporarily_unavailable = 1, TRUE, FALSE) AS isTemporarilyUnavailable,
              unavailability_reason AS unavailabilityReason
       FROM users WHERE email = ?`,
      [req.body.email],
    );
    const user = users[0];
    if (!user || !user.isActive || !(await bcrypt.compare(req.body.password, user.password_hash))) {
      return res.status(401).json({ message: 'Correo o contraseña incorrectos.' });
    }
    const token = jwt.sign(
      { sub: user.id },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRES_IN || '8h' },
    );
    setSessionCookie(res, token);
    delete user.password_hash;
    delete user.isActive;
    return res.json({ user });
  },
);

router.get('/me', authenticate, (req, res) => res.json({ user: req.user }));
router.post('/logout', csrfProtection, (req, res) => {
  clearSessionCookie(res);
  return res.json({ message: 'Sesión cerrada.' });
});

module.exports = router;
