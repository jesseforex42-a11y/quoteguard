FROM node:22-alpine

WORKDIR /app

COPY package.json ./
COPY backend ./backend

ENV NODE_ENV=production
ENV PORT=8080

EXPOSE 8080

CMD ["node", "backend/src/server.mjs"]
