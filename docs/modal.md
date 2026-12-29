# Deploy VidPush to Modal

This deployment serves the UI and API at one HTTPS address. It is a personal,
Google-sign-in-protected application, with one shared set of connected accounts.

Project environment: `vidpush` in workspace `schalafi`.
Application URL: https://schalafi-vidpush--vidpush-web.modal.run
Redeploy with `modal deploy --env vidpush modal_app.py`.
The official CLI is installed with `uv tool install modal`; open a new terminal
if your current shell does not yet find `modal`.

1. Install the Modal Python CLI and authenticate (`modal setup`).
2. Choose the deployment environment. Run `modal profile current` and
   `modal environment list` to confirm the account and environment.
3. Create a Modal Secret named `vidpush-config` in that environment using the
   Modal dashboard. It must contain every production key (enforced by
   `required_keys` in `modal_app.py`; see [.env.example](../.env.example)
   for the full documented list):
   `FRONTEND_URL`, `GOOGLE_ALLOWED_EMAIL`,
   `GOOGLE_LOGIN_CLIENT_ID`, `GOOGLE_LOGIN_CLIENT_SECRET`,
   `GOOGLE_LOGIN_REDIRECT_URI`,
   `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`,
   `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET`, `TIKTOK_REDIRECT_URI`,
   `FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET`, `FACEBOOK_REDIRECT_URI`,
   `INSTAGRAM_APP_ID`, `INSTAGRAM_APP_SECRET`, `INSTAGRAM_REDIRECT_URI`.
   Optional keys with code defaults (`META_API_VERSION`, `DATA_DIR`,
   `DEFAULT_USER_ID`) may be added to pin values explicitly.
4. Add the following URL values to that Secret. For the default environment,
   the expected URL is `https://WORKSPACE--vidpush-web.modal.run`; confirm the
   actual address in deployment output and update the Secret if different:

   ```text
   FRONTEND_URL=https://WORKSPACE--vidpush-web.modal.run
   GOOGLE_LOGIN_REDIRECT_URI=https://WORKSPACE--vidpush-web.modal.run/api/auth/login/google/callback
   GOOGLE_REDIRECT_URI=https://WORKSPACE--vidpush-web.modal.run/api/auth/google/callback
   TIKTOK_REDIRECT_URI=https://WORKSPACE--vidpush-web.modal.run/api/auth/tiktok/callback
   ```

5. From the project root, run `modal deploy modal_app.py`. If using a named
   environment, pass `--env ENVIRONMENT`. Redeploy after updating the Secret.
6. Register the exact Google callback in Google Cloud's OAuth client settings
   and the TikTok callback in TikTok's Login Kit settings. Set the Google
   authorized JavaScript origin to the deployed app URL.
7. Follow [Google sign-in setup](google-auth-setup.md) and register its separate
   login callback. Add Facebook/Instagram settings from [Meta setup](meta-setup.md)
   when those accounts are ready.
8. Open the deployed URL, sign in with the authorized Google account, and connect accounts.
   Local OAuth tokens are intentionally not copied into the deployment.

## CI/CD

Pushing to GitHub DOES deploy. The [CI workflow](../.github/workflows/ci.yml)
runs `npm test` and `npm run build` on every push and pull request. When tests
pass on a push to `main`, it deploys with `modal deploy --env vidpush
modal_app.py` and then checks `/api/health`.

One-time setup: the `vidpush` environment already exists in the GitHub repo; add
secrets `MODAL_TOKEN_ID` and `MODAL_TOKEN_SECRET` from a Modal token key pair.
Deploys serialize through the `vidpush-deploy` concurrency group, so finish
uploads before merging to `main`.

## Storage and lifecycle

The `vidpush-data` Volume holds the SQLite account database. Modal periodically
commits Volume changes and commits again at shutdown; very recent writes can be
lost on an abrupt failure. Local secrets, the local database, and uploaded videos
are excluded from the image. Temporary uploads remain on container disk and are
deleted after processing.

The web service scales to zero with a 15-minute idle window. Keep
`max_containers=1` because SQLite, Instagram file links, active uploads and
OAuth state belong to the web process. Finish live uploads before redeploying.

## Scheduled publishing

YouTube and Facebook schedule natively. For TikTok and Instagram, wait for
VidPush to confirm that the video is held before closing your browser.
The web process stores the video, optional cover and schedule under /data.

The independent Modal function `publishing_clock` runs every 10 minutes. It reads
only the next due time from `next-publish-ms` on a read-only Volume mount.
With an empty or distant queue it exits without contacting the web service.
For a missing marker, an upload in progress, or a publish time within 11
minutes, it requests the web health endpoint. This covers the next 10-minute
interval plus a minute for startup and scheduling jitter, within the 15-minute
web idle window. The clock needs no OAuth secrets.
Its short runs consume some compute even when there are no posts.

Node checks the authoritative queue immediately on startup and every 15 seconds
while awake. It claims jobs in SQLite only after their due time. A stale marker
can cause an extra wake or a delay. Volume sync, cold starts and platform
processing mean the selected time is a target. A restart flags persisted
in-flight jobs for manual review. Check each platform before resubmitting
because provider writes and Volume commits are not a single transaction.

To verify, inspect `publishing_clock` invocations in Modal. In a test environment
schedule a private test clip more than 20 minutes ahead, close all tabs, check
that the web container sleeps, then verify a single publication and a terminal
status. The local development server must stay running. Run the clock simulation
with `python -m unittest test_publishing_clock` in an environment with Modal installed.

Verify `/api/health`, the sign-in page, unauthorized API rejection, successful
Google login, each configured OAuth connection, and a small video upload after deployment.
Large uploads are also subject to Modal's HTTP request limits.
