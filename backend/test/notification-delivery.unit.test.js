const assert = require('node:assert/strict');
const { test } = require('node:test');
const { sendEmail } = require('../src/services/notification-delivery');

test('sends a plain text email through SendGrid', async (context) => {
  const previousKey = process.env.SENDGRID_API_KEY;
  const previousFrom = process.env.SENDGRID_FROM;
  process.env.SENDGRID_API_KEY = 'test-sendgrid-key';
  process.env.SENDGRID_FROM = 'verified@example.test';
  context.after(() => {
    if (previousKey === undefined) delete process.env.SENDGRID_API_KEY;
    else process.env.SENDGRID_API_KEY = previousKey;
    if (previousFrom === undefined) delete process.env.SENDGRID_FROM;
    else process.env.SENDGRID_FROM = previousFrom;
  });

  let request;
  context.mock.method(global, 'fetch', async (url, options) => {
    request = { url, options };
    return { ok: true, status: 202 };
  });

  await sendEmail({ recipient: 'patient@example.test', message: 'Tu cita fue confirmada.' });

  assert.equal(request.url, 'https://api.sendgrid.com/v3/mail/send');
  assert.equal(request.options.method, 'POST');
  assert.equal(request.options.headers.Authorization, 'Bearer test-sendgrid-key');
  assert.deepEqual(JSON.parse(request.options.body), {
    personalizations: [{ to: [{ email: 'patient@example.test' }] }],
    from: { email: 'verified@example.test' },
    subject: 'Aviso de tu cita médica',
    content: [{ type: 'text/plain', value: 'Tu cita fue confirmada.' }],
  });
});

test('reports SendGrid errors so the existing delivery retry flow can handle them', async (context) => {
  context.mock.method(global, 'fetch', async () => ({ ok: false, status: 401 }));

  await assert.rejects(
    sendEmail({ recipient: 'patient@example.test', message: 'Tu cita fue confirmada.' }),
    /Twilio SendGrid respondió HTTP 401\./,
  );
});
