const fs = require('node:fs');
const path = require('node:path');
const mysql = require('mysql2/promise');

async function main() {
  const databaseName = process.env.MYSQL_DATABASE || process.env.MYSQLDATABASE || 'consultorio';
  if (!/^[A-Za-z0-9_]+$/.test(databaseName)) {
    throw new Error('MYSQL_DATABASE solo puede contener letras, números y guion bajo.');
  }
  const appUser = process.env.MYSQL_USER || process.env.MYSQLUSER;
  const appPassword = process.env.MYSQL_PASSWORD || process.env.MYSQLPASSWORD;
  const adminUser = process.env.MYSQL_ADMIN_USER || 'root';
  const adminPassword = process.env.MYSQL_ADMIN_PASSWORD || process.env.MYSQL_ROOT_PASSWORD || appPassword;
  if (!appUser || !/^[A-Za-z0-9_]+$/.test(appUser) || !appPassword || !adminPassword) {
    throw new Error('Configura las credenciales administrativa y de aplicación de MySQL.');
  }
  const connection = await mysql.createConnection({
    host: process.env.MYSQL_HOST || process.env.MYSQLHOST,
    port: Number(process.env.MYSQL_PORT || process.env.MYSQLPORT || 3306),
    user: adminUser,
    password: adminPassword,
    multipleStatements: true,
    timezone: process.env.MYSQL_TIME_ZONE || '-05:00',
  });
  try {
    const databaseIdentifier = connection.escapeId(databaseName);
    const appUserIdentifier = connection.escapeId(appUser);
    const account = `${appUserIdentifier}@'%'`;
    await connection.query(`CREATE DATABASE IF NOT EXISTS ${databaseIdentifier} CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
    await connection.query(`CREATE USER IF NOT EXISTS ${account} IDENTIFIED BY ${connection.escape(appPassword)}`);
    await connection.query(`ALTER USER ${account} IDENTIFIED BY ${connection.escape(appPassword)}`);
    await connection.query(`GRANT ALL PRIVILEGES ON ${databaseIdentifier}.* TO ${account}`);
    await connection.query('FLUSH PRIVILEGES');
    const schema = fs.readFileSync(path.resolve(__dirname, '../sql/schema.sql'), 'utf8')
      .replace(/\bconsultorio\b/g, databaseName);
    await connection.query(schema);
    console.log('Esquema de Consultorio inicializado.');
    if (process.env.LOAD_DEMO_DATA === 'true') {
      if (process.env.NODE_ENV !== 'test') {
        throw new Error('LOAD_DEMO_DATA solo se permite en un entorno de pruebas.');
      }
      const seed = fs.readFileSync(path.resolve(__dirname, '../sql/seed.sql'), 'utf8')
        .replace(/\bconsultorio\b/g, databaseName);
      await connection.query(seed);
      console.log('Datos ficticios cargados para las pruebas.');
    }
  } finally {
    await connection.end();
  }
}

main().catch((error) => {
  console.error('No se pudo inicializar la base de datos:', error.message);
  process.exitCode = 1;
});
