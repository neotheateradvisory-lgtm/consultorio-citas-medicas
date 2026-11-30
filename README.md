# Consultorio

Aplicación web para que pacientes agenden y consulten sus citas y para que el personal administre horarios, usuarios y seguimiento médico.

## Tecnologías

- **Frontend:** Angular 22 y Angular Material
- **API:** Node.js, Express, JWT, bcrypt y express-validator
- **Base de datos:** MySQL 8.4

## Requisitos

- Node.js `22.22.3+`, `24.15+` o `26+` y npm (rangos requeridos por Angular 22)
- Docker Desktop con Docker Compose, o una instancia local de MySQL 8.4

## Inicio rápido en desarrollo

1. Inicia MySQL. Docker Compose crea el esquema y carga los datos de demostración la primera vez:

   ```powershell
   docker compose up -d database
   ```

2. Crea la configuración local de la API y reemplaza el secreto JWT de ejemplo por uno propio de al menos 32 caracteres:

   ```powershell
   Copy-Item backend\.env.example backend\.env
   ```

   Docker publica la base del proyecto en `localhost:3307` para evitar conflictos con MySQL local. Si cambias ese puerto en `docker-compose.yml`, actualiza `MYSQL_PORT` en `backend\.env` para que coincidan.

   Para una instancia local de MySQL sin Docker, ejecuta `backend\sql\schema.sql` y luego `backend\sql\seed.sql` con una cuenta que pueda crear tablas y usuarios. Crea además el usuario de base de datos configurado en `backend\.env` y concédele acceso a `consultorio`.

3. En una terminal, instala e inicia la API:

   ```powershell
   Set-Location backend
   npm install
   npm run dev
   ```

4. En otra terminal, instala e inicia Angular:

   ```powershell
   Set-Location frontend
   npm install
   npm start
   ```

5. Abre <http://localhost:4200>. La API está disponible en <http://localhost:3000/api>.

### Cuentas locales de demostración

El script de inicialización de la base de datos crea estas cuentas para desarrollo:

- Administrador: `admin@consultorio.local`
- Médico: `laura@consultorio.local`
- Contraseña para ambas: `Demo123!`

El registro desde la pantalla crea cuentas de paciente. No uses las credenciales de demostración ni los secretos locales en producción.

> Los scripts de inicialización de MySQL solo se ejecutan cuando se crea el volumen por primera vez. Si necesitas reiniciar una base local desechable y volver a cargar el esquema, usa `docker compose down -v` y luego `docker compose up -d database`. Este comando elimina todos los datos del volumen local.

## Preparación para producción

Esta configuración ayuda a preparar el despliegue, pero no reemplaza una revisión de seguridad y privacidad. La API debe ejecutarse detrás de un proxy HTTPS y el frontend debe servir `/api` hacia la API. El build de producción ya usa esa ruta relativa; el modo desarrollo sigue apuntando a `localhost:3000`.

1. Copia `backend\.env.production.example` a `backend\.env` en el servidor y reemplaza **todos** los valores `CAMBIAR_...` por secretos aleatorios únicos. No subas ese archivo al repositorio. `NODE_ENV=production` hace que la API rechace el inicio si falta una variable esencial o si el origen del frontend no usa HTTPS.
2. Inicia únicamente la base de datos de producción con `docker compose --env-file backend/.env -f docker-compose.production.yml up -d database`. El puerto queda ligado a `127.0.0.1`, no expuesto a Internet. El compose de producción no publica datos de demo ni ejecuta el seed. Mantén la base y la API en el mismo servidor privado; si se usan servidores distintos, configura una red privada y actualiza `MYSQL_HOST`.
3. En una base nueva, carga `backend/sql/schema.sql` con un usuario administrativo temporal. Registra la cuenta inicial desde la pantalla y, con acceso SQL restringido, asígnale el rol de administración con `UPDATE users SET role = 'admin' WHERE email = 'correo-de-la-clinica';`. Cambia la contraseña temporal antes del despliegue. No cargues `backend/sql/seed.sql` en producción: contiene credenciales públicas de demostración. Para bases existentes, respalda primero y aplica solo las migraciones pendientes en orden.
4. Antes de atender pacientes, configura copias de seguridad cifradas fuera del servidor y verifica una restauración. Conserva un plan de recuperación, monitoreo de errores y alertas de disponibilidad.
5. Define quién puede consultar diagnósticos e historiales, cuánto tiempo se conservan y cómo se atienden solicitudes de privacidad. Solicita una revisión de seguridad y privacidad adecuada para datos médicos reales.

La aplicación conserva los avisos dentro de la bandeja. Además, el backend puede enviar correos mediante Twilio SendGrid y SMS mediante Twilio Messaging. La integración queda desactivada hasta configurar sus credenciales y `NOTIFICATION_CHANNELS`; requiere la migración `005_notification_delivery_queue.sql`. Configura `NOTIFICATION_CHANNELS=email`, `sms` o `email,sms`, más `SENDGRID_API_KEY`/`SENDGRID_FROM` o `TWILIO_ACCOUNT_SID`/`TWILIO_FROM_NUMBER` y una pareja `TWILIO_API_KEY_SID`/`TWILIO_API_KEY_SECRET` (preferida) o `TWILIO_AUTH_TOKEN`. SendGrid requiere verificar el remitente; la verificación de una dirección individual sirve para pruebas, mientras que Twilio recomienda autenticar un dominio para producción. El canal SMS envía únicamente un recordatorio de cita una hora antes y solo a teléfonos móviles peruanos; los fijos se excluyen. Los avisos externos se reintentan hasta cinco veces y una caída del proveedor no cancela la cita.

La implementación usa la [API de correo de Twilio SendGrid](https://www.twilio.com/docs/sendgrid/api-reference/mail-send/mail-send) y [mensajes de Twilio](https://www.twilio.com/docs/messaging/api). Las claves API restringidas de Twilio se autentican con su SID y secreto, además del SID de la cuenta. En modo de prueba, verifica los números receptores. Twilio no permite cuerpos SMS personalizados en cuentas Trial; como el consultorio genera el texto del recordatorio automáticamente, no actives el canal en producción hasta que la cuenta pueda enviar ese mensaje.

Antes de activar un canal, informa a los pacientes y al personal sobre esos avisos y confirma que el consultorio cuenta con su autorización para usar esos datos de contacto. Configura las credenciales en el gestor de secretos del servidor, nunca en el frontend ni en el repositorio. La integración no envía WhatsApp. La sesión usa una cookie `HttpOnly`, `Secure` en producción y `SameSite=Strict`; las operaciones que modifican información requieren un token CSRF firmado. Estas medidas técnicas no reemplazan una revisión de privacidad, seguridad ni de las transferencias de datos.

Build de frontend para producción:

```powershell
Set-Location frontend
npm ci
npm run build
```

El `Dockerfile` de la raíz compila Angular, empaqueta la API y sirve ambas desde el mismo servicio, manteniendo `/api` en el mismo dominio. Al iniciar el contenedor, `backend/scripts/initialize-database.js` crea el esquema idempotente antes de arrancar la API; no carga las cuentas de demostración.

## Despliegue en Railway

El servicio web se construye desde el `Dockerfile` de la raíz. La base MySQL debe permanecer en la red privada del mismo proyecto; no crees un dominio TCP público para ella. Railway publica el servicio web con HTTPS y la API comparte el mismo origen bajo `/api`.

Configura `MYSQL_HOST`, `MYSQL_PORT`, `MYSQL_DATABASE`, `MYSQL_USER` y `MYSQL_PASSWORD` en el servicio web con referencias a las variables del servicio MySQL. Añade `JWT_SECRET` aleatorio de 32 caracteres o más, `FRONTEND_ORIGIN` con el origen HTTPS del dominio web, `NODE_ENV=production`, `TRUST_PROXY=true` y `MYSQL_TIME_ZONE=-05:00`. Mantén `NOTIFICATION_CHANNELS` vacío hasta que se revisen y configuren los proveedores. No cargues `backend/sql/seed.sql` en producción. El endpoint `/api/health` comprueba la conexión a MySQL.

## Funcionalidad

- Registro e inicio de sesión; el registro público solo permite crear pacientes.
- Roles de administrador, médico y paciente con verificación de permisos en la API.
- Reserva, cancelación y reprogramación de citas con validación de horarios y prevención de doble reserva concurrente.
- Si un médico bloquea una fecha u hora con citas activas, el bloqueo se guarda, las citas afectadas quedan marcadas para reprogramación y sus pacientes reciben una notificación en pantalla para elegir otro horario. La cita original se conserva hasta que el paciente la reprograme o cancele.
- El administrador también puede marcar temporalmente indispuesto a un médico sin desactivar su cuenta. Mientras permanezca así, no aparecerá para nuevas reservas. Las citas futuras se conservan; si sigue indispuesto cuando falten 10 minutos para una cita, se solicita reprogramarla y se notifica al paciente con el motivo. Si el médico vuelve antes, la cita original continúa normalmente; al marcarlo disponible, también se restauran las citas que ya se habían señalado y todavía no se habían reprogramado.
- Horarios disponibles calculados según la disponibilidad registrada para cada fecha, la duración de consulta, las citas activas y los bloqueos de fecha/hora. Las disponibilidades no se repiten automáticamente en otras semanas. Las reservas se serializan por médico para evitar conflictos simultáneos.
- Estados de cita: `pending` (pendiente), `confirmed` (confirmada), `cancelled` (cancelada), `attended` (atendida) y `no_show` (inasistencia). Solo el personal puede confirmar; las citas confirmadas pueden marcarse atendidas.
- Historial de citas con diagnósticos; médicos registran el diagnóstico al completar la consulta.
- Disponibilidad por fecha y médico, en franjas de 30 minutos; la pantalla muestra fechas reales, no permite editar fechas pasadas y permite navegar semanas futuras. Los bloqueos de día completo o de intervalos son excepciones para fechas puntuales. En la gestión de bloqueos se muestran las franjas disponibles según la duración de la cita; se desmarcan las que no se atenderán y se pueden marcar todas o bloquear el día completo.
- Acceso de pacientes solo a su propio historial; médicos solo pueden consultar historiales de pacientes que hayan atendido, y administradores pueden consultar todos.
- Recordatorios dentro de la aplicación para citas que comienzan en la siguiente hora; la bandeja se actualiza automáticamente mientras la sesión está abierta.
- Dashboard con citas del día, consultas completadas, inasistencias y cuentas activas.
- Administración de usuarios, actualización de perfil y bandeja de notificaciones.

Los horarios se interpretan en la hora local del consultorio. Los recordatorios se muestran dentro de la aplicación y se pueden enviar por correo/SMS cuando esos canales estén habilitados; WhatsApp no está integrado.
La API usa `MYSQL_TIME_ZONE` para alinear fechas y horas con el consultorio; el valor predeterminado es `-05:00` y debe ajustarse si el consultorio está en otra zona horaria.

### Actualizar una base de datos existente

Si la base ya existía antes de esta versión, conserva primero un respaldo y aplica las migraciones pendientes en orden; no es necesario ejecutarlas en una base nueva inicializada con `schema.sql`:

```powershell
Get-Content -Raw backend\sql\migrations\001_appointment_states_and_availability_blocks.sql | docker compose exec -T database mysql -uconsultorio -pconsultorio_dev consultorio
Get-Content -Raw backend\sql\migrations\002_patient_reschedule_required.sql | docker compose exec -T database mysql -uconsultorio -pconsultorio_dev consultorio
Get-Content -Raw backend\sql\migrations\003_temporary_doctor_unavailability.sql | docker compose exec -T database mysql -uconsultorio -pconsultorio_dev consultorio
Get-Content -Raw backend\sql\migrations\004_date_specific_availability.sql | docker compose exec -T database mysql -uconsultorio -pconsultorio_dev consultorio
Get-Content -Raw backend\sql\migrations\005_notification_delivery_queue.sql | docker compose exec -T database mysql -uconsultorio -pconsultorio_dev consultorio
```

La migración `001` crea la tabla de bloqueos y convierte los estados anteriores `scheduled` y `completed` a `confirmed` y `attended`; `002` agrega una marca de reprogramación; `003` agrega la indisponibilidad temporal y el aviso anticipado; `004` convierte la disponibilidad semanal existente a fechas restantes de esta semana y desactiva su repetición futura; y `005` crea la cola de entrega de SMS y correo. Ejecuta únicamente las migraciones pendientes, en orden, con un respaldo previo. Si MySQL está instalado localmente en vez de Docker, ejecuta cada archivo pendiente con tu cliente MySQL conectado a la base `consultorio`.

## Rutas principales de la API

| Método | Ruta | Acceso |
|---|---|---|
| `POST` | `/api/auth/register` | Público; solo pacientes |
| `POST` | `/api/auth/login` | Público |
| `GET` | `/api/auth/me` | Autenticado |
| `GET`, `POST` | `/api/appointments` | Autenticado / paciente o administrador |
| `PATCH` | `/api/appointments/:id/reschedule` | Paciente propietario o administrador |
| `DELETE` | `/api/appointments/:id` | Paciente propietario o administrador |
| `PATCH` | `/api/appointments/:id/confirm` | Médico asignado o administrador |
| `PATCH` | `/api/appointments/:id/complete` | Médico asignado o administrador |
| `PATCH` | `/api/appointments/:id/no-show` | Médico asignado o administrador |
| `PATCH` | `/api/appointments/:id/diagnosis` | Médico asignado o administrador |
| `GET` | `/api/appointments/patients/:patientId/history` | Médico autorizado o administrador |
| `GET`, `PUT` | `/api/availability?startDate=&endDate=` | Médico / administrador; disponibilidad para fechas específicas |
| `GET` | `/api/availability/doctors` | Autenticado |
| `PATCH` | `/api/availability/doctors/:doctorId/unavailability` | Administrador |
| `GET` | `/api/availability/slots?doctorId=&date=` | Autenticado |
| `GET`, `POST` | `/api/availability/blocks` | Médico / administrador |
| `DELETE` | `/api/availability/blocks/:id` | Médico propietario o administrador |
| `GET`, `POST`, `PUT`, `DELETE` | `/api/users` | Administrador |
| `PATCH` | `/api/users/me` | Autenticado |
| `GET` | `/api/dashboard/metrics` | Médico / administrador |
| `GET` | `/api/dashboard/notifications` | Autenticado |

El navegador recibe la sesión en una cookie `HttpOnly`; el token no aparece en el cuerpo JSON. Los clientes de API también pueden autenticarse con `Authorization: Bearer <token>`. Toda solicitud que modifica datos debe incluir el token firmado de `GET /api/auth/csrf` en `X-CSRF-Token` y la cookie CSRF emitida por esa misma ruta. Las respuestas de error usan un mensaje común y, para validaciones, incluyen los campos que deben corregirse.

También están disponibles los alias en español solicitados para citas y usuarios: `/api/citas` equivale a `/api/appointments`, y `/api/usuarios` equivale a `/api/users`, con los mismos métodos, autenticación y permisos.

## Comprobaciones

```powershell
Set-Location frontend
npm run build
npm test -- --watch=false

Set-Location ..\backend
npm test
npm start
```

Las pruebas de integración del backend usan la API en ejecución y una base MySQL desechable ya inicializada con el esquema y los datos de demostración. Inicia la API de pruebas en el puerto `3001`, configurando `MYSQL_DATABASE` para esa base, y en otra terminal ejecuta:

```powershell
Set-Location backend
$env:API_BASE_URL = 'http://localhost:3001/api'
npm test
```

La suite crea cuentas y citas para verificar permisos, bloqueos, concurrencia, confirmaciones, diagnósticos e historial. Esos datos permanecen en la base configurada; **no la apuntes a una base con datos reales**. La aplicación requiere una instancia MySQL disponible para ejecutar los flujos completos. La prueba de salud `GET /api/health` también comprueba la conexión a la base de datos.

Desde la raíz también están disponibles `npm run build:frontend` y `npm run test:frontend`. La suite unitaria de backend verifica la firma CSRF y el envío de notificaciones; la suite de integración requiere que `API_BASE_URL` apunte a una API de pruebas conectada a una base MySQL desechable distinta de producción.

## Notas de seguridad

- Cambia los secretos y las contraseñas de demostración antes de cualquier despliegue.
- Configura `FRONTEND_ORIGIN` con el origen exacto del frontend.
- El token JWT permanece en una cookie `HttpOnly`, `Secure` en producción y `SameSite=Strict`; el frontend envía un token CSRF firmado en cada operación que modifica datos. La aplicación aún requiere una revisión de seguridad y privacidad antes de manejar historiales clínicos reales.
- Esta versión es un punto de partida académico, no sustituye una revisión de cumplimiento, seguridad ni protección de datos médicos para uso real.
