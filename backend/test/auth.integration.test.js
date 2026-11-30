const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  TEST_PASSWORD,
  adminToken,
  createUser,
  login,
  registerPatient,
  request,
} = require('./helpers');

test('registration, authentication, and role protection persist across requests', async () => {
  const anonymousAppointments = await request('/appointments');
  assert.equal(anonymousAppointments.status, 401);

  const invalidLogin = await request('/auth/login', {
    method: 'POST',
    body: { email: 'admin@consultorio.local', password: 'wrong-password' },
  });
  assert.equal(invalidLogin.status, 401);
  assert.equal(Object.hasOwn(invalidLogin.data, 'token'), false);
  assert.equal(invalidLogin.setCookies.some((cookie) => cookie.startsWith('consultorio-session=')), false);

  const csrfRejected = await request('/auth/login', {
    method: 'POST',
    withCsrf: false,
    body: { email: 'admin@consultorio.local', password: 'wrong-password' },
  });
  assert.equal(csrfRejected.status, 403);
  const wrongOrigin = await request('/auth/logout', {
    method: 'POST',
    origin: 'https://attacker.example',
  });
  assert.equal(wrongOrigin.status, 403);

  const patient = await registerPatient(`auth-${Date.now()}`);
  assert.ok(patient.token);
  assert.equal(patient.password, TEST_PASSWORD);

  const patientLogin = await request('/auth/login', {
    method: 'POST',
    body: { email: patient.email, password: TEST_PASSWORD },
  });
  assert.equal(patientLogin.status, 200);
  assert.equal(Object.hasOwn(patientLogin.data, 'token'), false);
  assert.ok(patientLogin.setCookies.some((cookie) => /consultorio-session=.*HttpOnly/.test(cookie)));
  assert.ok(patientLogin.setCookies.some((cookie) => /consultorio-session=.*SameSite=Strict/.test(cookie)));

  const forbiddenUsers = await request('/users', { token: patient.token });
  assert.equal(forbiddenUsers.status, 403);

  const persistedAppointments = await request('/appointments', { token: patient.token });
  assert.equal(persistedAppointments.status, 200);
  assert.deepEqual(persistedAppointments.data.appointments, []);

  const authenticatedAgain = await login(patient.email);
  assert.equal(authenticatedAgain.user.email, patient.email);
});

test('deactivated doctors and administrators cannot log in or keep using existing sessions', async () => {
  const admin = await adminToken();
  const suffix = Date.now();
  const doctor = await createUser(admin, 'doctor', `Inactive doctor ${suffix}`);
  const anotherAdmin = await createUser(admin, 'admin', `Inactive admin ${suffix}`);

  for (const user of [doctor, anotherAdmin]) {
    const deactivated = await request(`/users/${user.id}`, {
      method: 'PUT',
      token: admin,
      body: { isActive: false },
    });
    assert.equal(deactivated.status, 200);

    const loginAttempt = await request('/auth/login', {
      method: 'POST',
      body: { email: user.email, password: TEST_PASSWORD },
    });
    assert.equal(loginAttempt.status, 401);
    assert.equal(loginAttempt.data.message, 'Correo o contraseña incorrectos.');

    const existingSession = await request('/auth/me', { token: user.token });
    assert.equal(existingSession.status, 401);
  }
});
