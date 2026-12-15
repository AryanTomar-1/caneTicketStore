# Cane Enquiry Backend (prototype)

Backend layer for SmartKissan's grower lookup. **The farmer solves the captcha
themselves; this backend only relays the captcha image and submits the
farmer-typed answer in the same upstream session.** No captcha solver, OCR,
vision model, guessing, proxy rotation, or pre-solved session pooling — in any
variant.

TypeScript (not plain JS) to match SmartKissan's stack and keep the API
contract typed on both sides; it compiles to plain Node with `tsc`, no runtime
transpiler needed.

## Status: mock and CaneUP adapters

The default `MockUpstreamAdapter` generates its own demo captcha (SVG data
URI) and returns a clearly fictional sample record. It makes **no** calls to
enquiry.caneup.in and contains no real UGC/grower data.

`RealUpstreamAdapter` now follows the live CaneUP Web Forms flow: it keeps the
upstream cookies and hidden form state, relays the captcha, posts the farmer's
answer, then posts the UGC and maps the returned grower fields. It does not
solve or infer captcha answers. CaneUP can change its form fields or markup, so
the live flow still needs an end-to-end check with a valid farmer session. The
record shape also includes the Supply Ticket and Ganna Tol grids when CaneUP
returns those tables.

## Run

```bash
cd backend
npm install
npm run build
npm start            # http://0.0.0.0:4000, mock upstream
```

For local development, `npm run dev` builds and starts the server with the
real CaneUP adapter. `npm start` uses the configured/default adapter.

Environment:

| Variable           | Default | Meaning                                             |
| ------------------ | ------- | --------------------------------------------------- |
| `PORT`             | `4000`  | Listen port                                         |
| `UPSTREAM_ADAPTER` | `mock`  | `mock` or `real` |
| `NODE_ENV`         | —       | `test` enables the test-only captcha-code hook      |

## API

Create a session (returns the captcha image for the farmer to read):

```bash
curl -s -X POST http://localhost:4000/api/cane/session
# {"sessionId":"...","captchaImageDataUri":"data:image/svg+xml;...","expiresInSeconds":300}
```

Refresh the captcha in the same session (only the latest image is valid):

```bash
curl -s -X POST http://localhost:4000/api/cane/session/<sessionId>/refresh
```

Verify the captcha first, which opens CaneUP's UGC step:

```bash
curl -s -X POST http://localhost:4000/api/cane/session/<sessionId>/verify-captcha \
  -H 'Content-Type: application/json' \
  -d '{"captcha":"<typed by farmer>"}'
```

Then look up by UGC:

```bash
curl -s -X POST http://localhost:4000/api/cane/lookup \
  -H 'Content-Type: application/json' \
  -d '{"sessionId":"<sessionId>","ugc":"1234567890"}'
# {"record":{ "isMock":false, "source":"caneup", ... }}
```

Mock behaviour:

- Any numeric UGC (6–20 digits) returns the fictional demo record after a
  correct captcha.
- UGC `0000000000` returns `RECORD_NOT_FOUND` (documented test value).
- Wrong captcha returns `CAPTCHA_INVALID` plus a fresh captcha image.
- Captcha verification is a separate request; successful verification unlocks UGC entry.
- Sessions expire after 5 minutes, allow max 5 wrong attempts, are locked
  per-session against parallel submits, and are deleted after a successful
  lookup (one lookup per session).

Error codes: `CAPTCHA_INVALID`, `SESSION_EXPIRED`, `RECORD_NOT_FOUND`,
`UPSTREAM_UNAVAILABLE`, `VALIDATION_ERROR`. Errors look like
`{"error":{"code":"...","message":"...","captchaImageDataUri":"..."}}`
(the image field is present only for `CAPTCHA_INVALID`).

The backend never logs captcha answers or UGC values — access logs are
method/path/status/duration only.

## Test

```bash
npm test
```

Builds, then runs `test/smoke.mjs`: starts the server with `NODE_ENV=test`,
creates a session, submits a wrong captcha (expects `CAPTCHA_INVALID` + new
image), refreshes, reads the mock code through the test-only hook
(`GET /__test__/sessions/:id/captcha-code`, registered **only** when
`NODE_ENV=test` and the mock adapter is active), does a correct lookup, checks
session reuse / not-found / validation, and finally starts a normal-mode
server to prove the test hook returns 404 there. The mock code is never
exposed in normal mode.

## Frontend

The Expo screen is at `../app/cane-enquiry.tsx`. Set
`EXPO_PUBLIC_CANE_API_BASE_URL` in the app's `.env` to this backend. For an
Android emulator use `http://10.0.2.2:4000`; for a physical phone use the
computer's LAN IP. Production requires a public HTTPS backend URL.

For deployment, move sessions out of memory and add per-user rate limits and
upstream failure handling. The prototype currently keeps session cookies and
form state in process memory.
