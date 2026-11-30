const jwt = require('jsonwebtoken');
const pool = require('../config/database');
const { SESSION_COOKIE, readCookie } = require('../utils/cookies');

async function authenticate(req, res, next) {
  const authorization = req.get('authorization') || '';
  const [scheme, token] = authorization.split(' ');
  const sessionToken = scheme === 'Bearer' && token ? token : readCookie(req, SESSION_COOKIE);

  if (!sessionToken) {
    return res.status(401).json({ message: 'Debes iniciar sesión para continuar.' });
  }

  try {
    const payload = jwt.verify(sessionToken, process.env.JWT_SECRET);
    const [users] = await pool.execute(
      `SELECT id, full_name AS fullName, email, role, phone, specialty,
              IF(is_active = 1, TRUE, FALSE) AS isActive,
              IF(is_temporarily_unavailable = 1, TRUE, FALSE) AS isTemporarilyUnavailable,
              unavailability_reason AS unavailabilityReason
       FROM users WHERE id = ?`,
      [payload.sub],
    );
    if (!users.length || !users[0].isActive) {
      return res.status(401).json({ message: 'La sesión ya no es válida.' });
    }
    req.user = users[0];
    return next();
  } catch (error) {
    if (error.name === 'JsonWebTokenError' || error.name === 'TokenExpiredError') {
      return res.status(401).json({ message: 'La sesión no es válida o ha expirado.' });
    }
    return next(error);
  }
}

function allowRoles(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ message: 'No tienes permisos para realizar esta acción.' });
    }
    return next();
  };
}

module.exports = { authenticate, allowRoles };
