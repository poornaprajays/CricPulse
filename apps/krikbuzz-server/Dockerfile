FROM node:22-alpine

WORKDIR /app

COPY apps/krikbuzz-server/package.json ./
RUN npm install --omit=dev

COPY apps/krikbuzz-server/src ./src
COPY infra/database/migrations/add_krikbuzz_live.sql /infra/database/migrations/add_krikbuzz_live.sql

ENV NODE_ENV=production
EXPOSE 4000

CMD ["node", "src/index.js"]
