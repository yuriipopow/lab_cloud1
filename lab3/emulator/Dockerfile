# Емулятор не має npm-залежностей, тому npm install не потрібен
FROM node:22.23.4-bookworm-slim

ENV NODE_ENV=production
WORKDIR /usr/src/emulator

COPY package.json config.json ./
COPY src/ ./src/

USER node

# Адреса і ключ передаються під час запуску: -e API_URL=… -e API_KEY=…
CMD ["node", "src/index.js"]
