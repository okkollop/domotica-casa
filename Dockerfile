FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production DATA_DIR=/data PORT=8099
COPY package.json ./
COPY src ./src
COPY public ./public
VOLUME /data
EXPOSE 8099
USER node
CMD ["node", "src/server.js"]
