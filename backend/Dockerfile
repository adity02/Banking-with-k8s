FROM node:latest

RUN apt-get update && apt-get install -y curl

WORKDIR /app
COPY . .
RUN npm install && npm run build

EXPOSE 4000 22
# No USER instruction: container runs as root
CMD ["node", "dist/server.js"]
