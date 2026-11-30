const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createCsrfToken, isValidCsrfToken } = require('../src/middleware/csrf');

test('CSRF tokens are signed and tampering is rejected', () => {
  const token = createCsrfToken();
  assert.equal(isValidCsrfToken(token), true);
  assert.equal(isValidCsrfToken(`${token.slice(0, -1)}x`), false);
  assert.equal(isValidCsrfToken(''), false);
});
