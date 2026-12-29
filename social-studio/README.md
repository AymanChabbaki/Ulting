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

Published Meta and YouTube results now retain the official remote ID and permit explicit,
per-destination removal; existing receipts are migrated on demand. The original
media and queue history are retained. A deletion without explicit API success is
not marked deleted. Instagram requires Facebook Login, access to the connected
Page, `instagram_basic` and `instagram_manage_contents`. Optionally configure a
dedicated `INSTAGRAM_DELETE_ACCESS_TOKEN`; otherwise the publishing token is used.
A permission failure must be fixed in Meta before retrying. LinkedIn's Posts API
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
is inaccessible, no deletion is attempted until ownership can be verified.

To renew the existing desktop OAuth grant, deliberately run
`node social-studio/authorize-youtube.mjs` on the PC with the private OAuth
file, open the displayed Google authorization link, and choose the existing
LogiStrait channel. The helper verifies the channel and scope before replacing
the refresh token, does not print tokens and never changes another channel.
Transfer only the private updated `youtube-oauth.json` to the production
worker data directory via a secure authorized connection.

The isolated YouTube deletion unit test uses fake credentials and mocked HTTP:
`node --test social-studio/youtube-delete.test.mjs`.
