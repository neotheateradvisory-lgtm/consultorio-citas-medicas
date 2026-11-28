const assert = require('node:assert/strict');
const { test } = require('node:test');
const pool = require('../src/config/database');
const { sendReminders } = require('../src/services/reminders');

test('notifies only the upcoming appointment of an unavailable doctor within ten minutes', async (context) => {
  const appointment = {
    id: 21,
    patientId: 31,
    doctorId: 41,
    appointmentDate: '2026-12-03',
    startTime: '09:20:00',
    reason: 'Emergencia médica',
  };
  const queries = [];
  const statements = [];
  const connection = {
    beginTransaction: async () => {},
    query: async (sql) => {
      queries.push(sql);
      return sql.includes('unavailability_reason') ? [[appointment], []] : [[], []];
    },
    execute: async (sql, values) => {
      statements.push({ sql, values });
      if (sql.includes('FOR UPDATE')) return [[{ id: appointment.doctorId }], []];
      return [sql.includes('UPDATE appointments') ? { affectedRows: 1 } : {}, []];
    },
    commit: async () => {},
    rollback: async () => {},
    release: () => {},
  };
  context.mock.method(pool, 'getConnection', async () => connection);

  await sendReminders();

  assert.match(queries[1], /DATE_ADD\(NOW\(\), INTERVAL 10 MINUTE\)/);
  assert.equal(statements.filter(({ sql }) => sql.includes('UPDATE appointments')).length, 1);
  const notification = statements.find(({ sql }) => sql.includes('INSERT INTO notifications'));
  assert.ok(notification);
  assert.equal(notification.values[0], appointment.patientId);
  assert.equal(notification.values[1], appointment.id);
  assert.match(notification.values[2], /2026-12-03 a las 09:20/);
  assert.match(notification.values[2], /Motivo: Emergencia médica/);
});

test('does not send a duplicate notice when the appointment was already changed', async (context) => {
  const appointment = {
    id: 22,
    patientId: 32,
    doctorId: 42,
    appointmentDate: '2026-12-03',
    startTime: '09:20:00',
    reason: null,
  };
  const statements = [];
  const connection = {
    beginTransaction: async () => {},
    query: async (sql) => [sql.includes('unavailability_reason') ? [appointment] : [], []],
    execute: async (sql) => {
      statements.push(sql);
      if (sql.includes('FOR UPDATE')) return [[{ id: appointment.doctorId }], []];
      return [{ affectedRows: 0 }, []];
    },
    commit: async () => {},
    rollback: async () => {},
    release: () => {},
  };
  context.mock.method(pool, 'getConnection', async () => connection);

  await sendReminders();

  assert.equal(statements.filter((sql) => sql.includes('INSERT INTO notifications')).length, 0);
});
