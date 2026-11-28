const mysql = require('mysql2/promise');

if (process.env.NODE_ENV === 'production') {
  const required = [
    ['MYSQL_HOST', 'MYSQLHOST'],
    ['MYSQL_DATABASE', 'MYSQLDATABASE'],
    ['MYSQL_USER', 'MYSQLUSER'],
    ['MYSQL_PASSWORD', 'MYSQLPASSWORD'],
  ];
  const missing = required
    .filter((names) => !names.some((name) => process.env[name]?.trim()))
    .map(([name]) => name);
  if (missing.length) throw new Error(`Faltan variables de base de datos para producción: ${missing.join(', ')}.`);
}

const timeZone = process.env.MYSQL_TIME_ZONE || '-05:00';
const host = process.env.MYSQL_HOST || process.env.MYSQLHOST || 'localhost';
const port = process.env.MYSQL_PORT || process.env.MYSQLPORT || 3306;
const database = process.env.MYSQL_DATABASE || process.env.MYSQLDATABASE || 'consultorio';
const user = process.env.MYSQL_USER || process.env.MYSQLUSER || 'consultorio';
const password = process.env.MYSQL_PASSWORD || process.env.MYSQLPASSWORD || '';
if (!/^[+-](?:0\d|1[0-3]):[0-5]\d$|^[+-]14:00$/.test(timeZone)) {
  throw new Error('MYSQL_TIME_ZONE debe ser un desplazamiento válido, por ejemplo -05:00.');
}

const pool = mysql.createPool({
  host,
  port: Number(port),
  database,
  user,
  password,
  waitForConnections: true,
  connectionLimit: 10,
  dateStrings: true,
  timezone: timeZone,
});

pool.on('connection', (connection) => {
  connection.query(`SET time_zone = '${timeZone}'`, (error) => {
    if (error) {
      console.error(`Could not set the MySQL session time zone to ${timeZone}:`, error);
      connection.destroy();
    }
  });
});

module.exports = pool;
