const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  adminToken,
  consultorioDate,
  createUser,
  nextWeekday,
  registerPatient,
  request,
  setDateAvailability,
} = require('./helpers');

test('availability applies only to configured dates and past dates are rejected', async () => {
  const admin = await adminToken();
  const doctor = await createUser(admin, 'doctor', `Date availability ${Date.now()}`);
  const appointmentDate = nextWeekday(7);
  await setDateAvailability(admin, doctor.id, appointmentDate);

  const configuredDate = await request(
    `/availability?doctorId=${doctor.id}&startDate=${appointmentDate}&endDate=${appointmentDate}`,
    { token: admin },
  );
  assert.deepEqual(configuredDate.data.availability.map(({ date, startTime, endTime }) => ({
    date,
    startTime,
    endTime,
  })), [{ date: appointmentDate, startTime: '09:00', endTime: '17:00' }]);

  const followingWeek = new Date(`${appointmentDate}T00:00:00Z`);
  followingWeek.setUTCDate(followingWeek.getUTCDate() + 7);
  const followingWeekDate = followingWeek.toISOString().slice(0, 10);
  const unconfiguredDateSlots = await request(
    `/availability/slots?doctorId=${doctor.id}&date=${followingWeekDate}`,
    { token: admin },
  );
  assert.deepEqual(unconfiguredDateSlots.data.slots, []);

  const pastDate = consultorioDate(-1);
  const pastAvailability = await request('/availability', {
    method: 'PUT',
    token: admin,
    body: {
      doctorId: doctor.id,
      startDate: pastDate,
      endDate: pastDate,
      availability: [{ date: pastDate, startTime: '09:00', endTime: '17:00' }],
    },
  });
  assert.equal(pastAvailability.status, 400);
  assert.match(pastAvailability.data.message, /fechas pasadas/);
});

test('blocks reject reservations and concurrent bookings cannot claim the same slot', async () => {
  const admin = await adminToken();
  const doctor = await createUser(admin, 'doctor', `Booking ${Date.now()}`);
  const firstPatient = await registerPatient(`first-${Date.now()}`);
  const secondPatient = await registerPatient(`second-${Date.now()}`);
  const appointmentDate = nextWeekday(7);
  await setDateAvailability(admin, doctor.id, appointmentDate);

  const anonymousSlots = await request(
    `/availability/slots?doctorId=${doctor.id}&date=${appointmentDate}`,
  );
  assert.equal(anonymousSlots.status, 401);

  const fullDayBlock = await request('/availability/blocks', {
    method: 'POST',
    token: admin,
    body: { doctorId: doctor.id, blockDate: appointmentDate, reason: 'Prueba de bloqueo total' },
  });
  assert.equal(fullDayBlock.status, 201);

  const blockedSlots = await request(
    `/availability/slots?doctorId=${doctor.id}&date=${appointmentDate}`,
    { token: admin },
  );
  assert.deepEqual(blockedSlots.data.slots, []);

  const blockedBooking = await request('/appointments', {
    method: 'POST',
    token: firstPatient.token,
    body: { doctorId: doctor.id, appointmentDate, startTime: '09:00' },
  });
  assert.equal(blockedBooking.status, 409);

  const removeFullDayBlock = await request(`/availability/blocks/${fullDayBlock.data.id}`, {
    method: 'DELETE',
    token: admin,
  });
  assert.equal(removeFullDayBlock.status, 200);

  const partialBlock = await request('/availability/blocks', {
    method: 'POST',
    token: admin,
    body: {
      doctorId: doctor.id,
      blockDate: appointmentDate,
      startTime: '09:00',
      endTime: '10:00',
    },
  });
  assert.equal(partialBlock.status, 201);
  const partiallyBlockedSlots = await request(
    `/availability/slots?doctorId=${doctor.id}&date=${appointmentDate}`,
    { token: admin },
  );
  assert.ok(!partiallyBlockedSlots.data.slots.includes('09:00'));

  const removePartialBlock = await request(`/availability/blocks/${partialBlock.data.id}`, {
    method: 'DELETE',
    token: admin,
  });
  assert.equal(removePartialBlock.status, 200);

  const bookingRequests = await Promise.all([
    request('/appointments', {
      method: 'POST',
      token: firstPatient.token,
      body: { doctorId: doctor.id, appointmentDate, startTime: '09:00' },
    }),
    request('/appointments', {
      method: 'POST',
      token: secondPatient.token,
      body: { doctorId: doctor.id, appointmentDate, startTime: '09:00' },
    }),
  ]);
  assert.deepEqual(bookingRequests.map(({ status }) => status).sort(), [201, 409]);

  const persisted = await request('/appointments', { token: admin });
  const doctorAppointments = persisted.data.appointments.filter(
    (appointment) => appointment.doctorId === doctor.id && appointment.appointmentDate === appointmentDate,
  );
  assert.equal(doctorAppointments.length, 1);
  assert.equal(doctorAppointments[0].status, 'pending');

  const cancelled = await request(`/appointments/${doctorAppointments[0].id}`, {
    method: 'DELETE',
    token: admin,
  });
  assert.equal(cancelled.status, 200);
  const afterCancellation = await request('/appointments', { token: admin });
  assert.equal(
    afterCancellation.data.appointments.find((appointment) => appointment.id === doctorAppointments[0].id).status,
    'cancelled',
  );
});

test('one request creates multiple blocking intervals and notifies patients in each interval', async () => {
  const admin = await adminToken();
  const doctor = await createUser(admin, 'doctor', `Multi block ${Date.now()}`);
  const patient = await registerPatient(`multi-block-${Date.now()}`);
  const appointmentDate = nextWeekday(8);
  await setDateAvailability(admin, doctor.id, appointmentDate);

  const bookings = await Promise.all(['09:00', '11:00'].map((startTime) => request('/appointments', {
    method: 'POST',
    token: patient.token,
    body: { doctorId: doctor.id, appointmentDate, startTime },
  })));
  assert.deepEqual(bookings.map(({ status }) => status), [201, 201]);

  const created = await request('/availability/blocks', {
    method: 'POST',
    token: admin,
    body: {
      doctorId: doctor.id,
      blockDate: appointmentDate,
      blocks: [
        { startTime: '09:00', endTime: '10:00' },
        { startTime: '11:00', endTime: '12:00' },
      ],
    },
  });
  assert.equal(created.status, 201);
  assert.equal(created.data.ids.length, 2);

  const listed = await request(
    `/availability/blocks?doctorId=${doctor.id}&blockDate=${appointmentDate}`,
    { token: admin },
  );
  assert.deepEqual(
    listed.data.blocks.map(({ startTime, endTime }) => ({ startTime, endTime })),
    [
      { startTime: '09:00', endTime: '10:00' },
      { startTime: '11:00', endTime: '12:00' },
    ],
  );

  const appointments = await request('/appointments', { token: patient.token });
  for (const booking of bookings) {
    const affected = appointments.data.appointments.find(({ id }) => id === booking.data.id);
    assert.equal(Boolean(affected.rescheduleRequired), true);
  }
  const notifications = await request('/dashboard/notifications', { token: patient.token });
  assert.equal(
    notifications.data.notifications.filter(({ type }) => type === 'rescheduled').length,
    2,
  );

  const overlapping = await request('/availability/blocks', {
    method: 'POST',
    token: admin,
    body: {
      doctorId: doctor.id,
      blockDate: appointmentDate,
      blocks: [
        { startTime: '13:00', endTime: '14:00' },
        { startTime: '13:30', endTime: '14:30' },
      ],
    },
  });
  assert.equal(overlapping.status, 400);
});

test('temporary doctor unavailability blocks new bookings without rescheduling future appointments', async () => {
  const admin = await adminToken();
  const doctor = await createUser(admin, 'doctor', `Temporary unavailability ${Date.now()}`);
  const patient = await registerPatient(`temporary-unavailability-${Date.now()}`);
  const appointmentDate = nextWeekday(8);
  await setDateAvailability(admin, doctor.id, appointmentDate);

  const booking = await request('/appointments', {
    method: 'POST',
    token: patient.token,
    body: { doctorId: doctor.id, appointmentDate, startTime: '09:00' },
  });
  assert.equal(booking.status, 201);

  const unavailable = await request(`/availability/doctors/${doctor.id}/unavailability`, {
    method: 'PATCH',
    token: admin,
    body: { isUnavailable: true, reason: 'Emergencia médica' },
  });
  assert.equal(unavailable.status, 200);

  const existingSession = await request('/auth/me', { token: doctor.token });
  assert.equal(existingSession.status, 200);
  assert.equal(Boolean(existingSession.data.user.isTemporarilyUnavailable), true);
  const doctorLogin = await request('/auth/login', {
    method: 'POST',
    body: { email: doctor.email, password: doctor.password },
  });
  assert.equal(doctorLogin.status, 200);

  const patientDoctors = await request('/availability/doctors', { token: patient.token });
  assert.ok(!patientDoctors.data.doctors.some(({ id }) => id === doctor.id));
  const adminDoctors = await request('/availability/doctors', { token: admin });
  assert.equal(
    Boolean(adminDoctors.data.doctors.find(({ id }) => id === doctor.id).isTemporarilyUnavailable),
    true,
  );

  const unavailableSlots = await request(
    `/availability/slots?doctorId=${doctor.id}&date=${appointmentDate}`,
    { token: patient.token },
  );
  assert.deepEqual(unavailableSlots.data.slots, []);
  const rejectedBooking = await request('/appointments', {
    method: 'POST',
    token: patient.token,
    body: { doctorId: doctor.id, appointmentDate, startTime: '10:00' },
  });
  assert.equal(rejectedBooking.status, 409);
  assert.match(rejectedBooking.data.message, /Emergencia médica/);

  const appointmentsDuringLeave = await request('/appointments', { token: patient.token });
  const keptAppointment = appointmentsDuringLeave.data.appointments.find(({ id }) => id === booking.data.id);
  assert.equal(keptAppointment.status, 'pending');
  assert.equal(Boolean(keptAppointment.rescheduleRequired), false);

  const restored = await request(`/availability/doctors/${doctor.id}/unavailability`, {
    method: 'PATCH',
    token: admin,
    body: { isUnavailable: false },
  });
  assert.equal(restored.status, 200);
  const availableSlots = await request(
    `/availability/slots?doctorId=${doctor.id}&date=${appointmentDate}`,
    { token: patient.token },
  );
  assert.ok(!availableSlots.data.slots.includes('09:00'));
  assert.ok(availableSlots.data.slots.includes('09:30'));

  const appointmentsAfterReturn = await request('/appointments', { token: patient.token });
  const returnedAppointment = appointmentsAfterReturn.data.appointments.find(({ id }) => id === booking.data.id);
  assert.equal(returnedAppointment.status, 'pending');
  assert.equal(Boolean(returnedAppointment.rescheduleRequired), false);
});

test('blocking a booked slot flags it for patient rescheduling and notifies the patient', async () => {
  const admin = await adminToken();
  const doctor = await createUser(admin, 'doctor', `Reschedule ${Date.now()}`);
  const patient = await registerPatient(`reschedule-${Date.now()}`);
  const appointmentDate = nextWeekday(7);
  await setDateAvailability(admin, doctor.id, appointmentDate);

  const booking = await request('/appointments', {
    method: 'POST',
    token: patient.token,
    body: { doctorId: doctor.id, appointmentDate, startTime: '09:00' },
  });
  assert.equal(booking.status, 201);

  const block = await request('/availability/blocks', {
    method: 'POST',
    token: admin,
    body: {
      doctorId: doctor.id,
      blockDate: appointmentDate,
      startTime: '09:00',
      endTime: '10:00',
      reason: 'Horario médico reservado para otra actividad',
    },
  });
  assert.equal(block.status, 201);

  const patientAppointments = await request('/appointments', { token: patient.token });
  const affected = patientAppointments.data.appointments.find((appointment) => appointment.id === booking.data.id);
  assert.ok(affected);
  assert.equal(Boolean(affected.rescheduleRequired), true);

  const blockedSlots = await request(
    `/availability/slots?doctorId=${doctor.id}&date=${appointmentDate}`,
    { token: admin },
  );
  assert.ok(!blockedSlots.data.slots.includes('09:00'));
  assert.ok(!blockedSlots.data.slots.includes('09:30'));
  assert.ok(blockedSlots.data.slots.includes('10:00'));

  const notifications = await request('/dashboard/notifications', { token: patient.token });
  assert.ok(notifications.data.notifications.some(
    (notification) => notification.appointmentId === booking.data.id
      && notification.type === 'rescheduled',
  ));

  const confirmBlocked = await request(`/appointments/${booking.data.id}/confirm`, {
    method: 'PATCH',
    token: doctor.token,
    body: {},
  });
  assert.equal(confirmBlocked.status, 404);

  const rescheduled = await request(`/appointments/${booking.data.id}/reschedule`, {
    method: 'PATCH',
    token: patient.token,
    body: { doctorId: doctor.id, appointmentDate, startTime: '10:00' },
  });
  assert.equal(rescheduled.status, 200);

  const updatedAppointments = await request('/appointments', { token: patient.token });
  const updated = updatedAppointments.data.appointments.find((appointment) => appointment.id === booking.data.id);
  assert.equal(updated.startTime, '10:00');
  assert.equal(Boolean(updated.rescheduleRequired), false);
  assert.equal(updated.status, 'pending');
});

test('simultaneous booking and block never leave an unflagged appointment in the blocked slot', async () => {
  const admin = await adminToken();
  const doctor = await createUser(admin, 'doctor', `Race ${Date.now()}`);
  const patient = await registerPatient(`race-${Date.now()}`);
  const appointmentDate = nextWeekday(8);
  await setDateAvailability(admin, doctor.id, appointmentDate);

  const [booking, block] = await Promise.all([
    request('/appointments', {
      method: 'POST',
      token: patient.token,
      body: { doctorId: doctor.id, appointmentDate, startTime: '09:00' },
    }),
    request('/availability/blocks', {
      method: 'POST',
      token: admin,
      body: {
        doctorId: doctor.id,
        blockDate: appointmentDate,
        startTime: '09:00',
        endTime: '10:00',
      },
    }),
  ]);
  assert.ok([201, 409].includes(booking.status));
  assert.equal(block.status, 201);

  const patientAppointments = await request('/appointments', { token: patient.token });
  const affected = patientAppointments.data.appointments.find(
    (appointment) => appointment.appointmentDate === appointmentDate
      && appointment.startTime === '09:00',
  );
  if (booking.status === 201) {
    assert.ok(affected);
    assert.equal(Boolean(affected.rescheduleRequired), true);
  } else {
    assert.equal(affected, undefined);
  }
});
