const mysql = require('mysql2/promise');

if (process.env.NODE_ENV === 'production') {
  const required = ['MYSQL_HOST', 'MYSQL_DATABASE', 'MYSQL_USER', 'MYSQL_PASSWORD'];
  const missing = required.filter((name) => !process.env[name]?.trim());
  if (missing.length) throw new Error(`Faltan variables de base de datos para producción: ${missing.join(', ')}.`);
}

const timeZone = process.env.MYSQL_TIME_ZONE || '-05:00';
if (!/^[+-](?:0\d|1[0-3]):[0-5]\d$|^[+-]14:00$/.test(timeZone)) {
  throw new Error('MYSQL_TIME_ZONE debe ser un desplazamiento válido, por ejemplo -05:00.');
}

const pool = mysql.createPool({
  host: process.env.MYSQL_HOST || 'localhost',
  port: Number(process.env.MYSQL_PORT || 3306),
  database: process.env.MYSQL_DATABASE || 'consultorio',
  user: process.env.MYSQL_USER || 'consultorio',
  password: process.env.MYSQL_PASSWORD || '',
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
