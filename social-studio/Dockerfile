FROM node:22-alpine
WORKDIR /app
COPY --chown=node:node server.mjs official.mjs tiktok.mjs authorize-tiktok.mjs ./
USER node
ENV SOCIAL_HOST=0.0.0.0 SOCIAL_PORT=4179 DATA_DIR=/data
EXPOSE 4179
CMD ["node", "server.mjs"]
