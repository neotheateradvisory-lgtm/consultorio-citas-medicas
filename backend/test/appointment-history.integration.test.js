const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  adminToken,
  createUser,
  nextWeekday,
  registerPatient,
  request,
  setDateAvailability,
} = require('./helpers');

test('confirmation, diagnosis, and authorized patient history persist with notifications', async () => {
  const admin = await adminToken();
  const doctor = await createUser(admin, 'doctor', `Attending ${Date.now()}`);
  const otherDoctor = await createUser(admin, 'doctor', `Other ${Date.now()}`);
  const patient = await registerPatient(`history-${Date.now()}`);
  const appointmentDate = nextWeekday(8);
  await setDateAvailability(admin, doctor.id, appointmentDate);

  const created = await request('/appointments', {
    method: 'POST',
    token: patient.token,
    body: { doctorId: doctor.id, appointmentDate, startTime: '09:00', reason: 'Prueba de historial' },
  });
  assert.equal(created.status, 201);

  const ownHistory = await request('/appointments', { token: patient.token });
  assert.equal(ownHistory.data.appointments.length, 1);
  assert.equal(ownHistory.data.appointments[0].status, 'pending');

  const forbiddenHistory = await request(`/appointments/patients/${patient.id}/history`);
  assert.equal(forbiddenHistory.status, 401);

  const wrongDoctorConfirm = await request(`/appointments/${created.data.id}/confirm`, {
    method: 'PATCH',
    token: otherDoctor.token,
    body: {},
  });
  assert.equal(wrongDoctorConfirm.status, 404);

  const confirmed = await request(`/appointments/${created.data.id}/confirm`, {
    method: 'PATCH',
    token: doctor.token,
    body: {},
  });
  assert.equal(confirmed.status, 200);

  const notifications = await request('/dashboard/notifications', { token: patient.token });
  assert.ok(notifications.data.notifications.some((notification) => notification.type === 'confirmed'));

  const completed = await request(`/appointments/${created.data.id}/complete`, {
    method: 'PATCH',
    token: doctor.token,
    body: {},
  });
  assert.equal(completed.status, 200);
  const diagnosis = await request(`/appointments/${created.data.id}/diagnosis`, {
    method: 'PATCH',
    token: doctor.token,
    body: { diagnosis: 'Diagnóstico generado para la prueba de integración.' },
  });
  assert.equal(diagnosis.status, 200);

  const authorizedHistory = await request(`/appointments/patients/${patient.id}/history`, {
    token: doctor.token,
  });
  assert.equal(authorizedHistory.status, 200);
  assert.equal(authorizedHistory.data.appointments[0].status, 'attended');
  assert.equal(
    authorizedHistory.data.appointments[0].diagnosis,
    'Diagnóstico generado para la prueba de integración.',
  );

  const unrelatedHistory = await request(`/appointments/patients/${patient.id}/history`, {
    token: otherDoctor.token,
  });
  assert.equal(unrelatedHistory.status, 403);

  const persistedPatientAppointments = await request('/appointments', { token: patient.token });
  assert.equal(persistedPatientAppointments.data.appointments[0].status, 'attended');
  assert.equal(
    persistedPatientAppointments.data.appointments[0].diagnosis,
    'Diagnóstico generado para la prueba de integración.',
  );
});
