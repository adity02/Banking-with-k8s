<<<<<<< HEAD
FROM node:20-alpine AS build

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM node:20-alpine AS runtime

ENV NODE_ENV=production
WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=build /app/dist ./dist

USER node
EXPOSE 4000

CMD ["npm", "start"]
=======
FROM node:latest

RUN apt-get update && apt-get install -y --no-install-recommends curl

WORKDIR /app
COPY . .
RUN npm install && npm run build

EXPOSE 4000
USER node
CMD ["node", "dist/server.js"]
>>>>>>> 77ab9157b4c136d05fa05c5a7db0a31a71723b4b
