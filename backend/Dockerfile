FROM node:latest

RUN apt-get update && apt-get install -y --no-install-recommends curl

WORKDIR /app
COPY . .
RUN npm install && npm run build

EXPOSE 4000
USER node
CMD ["node", "dist/server.js"]
