const { randomUUID } = require('node:crypto');

const API_BASE_URL = process.env.API_BASE_URL || 'http://localhost:3001/api';
const ADMIN_EMAIL = 'admin@consultorio.local';
const DEMO_PASSWORD = 'Demo123!';
const TEST_PASSWORD = 'LocalTest123!';
let csrfToken = null;
let csrfCookie = null;

async function ensureCsrf() {
  if (csrfToken && csrfCookie) return;
  const response = await fetch(`${API_BASE_URL}/auth/csrf`);
  const data = await response.json();
  csrfToken = data.token;
  const cookies = response.headers.getSetCookie?.() || [];
  csrfCookie = cookies.map((cookie) => cookie.split(';')[0]).find((cookie) => cookie.startsWith('consultorio-csrf=')) || null;
  if (!csrfToken || !csrfCookie) throw new Error('The CSRF endpoint did not issue a token and cookie.');
}

async function request(path, { token, method = 'GET', body, withCsrf = true, origin } = {}) {
  const unsafeMethod = !['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase());
  if (unsafeMethod && withCsrf) await ensureCsrf();
  const headers = {};
  const cookies = [];
  if (token) cookies.push(`consultorio-session=${token}`);
  if (csrfCookie) cookies.push(csrfCookie);
  if (cookies.length) headers.Cookie = cookies.join('; ');
  if (unsafeMethod && withCsrf) headers['X-CSRF-Token'] = csrfToken;
  if (origin) headers.Origin = origin;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(`${API_BASE_URL}${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { message: text };
    }
  }
  const setCookies = response.headers.getSetCookie?.() || [];
  return { status: response.status, data, setCookies };
}

async function login(email, password = TEST_PASSWORD) {
  const result = await request('/auth/login', {
    method: 'POST',
    body: { email, password },
  });
  if (result.status !== 200) {
    throw new Error(`Login failed (${result.status}): ${result.data?.message || 'unknown error'}`);
  }
  const sessionCookie = result.setCookies
    .map((cookie) => cookie.split(';')[0])
    .find((cookie) => cookie.startsWith('consultorio-session='));
  if (!sessionCookie) throw new Error('Login did not issue a session cookie.');
  return { ...result.data, token: sessionCookie.slice('consultorio-session='.length) };
}

async function adminToken() {
  return (await login(ADMIN_EMAIL, DEMO_PASSWORD)).token;
}

function uniqueEmail(prefix) {
  const safePrefix = prefix.toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 20);
  return `${safePrefix}-${randomUUID()}@test.local`;
}

async function createUser(token, role, prefix) {
  const user = {
    fullName: `Test ${prefix}`,
    email: uniqueEmail(prefix.toLowerCase()),
    password: TEST_PASSWORD,
    role,
    ...(role === 'doctor' ? { specialty: 'Prueba automatizada' } : {}),
  };
  const result = await request('/users', { method: 'POST', token, body: user });
  if (result.status !== 201) {
    throw new Error(`Could not create ${role} (${result.status}): ${JSON.stringify(result.data)}`);
  }
  return { ...user, id: result.data.id, token: (await login(user.email)).token };
}

async function registerPatient(prefix) {
  const patient = {
    fullName: `Paciente ${prefix}`,
    email: uniqueEmail(prefix.toLowerCase()),
    password: TEST_PASSWORD,
    phone: '',
  };
  const result = await request('/auth/register', { method: 'POST', body: patient });
  if (result.status !== 201) {
    throw new Error(`Could not register patient (${result.status}): ${result.data?.message || 'unknown error'}`);
  }
  return { ...patient, id: result.data.user.id, token: (await login(patient.email)).token };
}

function consultorioDate(daysOffset = 0) {
  const timeZone = process.env.MYSQL_TIME_ZONE || '-05:00';
  const match = /^([+-])((?:0\d|1[0-3]):[0-5]\d|14:00)$/.exec(timeZone);
  if (!match) throw new Error('MYSQL_TIME_ZONE debe ser un desplazamiento válido para las pruebas.');
  const direction = match[1] === '-' ? -1 : 1;
  const [hours, minutes] = match[2].split(':').map(Number);
  const offsetMinutes = direction * (hours * 60 + minutes);
  const date = new Date(Date.now() + offsetMinutes * 60_000);
  date.setUTCDate(date.getUTCDate() + daysOffset);
  return date.toISOString().slice(0, 10);
}

function nextWeekday(daysAhead = 7) {
  const date = new Date(`${consultorioDate(daysAhead)}T00:00:00.000Z`);
  while (date.getUTCDay() === 0 || date.getUTCDay() === 6) {
    date.setUTCDate(date.getUTCDate() + 1);
  }
  return date.toISOString().slice(0, 10);
}

async function setDateAvailability(token, doctorId, date) {
  const availability = [{
    date,
    startTime: '09:00',
    endTime: '17:00',
  }];
  const result = await request('/availability', {
    method: 'PUT',
    token,
    body: { doctorId, startDate: date, endDate: date, availability },
  });
  if (result.status !== 200) {
    throw new Error(`Could not set doctor availability (${result.status}): ${result.data?.message || 'unknown error'}`);
  }
}

module.exports = {
  TEST_PASSWORD,
  adminToken,
  consultorioDate,
  createUser,
  login,
  nextWeekday,
  registerPatient,
  request,
  setDateAvailability,
};
