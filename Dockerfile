FROM node:24-alpine AS build
WORKDIR /app

COPY backend/package.json backend/package-lock.json ./backend/
RUN npm ci --prefix backend
COPY frontend/package.json frontend/package-lock.json ./frontend/
RUN npm ci --prefix frontend

COPY backend ./backend
COPY frontend ./frontend
RUN npm --prefix frontend run build

FROM node:24-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production

COPY backend/package.json backend/package-lock.json ./backend/
RUN npm ci --omit=dev --prefix backend
COPY backend/src ./backend/src
COPY backend/scripts ./backend/scripts
COPY backend/sql/schema.sql ./backend/sql/schema.sql
COPY backend/sql/seed.sql ./backend/sql/seed.sql
COPY --from=build /app/frontend/dist/frontend/browser ./frontend/dist/frontend/browser

EXPOSE 3000
CMD ["sh", "-c", "node backend/scripts/initialize-database.js && if [ \"$NODE_ENV\" = \"test\" ]; then exec node backend/src/server.js; else unset MYSQL_ADMIN_USER MYSQL_ADMIN_PASSWORD MYSQL_ROOT_PASSWORD && exec node backend/src/server.js; fi"]
