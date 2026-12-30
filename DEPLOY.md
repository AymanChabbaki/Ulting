# Deploy Ulting at reports.ultex.ma

This package uses two containers: a FastAPI backend and an Nginx frontend. The frontend serves the React build and forwards `/api/` unchanged to FastAPI, including streamed Strategist replies. Only the frontend is published, on `172.17.0.1:8310`. Your existing `ultex_workflow-nginx-proxy-1` terminates HTTPS and forwards this domain to that port. Existing sites and their `/api/` routes keep their own server blocks.

## 1. Prerequisites

- Create the DNS A record for `reports.ultex.ma` pointing to the server.
- Confirm the server has Docker Compose **2.30 or newer** with `docker compose version`. The `raw` env-file format preserves `$` in bcrypt hashes and other secrets.
- Confirm that `172.17.0.1` is the host bridge address used by your current Nginx proxy, and that port `8310` is free. It is distinct from the ports in your supplied `docker ps` output.
- Copy this project into its own server directory, for example `/home/ultex/ulting`. Keep it separate from `/home/ultex/ultex_workflow`.

## 2. Configure secrets on the server

From the Ulting project directory, create `.env.local` from `.env.example` and set `META_ACCESS_TOKEN`, `DASHBOARD_USER`, `DASHBOARD_PASSWORD`, `SESSION_SECRET`, and `OPENAI_API_KEY` if you want the AI features. Use the current System User token with access to the intended ad accounts. Restrict the file with `chmod 600 .env.local`. Do not put the file in Git or send it with a Docker build context; `.dockerignore` excludes it.

`DASHBOARD_PASSWORD` may be a bcrypt hash. Compose's `format: raw` preserves its `$` characters. Do not wrap the value in quote characters in `.env.local`; raw mode passes those quotes literally. The Compose file forces `SESSION_COOKIE_SECURE=true` and `CORS_ORIGINS=https://reports.ultex.ma` for production, regardless of the local defaults in `.env.local`.

If this server already has Ulting-generated images, videos, or an ad-change log, migrate them into the persistent `ulting_data` volume after the first start. New files are stored at `/data/generated` and `/data/changes.jsonl` inside the backend container. The volume survives container rebuilds and restarts. Keep a backup of it because the ad-change log is the record of write operations. After copying existing files into `/data`, set their owner to UID/GID `10001:10001` so the backend can keep writing them.

## 3. Build and start Ulting

These commands start the project; run them only when you intend to launch it:

```bash
cd /home/ultex/ulting
docker compose config --quiet
docker compose up -d --build
docker compose ps
curl -fsS http://172.17.0.1:8310/api/health
```

The health response should show `metaTokenConfigured: true` and `loginConfigured: true`. The backend has no public host port. The frontend port is bound to the Docker bridge address, so the existing proxy can reach it without opening another public port.

## 4. Add the domain to the existing proxy

Your proxy config is `/home/ultex/ultex_workflow/infra/nginx-prod.conf`. Its container already mounts `/home/ultex/ultex_workflow/infra/ssl` at `/etc/nginx/ssl` and host `/etc/letsencrypt` at the same path in the container. It does **not** mount `/var/www/certbot`. Create the challenge directory on the host:

```bash
mkdir -p /home/ultex/ultex_workflow/infra/ssl/acme-webroot/.well-known/acme-challenge
```

Append only `deploy/reports-http.conf` to the existing Nginx config. Its challenge location uses `/etc/nginx/ssl/acme-webroot` inside the proxy. Do not add the HTTPS block yet. Test and reload:

```bash
docker exec ultex_workflow-nginx-proxy-1 nginx -t
docker exec ultex_workflow-nginx-proxy-1 nginx -s reload
```

Check that the public challenge URL reaches the shared directory:

```bash
printf 'ok\n' > /home/ultex/ultex_workflow/infra/ssl/acme-webroot/.well-known/acme-challenge/check
curl -fsS http://reports.ultex.ma/.well-known/acme-challenge/check
```

The response must be `ok`. Then issue the certificate without interrupting the running proxy:

```bash
docker run --rm -it --name ult-certbot \
  -v /etc/letsencrypt:/etc/letsencrypt \
  -v /var/lib/letsencrypt:/var/lib/letsencrypt \
  -v /home/ultex/ultex_workflow/infra/ssl/acme-webroot:/var/www/certbot \
  certbot/certbot certonly --webroot -w /var/www/certbot -d reports.ultex.ma
```

Follow the Certbot prompts for a contact email and terms. Certbot stores the certificate in host `/etc/letsencrypt`, which the proxy already mounts. Check that the proxy can see both files:

```bash
docker exec ultex_workflow-nginx-proxy-1 ls -l /etc/letsencrypt/live/reports.ultex.ma/
```

Only now append `deploy/reports-https.conf` to `nginx-prod.conf`, then test and reload the proxy again. The TLS block forwards every path to the Ulting frontend on port 8310. Ulting's own Nginx sends `/api/` to FastAPI without the workflow app's `/api/v1/` rewrite. Both proxy layers disable response buffering for the Strategist stream.

Set up renewal using the same three volume mounts and `certbot/certbot renew`, followed by a proxy reload after a successful renewal. Check whether the server already has a Certbot timer or renewal job before adding another.

## Brand files and image quality

`brand/` is bind-mounted read-only into the backend, so you can edit `brand/persona.md` or replace `brand/logo.jpeg` on the server and the next generation picks it up — no rebuild, no restart. The first file in `brand/` (alphabetically) is the default logo. The background-removed version is cached under `/data/logo-cache` and regenerated automatically when the file changes.

For the best logo fidelity, put a high-resolution PNG of the logo in `brand/` (2000px wide or more, or a PNG exported from the vector original). The current `logo.jpeg` is 770px wide, so the "Universal Logistics & Trade Experts" tagline is only about 6px tall in the source — no model or overlay can render it sharper than that.

Image generation defaults to `gpt-image-2.5-flare` at quality `max`, the only model family whose quality goes above `high`. Override with `OPENAI_IMAGE_MODEL` in `.env.local`. Max-quality images can take a minute or more; both proxy layers allow 300 seconds.

## 5. Verify after HTTPS is live

```bash
curl -fsS https://reports.ultex.ma/api/health
curl -I https://reports.ultex.ma/
docker compose ps
```

Sign in through `https://reports.ultex.ma`, open an account and verify the audit, Strategist stream, Creative gallery, and Ad manager plan view. Do not apply an ad change just as a smoke test. In browser developer tools, the session cookie should be `HttpOnly`, `Secure`, and `SameSite=Lax`. The Meta and OpenAI tokens must never appear in browser requests or the frontend build.

For later updates, rebuild with `docker compose up -d --build` from the Ulting directory. Back up the `ulting_data` volume before upgrades. To inspect failures, use `docker compose logs --tail=100 backend frontend`.

## ULTEx Social Studio

The authenticated route is `/social`. The browser talks only to
`/api/social/*` via the FastAPI session gateway. The Node 22 publishing service
has no public port and requires a separate internal gateway secret. It stores
drafts, media, OAuth credentials and the queue in a private persistent bind mount.

On the deployment host, **before rebuilding**, provision
`social-studio/private/gateway.env` (one line: `SOCIAL_GATEWAY_SECRET=<random 32-byte hex secret>`);
`social-studio/private/.env` (publication credentials only, initially
`SOCIAL_LIVE_PUBLISH=false`); and `social-studio/private/data/` for media,
`posts.json`, and `youtube-oauth.json`. Transfer existing credentials directly
through an authorized secure channel, never Git. The local desktop migration
copies only draft records and their media, not previously approved schedules,
into the ignored private folder. Transfer that folder securely; do not activate
two live workers against the same accounts. On Linux, restrict file permissions,
ensure the worker UID 1000 can read/write the data directory, and restrict the
gateway and token files to administrators. Back up the private folder securely.

If desired, generate a gateway secret on the deployment host:
```bash
umask 077
mkdir -p social-studio/private/data
printf 'SOCIAL_GATEWAY_SECRET=%s\n' "$(openssl rand -hex 32)" > social-studio/private/gateway.env
sudo chown -R 1000:1000 social-studio/private/data
```

Then follow the existing Compose rebuild procedure. Apply the updated
`/api/social/new` location from `deploy/reports-https.conf` to the existing
HTTPS proxy server block and test/reload Nginx if uploads above 25 MB are needed.
The frontend proxy allows 250 MB media; the public proxy retains 25 MB until
this location is applied. Do not append a duplicate server block.

Check that `/api/social/state` rejects unauthenticated requests, then sign in
and open `/social`. Verify credentials against the official platform accounts.
With live publishing disabled, create an image draft and approve it manually;
confirm nothing is posted. Enable `SOCIAL_LIVE_PUBLISH=true` in the private
.env only after checking credentials and obtaining publication approval.
A new explicit live approval is required for each item. LinkedIn remains a manual calendar handoff; Instagram automatic publishing supports video
Reels only. TikTok direct publishing becomes available after account authorization
and URL property verification (see social-studio/README.md). Credential presence does not establish token validity.
