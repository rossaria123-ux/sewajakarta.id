FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package.json ./
COPY lib ./lib
COPY public ./public
COPY scripts ./scripts
COPY server.js ./
EXPOSE 3000
CMD ["node", "server.js"]
