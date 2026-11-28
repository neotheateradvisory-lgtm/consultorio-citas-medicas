const fs = require('node:fs');
const path = require('node:path');
const mysql = require('mysql2/promise');

async function main() {
  const connection = await mysql.createConnection({
    host: process.env.MYSQL_HOST || process.env.MYSQLHOST,
    port: Number(process.env.MYSQL_PORT || process.env.MYSQLPORT || 3306),
    database: process.env.MYSQL_DATABASE || process.env.MYSQLDATABASE,
    user: process.env.MYSQL_USER || process.env.MYSQLUSER,
    password: process.env.MYSQL_PASSWORD || process.env.MYSQLPASSWORD,
    multipleStatements: true,
    timezone: process.env.MYSQL_TIME_ZONE || '-05:00',
  });
  try {
    const schema = fs.readFileSync(path.resolve(__dirname, '../sql/schema.sql'), 'utf8');
    await connection.query(schema);
    console.log('Esquema de Consultorio inicializado.');
  } finally {
    await connection.end();
  }
}

main().catch((error) => {
  console.error('No se pudo inicializar la base de datos:', error.message);
  process.exitCode = 1;
});
