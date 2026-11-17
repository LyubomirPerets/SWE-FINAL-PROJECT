# Production image: the API plus the built React app, served from one origin.
#   docker build -t crm .
#   docker run --env-file .env.production -p 3000:3000 crm
# On start it applies any new migrations, then starts the server.

# --- Build: compile the backend and the frontend -------------------------------
FROM node:24-slim AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci
COPY frontend/package.json frontend/package-lock.json frontend/
RUN npm --prefix frontend ci

COPY . .
RUN npm run build && npm --prefix frontend run build

# --- Run: production dependencies and build output only ------------------------
FROM node:24-slim
ENV NODE_ENV=production PORT=3000
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY --from=build /app/frontend/dist ./frontend/dist

USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD node -e "fetch('http://localhost:'+process.env.PORT+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"

# exec so the server gets SIGTERM directly and shuts down cleanly.
CMD ["sh", "-c", "node dist/db/migrate.js && exec node dist/server.js"]
