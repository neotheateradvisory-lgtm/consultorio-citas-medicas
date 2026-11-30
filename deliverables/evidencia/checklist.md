# Evidencia y checklist de entrega

Fecha de verificación: 29 de noviembre de 2026 (America/Lima).

## Despliegue

- [x] Servicio `consultorio` desplegado desde la rama `codex/entregables-consultorio`.
- [x] Proyecto Railway `Public HTML Page`; la página de muestra `public-html` permanece activa.
- [x] MySQL 8 conectado a la aplicación mediante la red privada de Railway; no se creó un dominio público ni proxy TCP para MySQL.
- [x] Base de producción inicializada automáticamente al arrancar la API; no se cargó el seed ni cuentas de demostración.
- [x] `GET https://consultorio-production-afdd23d9.up.railway.app/api/health` devolvió `{"status":"ok"}`.
- [x] Una réplica activa y despliegue `SUCCESS` según el estado de Railway.

## Resultados de pruebas

- [x] Frontend: 2 archivos de prueba y 16 pruebas aprobadas.
- [x] Build Angular: completado. Aviso: el paquete inicial de 640.83 kB supera el presupuesto configurado de 500 kB por 140.83 kB.
- [x] Backend unitario: 3 pruebas aprobadas (firma CSRF y envío de correo).
- [ ] Backend de integración contra MySQL desechable: pendiente. El revisor automático bloqueó reutilizar temporalmente el servicio de producción con `NODE_ENV=test` y datos ficticios. No se ejecutaron esas pruebas sobre la base de producción.
- [x] `node --check` sobre backend y scripts: aprobado en revisión previa.

## Privacidad y tratamiento de datos

- [x] Entorno desplegado vacío, sin datos clínicos importados.
- [x] Cookie de sesión HttpOnly; Secure en producción; SameSite=Strict.
- [x] Token CSRF firmado requerido para solicitudes que modifican datos.
- [x] Permisos por rol aplicados en backend.
- [ ] Antes de usar datos reales: documentar finalidad y base legal; definir responsable y encargados; revisar avisos y ejercicio de derechos; establecer retención y eliminación; evaluar la inscripción del banco de datos ante la ANPD y transferencias internacionales; revisar contratos y controles del proveedor; configurar copias cifradas y verificar restauración; realizar evaluación de seguridad y privacidad.
- [ ] No interpretar el despliegue técnico como certificación de cumplimiento normativo.

## Enlaces oficiales consultados

- Reglamento de la Ley peruana de protección de datos personales: https://www.gob.pe/institucion/anpd/normas-legales/6554453-16-2024-jus
- Inscripción de bancos de datos personales ante la ANPD: https://www.gob.pe/8060-inscribir-banco-de-datos-en-el-registro-nacional-de-proteccion-de-datos-personales
- Seguridad de Railway: https://docs.railway.com/enterprise/security

