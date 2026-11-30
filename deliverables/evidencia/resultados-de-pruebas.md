# Resultados ejecutados

| Verificación | Resultado | Evidencia |
|---|---|---|
| Frontend unitario | Aprobado: 16/16 | `npm test -- --watch=false` |
| Build frontend | Aprobado con aviso de tamaño | `npm run build`; bundle inicial 640.83 kB, umbral 500 kB |
| Backend unitario | Aprobado: 3/3 | `node --test --test-concurrency=1 test/csrf.unit.test.js test/notification-delivery.unit.test.js` |
| Sintaxis backend | Aprobado | `node --check` para archivos backend revisados |
| Integración API + MySQL | Pendiente | El revisor bloqueó cambiar a modo test el servicio de producción; el intento local no tuvo una API/MySQL disponible. No se ejecutaron flujos de integración. |
| Railway deploy | Aprobado | Despliegue `SUCCESS`, réplica `1/1` activa |
| Health | Aprobado | `GET /api/health` -> `{"status":"ok"}` |
| MySQL privado | Aprobado por configuración | Sin dominio público ni TCP proxy; acceso desde la red privada Railway |

No se incluyeron capturas que contengan información personal. El proyecto no recibió registros de pacientes ni datos clínicos.

