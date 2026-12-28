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
