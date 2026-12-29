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

Published Meta results now retain the official remote ID and permit explicit,
per-destination removal; existing receipts are migrated on demand. The original
media and queue history are retained. A deletion without explicit API success is
not marked deleted. Instagram requires Facebook Login, access to the connected
Page, `instagram_basic` and `instagram_manage_contents`. Optionally configure a
dedicated `INSTAGRAM_DELETE_ACCESS_TOKEN`; otherwise the publishing token is used.
A permission failure must be fixed in Meta before retrying. LinkedIn's Posts API
supports DELETE for a known post URN with appropriate organization access, but
remains manual until the app receives Community Management access and OAuth is
implemented.
