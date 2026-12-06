FROM node:22-bookworm-slim AS builder

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY angular.json tsconfig.json tsconfig.app.json tailwind.config.js ./
COPY src ./src
COPY public ./public

ENV NODE_OPTIONS="--max-old-space-size=4096"
RUN npx ng build --configuration production

FROM nginx:1.27-alpine

RUN rm -rf /usr/share/nginx/html/*
COPY --from=builder /app/dist/CLSRC/browser /usr/share/nginx/html/csrlsc

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
