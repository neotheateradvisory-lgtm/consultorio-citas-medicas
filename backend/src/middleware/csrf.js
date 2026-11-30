const { createHmac, randomBytes, timingSafeEqual } = require('node:crypto');
const { CSRF_COOKIE, cookieOptions, readCookie } = require('../utils/cookies');

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function csrfSignature(nonce) {
  return createHmac('sha256', process.env.JWT_SECRET || 'consultorio-test-csrf-secret')
    .update(nonce)
    .digest('hex');
}

function createCsrfToken() {
  const nonce = randomBytes(32).toString('hex');
  return `${nonce}.${csrfSignature(nonce)}`;
}

function safeEqual(left, right) {
  const leftBuffer = Buffer.from(left || '');
  const rightBuffer = Buffer.from(right || '');
  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
}

function isValidCsrfToken(token) {
  if (typeof token !== 'string') return false;
  const [nonce, signature, extra] = token.split('.');
  return Boolean(nonce && signature && !extra && safeEqual(signature, csrfSignature(nonce)));
}

function csrfProtection(req, res, next) {
  if (SAFE_METHODS.has(req.method.toUpperCase())) return next();

  const expectedOrigin = process.env.FRONTEND_ORIGIN || 'http://localhost:4200';
  const origin = req.get('origin');
  if (origin) {
    try {
      if (new URL(origin).origin !== new URL(expectedOrigin).origin) {
        return res.status(403).json({ message: 'El origen de la solicitud no está permitido.' });
      }
    } catch {
      return res.status(403).json({ message: 'El origen de la solicitud no está permitido.' });
    }
  }

  const cookieToken = readCookie(req, CSRF_COOKIE);
  const headerToken = req.get('x-csrf-token');
  if (!cookieToken || !headerToken || !safeEqual(cookieToken, headerToken) || !isValidCsrfToken(headerToken)) {
    return res.status(403).json({ message: 'La verificación de seguridad de la solicitud falló. Recarga la página e inténtalo nuevamente.' });
  }
  return next();
}

function issueCsrfToken(req, res) {
  const token = createCsrfToken();
  res.cookie(CSRF_COOKIE, token, cookieOptions({ httpOnly: false }));
  res.set('Cache-Control', 'no-store');
  return res.json({ token });
}

module.exports = { createCsrfToken, csrfProtection, isValidCsrfToken, issueCsrfToken };
