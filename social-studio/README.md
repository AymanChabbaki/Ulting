# Social Studio publishing worker

The React page at /social uses the existing reports session, with a private
FastAPI-to-Node gateway. No provider tokens are returned to the client.

For local development, start the worker deliberately with Node 22+:
`node social-studio/server.mjs` from the repository root. Start the reports
backend and frontend using their existing README instructions. The worker reads
the gitignored private/gateway.env and private/.env locally; the backend reads
the same gateway file. The default worker address is 127.0.0.1:4179.
Do not start the local or server worker with live publishing enabled until
destination identities are verified. For production, see ../DEPLOY.md.

## Account verification and published post removal

The Accounts tab checks whether the Facebook Page token represents the configured
Page. A 401 or OAuth code 190 requires renewing/replacing the Page token, not
retrying the upload. Generate a Page access token for the ULTEx Page with
`pages_manage_posts`, `pages_read_engagement` and `pages_show_list`, then place
it in the private server .env as `FACEBOOK_PAGE_TOKEN`. Never commit tokens.
Recreate the worker after changing environment variables.

Published Facebook and YouTube results retain the official remote ID and permit explicit,
per-destination removal; existing receipts are migrated on demand. The original
media and queue history are retained. A deletion without explicit API success is
not marked deleted. Instagram deletion is manual: open @ult.ex and record removal
only after deleting the exact post on Instagram. That record is not API verified.
Instagram publishing is unchanged. LinkedIn's Posts API
supports DELETE for a known post URN with appropriate organization access, but
remains manual until the app receives Community Management access and OAuth is
implemented.

YouTube deletion uses the stored video ID (or an exact legacy YouTube watch URL),
refreshes the existing OAuth authorization, verifies the approved channel and
checks ownership of that particular video before calling YouTube Data API
`videos.delete`. Only HTTP 204 is recorded as a confirmed deletion. The
original media and queue history remain available. Upload-only authorization
(`youtube.upload`) is insufficient: reauthorize the same LogiStrait channel with
`https://www.googleapis.com/auth/youtube.force-ssl` (or an existing eligible
`youtube` scope), save the refreshed OAuth credentials to the private data
file, and never commit them. If the video was removed outside Social Studio or
is inaccessible, no deletion is attempted. The queue's Check YouTube video action
distinguishes a missing ID from a channel or authorization error. The Accounts
tab verifies the deletion scope and approved channel without modifying videos.
If the video was manually removed, record that fact separately; it is not an API
confirmed deletion. Never bypass the ownership check.

To renew the existing desktop OAuth grant, deliberately run
`node social-studio/authorize-youtube.mjs` on the PC with the private OAuth
file, open the displayed Google authorization link, and choose the existing
LogiStrait channel. The helper verifies the channel and scope before replacing
the refresh token, does not print tokens and never changes another channel.
Transfer only the private updated `youtube-oauth.json` to the production
worker data directory via a secure authorized connection.

The isolated YouTube deletion unit test uses fake credentials and mocked HTTP:
`node --test social-studio/youtube-delete.test.mjs`.

## TikTok Business Accounts API (ULTEx Social Studio)

App ID: 7724732023017275399. This uses the approved Business Accounts API,
not the advertiser authorization flow or the separate Content Posting API.
Only @ul.tex is authorized. The worker verifies the username before publishing,
refreshes the token privately, and sends MP4/MOV videos or JPG/WebP single photos
(up to 20 MB for photos). Posts are public, own-brand promotions only; the
reviewer must explicitly confirm this before approving live scheduling.
The provider may reject invalid dimensions, codecs or duration.

On production, add the actual TikTok app secret to the existing ignored
`social-studio/private/.env` using an editor (do not paste it in chat, Git, or a command):

```dotenv
TIKTOK_APP_SECRET=<secret from TikTok Business API app details>
```

Rebuild the services after pushing/pulling the code, then run interactively:

```bash
docker compose up -d --build
docker compose exec social-studio node authorize-tiktok.mjs authorize
```

Open the printed URL in a browser logged in to @ul.tex, review and approve the
requested account-identification and video.publish scopes, and paste the full
redirected address into that same terminal (not chat). The one-time code is
exchanged server-side and the username checked before storing tokens. Then:

```bash
docker compose exec social-studio node authorize-tiktok.mjs property-add
docker compose exec social-studio node authorize-tiktok.mjs property-verify
```

The approved URL prefix is https://reports.ultex.ma/tiktok-media/. The helper
installs an exact public verification proof within this prefix. The frontend
proxies only that prefix to the worker; ordinary private media and API endpoints
remain authenticated. Signed media URLs expire after one hour and only serve
the approved TikTok post. Verify HTTPS and do not bypass certificate warnings.
If property-add says the property already exists, inspect the existing property
with the TikTok portal/API and verify rather than deleting or recreating it.

Open Social Studio > Accounts & setup > Check TikTok connection. Once verified,
create a new draft, select TikTok, review the content and confirmation, and
explicitly approve live publishing. Use Check TikTok post status on the receipt;
submission does not mean public visibility. No automatic test post is sent.
TikTok Business Accounts API does not expose a published-post deletion endpoint.
Use **Delete on TikTok (manual)** to open the exact post (or profile until
its ID is resolved) and remove it in TikTok. After resolving the post ID,
Social Studio can record your explicit manual removal report, but the remote
status remains submitted and the report is not API-verified. No remote
delete is attempted. The separate TikTok for Developers video.manage scope
is documented but is not exposed in the current Business app.

Mocked standalone unit test (no live network):
`node --test social-studio/tiktok.test.mjs`.
