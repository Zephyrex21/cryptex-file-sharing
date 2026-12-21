<p align="center">
  <img src="docs/banner.svg" alt="Cryptex — token-based file sharing with mandatory encryption for new file uploads" width="100%">
</p>

<h1 align="center">Cryptex</h1>

<p align="center">
  <b>Token-based file sharing with mandatory encryption for new file uploads.</b><br>
  Upload, organize and share files with short access tokens — and lock anything in the browser before it ever leaves your device.
</p>

<p align="center">
  <a href="https://cryptex-file-sharing.onrender.com/"><img alt="Live demo" src="https://img.shields.io/badge/live-demo-2ea44f?style=flat-square"></a>
  <a href="https://github.com/Zephyrex21/cryptex-file-sharing/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/Zephyrex21/cryptex-file-sharing/actions/workflows/ci.yml/badge.svg"></a>
  <img alt="Node.js 20+" src="https://img.shields.io/badge/node-%E2%89%A5%2020-339933?style=flat-square&logo=node.js&logoColor=white">
  <img alt="Express 5" src="https://img.shields.io/badge/express-5-000000?style=flat-square&logo=express&logoColor=white">
  <img alt="MongoDB" src="https://img.shields.io/badge/mongodb-atlas-47A248?style=flat-square&logo=mongodb&logoColor=white">
  <img alt="Supabase Storage" src="https://img.shields.io/badge/supabase-storage-3ECF8E?style=flat-square&logo=supabase&logoColor=white">
  <img alt="License: ISC" src="https://img.shields.io/badge/license-ISC-blue?style=flat-square">
</p>

<p align="center">
  <a href="https://cryptex-file-sharing.onrender.com/"><b>Live demo</b></a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#security-model">Security model</a> ·
  <a href="#getting-started">Getting started</a> ·
  <a href="#api-reference">API</a>
</p>

---

## Contents

- [Overview](#overview)
- [Features](#features)
- [Architecture](#architecture)
- [Security model](#security-model)
- [Tech stack](#tech-stack)
- [Getting started](#getting-started)
- [Configuration](#configuration)
- [API reference](#api-reference)
- [Testing and quality](#testing-and-quality)
- [Deployment and operations](#deployment-and-operations)
- [Known limitations and roadmap](#known-limitations-and-roadmap)
- [License](#license)

## Overview

Cryptex is a full-stack file-sharing app built around **short share tokens** instead of user accounts. Anyone can drop a file or a link in, put it in a folder, and share it publicly or privately; a private item is reachable only with its token. Every new file upload is **end-to-end encrypted in the browser** (AES-256-GCM). Legacy unencrypted files and link bookmarks remain readable; they are not retroactively encrypted.

Metadata lives in **MongoDB**, file bytes live in **Supabase Storage**, and an **Express 5** API enforces access control, validation and abuse limits in between. The frontend is a dependency-free vanilla JavaScript single-page app served by the same server.

## Features

**Sharing**
- Files, links (with title/description/preview image) and folders, each with a share token (10 characters, `[0-9a-z]`, for example `k3x9a2m7qp`; older items keep their 6- or 16-character tokens; `TOKEN_LENGTH` tunes new ones).
- Public or private visibility, switchable at any time. Private items are invisible in listings and reachable only by token.
- Per-token controls: expiry, view limits, and one-click regeneration to rotate a leaked token.
- **My Shares**: a local-only (browser `localStorage`) list of the private items you created, so you never have to remember a token. It never stores decryption keys or real names of encrypted items.

**End-to-end encryption**
- Mandatory for new file uploads. Content, filename and MIME type are all encrypted client-side with the Web Crypto API (AES-256-GCM, fresh random IV for every field).
- The key travels only in the link's URL fragment (`#key=…`), which browsers never send to a server.
- **Encrypted vaults**: a folder whose files all share one browser-generated key, unlocked by a single link.

**Files and folders**
- 50 MB per file; images, video, PDF, Office documents, ZIP archives, plain text/CSV and source code. New files can be any type, with encryption overhead included in the limit.
- Inline preview for images, video and PDF; everything else downloads.
- Rename, delete, move between folders, download a folder or a selection as a ZIP.

**Built-in protections**
- Per-IP rate limits, upload concurrency and size guards, default 800 MB global storage cap, optional VirusTotal known-hash screening, SSRF-safe link previews. Details in [Security model](#security-model).

## Architecture

### System overview

```mermaid
flowchart LR
  subgraph Browser["Browser · vanilla JS single-page app"]
    UI["UI<br/>app.js"]
    Crypto["Web Crypto<br/>AES-256-GCM"]
    LS[("localStorage<br/>My Shares tokens")]
    UI --> Crypto
    UI --> LS
  end

  subgraph Server["Express 5 API · Node.js"]
    MW["Middleware<br/>security headers · rate limits<br/>upload guard"]
    RT["Routes<br/>/api/files · /api/folders"]
    CT["Controllers<br/>files · folders · link preview"]
    UT["Utilities<br/>tokens · storage paths · client view<br/>malware scan · quota · purge"]
    MW --> RT --> CT --> UT
  end

  DB[("MongoDB Atlas<br/>metadata: File, Folder")]
  OBJ[("Supabase Storage<br/>objects: plain or ciphertext")]
  VT["VirusTotal<br/>SHA-256 lookup (optional)"]
  WEB["Linked websites<br/>SSRF-guarded fetch"]

  UI -- "HTTPS · JSON / multipart" --> MW
  CT --> DB
  CT --> OBJ
  CT -.-> VT
  CT -.-> WEB
```

**Design principles**

| Principle | How it shows up |
|---|---|
| **Separate metadata from bytes** | MongoDB holds records, tokens and relationships; Supabase holds the objects. Neither alone is enough to reconstruct a private file. |
| **The token is the permission** | There are no accounts. A private item's current, unexpired token authorizes access. Public items are readable by all, but only their creator's *manage key* can change them. |
| **Don't trust the server with secrets** | Encryption keys are generated and used in the browser and never appear in a request, response, log or database row. |
| **Thin controllers, shared rules** | Access rules live in one module (`middleware/auth.js`), so every route applies them identically. |
| **Fail closed on privacy actions** | If a storage operation required for a privacy change fails, the change is rejected rather than reported as done. |

### Upload flow

```mermaid
sequenceDiagram
  autonumber
  actor U as User
  participant B as Browser
  participant A as Express API
  participant V as VirusTotal
  participant S as Supabase Storage
  participant M as MongoDB

  U->>B: choose file
  rect rgb(235, 245, 255)
    B->>B: generate AES-256-GCM key<br/>encrypt content, name and MIME type
    B->>A: POST /api/files/upload (ciphertext and IVs)
  end
  A->>S: store object at a random 128-bit path
  A->>M: save metadata and share token
  A-->>B: 201 with token (no storage URL for private items)
  B-->>U: share link — for encrypted items the key rides in the URL fragment
```

### Access control

| Item | Read (view, download) | Change (rename, visibility, delete, move) |
|---|---|---|
| Public file or folder | Anyone | The creator's **manage key**² |
| Public file *inside a private folder* | The **folder's** valid, unexpired token (not the file's own, not its bare id) | The manage key² |
| Private file | Valid, unexpired token | The creator's manage key |
| Encrypted file | Valid, unexpired token (ciphertext is revocable); a vault file needs the **vault's** token | The creator's manage key |
| Private folder or vault | Valid, unexpired token | The creator's manage key; uploads into a vault need the owner's manage key |

¹ An owner can manage or delete an item after its share token expires; recipients cannot.

² **Manage keys.** Every file, link and folder is created with a random 256-bit key. The server stores only its SHA-256 hash; the plain key is returned once and kept in the creator's browser (`localStorage`, `cv-manage-keys`), then sent automatically in an `X-Manage-Key` header (never in a URL). Without it a stranger can no longer delete, rename, move or privatise a public item. The trade-off: the key lives in one browser, so managing a public item from another device isn't possible. Treat the key store like My Shares — anyone who can read it can manage those items.

### Data model

| `File` | `Folder` |
|---|---|
| `originalName`, `fileType`, `fileSize` | `name` |
| `itemType` (`file` or `link`) and `link*` fields | `files[]` (references) |
| `filePath`, `fileUrl` (hidden from clients when private) | `visibility` (`public` or `private`) |
| `visibility`, `shareToken`, `tokenExpiresAt`, `maxViews`, `viewCount` | `shareToken`, `tokenExpiresAt`, `maxViews`, `viewCount` |
| `encrypted`, `encryptionIV`, `encryptedName*`, `encryptedMimeType*` | `encrypted` (vault flag) |
| `folderId`, timestamps | timestamps |

`shareToken` carries a unique, sparse index on both collections.

### Project structure

```text
.
├── index.js                  # App bootstrap: headers, CORS, routers, error handling, optional purge job
├── config/                   # MongoDB connection, Supabase client
├── routes/                   # Route tables and per-route rate limiters
├── controllers/
│   ├── fileUpload.js         # Upload, access, preview/download, visibility, links, ZIP
│   ├── folderController.js   # Folder CRUD, membership, folder ZIP
│   └── linkPreview.js        # SSRF-guarded fetching and HTML/image parsing for link items
├── middleware/
│   ├── auth.js               # Token / visibility access rules (single source of truth)
│   └── uploadGuard.js        # Concurrency and declared-size limits for uploads
├── models/                   # Mongoose schemas: File, Folder
├── utils/                    # Tokens, storage paths, client-safe views, malware scan,
│                             # storage quota, expired-file purge, error helper, token retry
├── public/                   # Static frontend: landing page, app, CSS, vanilla JS
├── scripts/                  # One-off maintenance (re-key private storage objects)
├── tests/                    # Vitest unit and integration-style tests
├── e2e/                      # jsdom end-to-end suite that drives the real frontend
├── openapi.json              # OpenAPI spec, served at /api-docs
└── .github/workflows/ci.yml  # Lint, unit tests, e2e, dependency audit
```

### Frontend performance

The homepage is built to stay smooth on mid-range hardware, and a test suite keeps it that way:

- **Compositor-only motion.** Every looping animation on the homepage moves only `transform` and `opacity`, so each layer is rasterized once and then just moved by the GPU. There are no SVG filters or blur layers on animated content, and the background grid drifts via a transform instead of repainting a full-viewport layer each frame.
- **Animations only run when visible.** The hero and feature visuals pause while scrolled off-screen or in a background tab.
- **Nothing re-flows while animating.** The headline's decrypt-in pins each character to its measured width and restores the original text afterwards; section headings rise out of a mask instead of being typed.
- **A stable loading screen.** The loader moves only compositor properties, waits for the fonts (self-hosted and preloaded, with a metric-matched fallback) as well as the page, reserves the scrollbar gutter so lifting it can't shift the page, and hands over to the entrance animation as it fades.
- Reduced-motion users get the finished composition with no looping, and the page is fully usable without JavaScript.

Measured in headless Chromium without a GPU (so absolute numbers are pessimistic, the ratio is what matters): idle raster work dropped from about 936 ms to about 0.1 ms per second, the idle frame rate from about 2 fps to 60 fps, and layout shift to zero. `tests/homepagePerf.test.js` fails the build if layout-animating keyframes, SVG filters, third-party font requests or a missing preload creep back in.

## Security model

**Encryption**
- AES-256-GCM via the Web Crypto API; keys are generated in the browser. Content, filename and MIME type are each encrypted with their own random IV.
- Encrypted files are always private and cannot be renamed or made public (the name is ciphertext).
- A lost share link means an unrecoverable file: there is nothing on the server that could rebuild the key.
- **Honest threat model:** as with any browser-based encryption tool, your browser runs JavaScript delivered by the server, so you trust the operator not to serve modified code. The source is public; you can host your own copy.

**Access control and storage**
- A private item is reachable only with its current, unexpired token, enforced server-side on every route. Rotating a token invalidates the old one immediately.
- Storage objects use unguessable 128-bit random paths. `fileUrl` and `filePath` are never returned to clients for private items; their bytes flow through the token-checked `/preview` and `/download` routes.
- When a file goes public → private, or its token is regenerated, the object is moved to a fresh random path so any previously seen URL stops working. If that move fails, the action fails.
- Deletes remove the database record first and the storage object afterwards, so a failure can never leave a record pointing at missing bytes.

**Input handling**
- Plain uploads are checked against an allow-list and verified by magic-byte signature; request fields reaching database queries must be plain strings (no operator injection).
- Only images, video and PDF render inline; every other type is forced to download with `Content-Security-Policy: sandbox`, so uploaded HTML or SVG cannot run on the app's origin.
- Optional VirusTotal screening compares an upload's SHA-256 against known malware. It is a known-hash reputation check only: it cannot catch a new file and may be rate-limited on a free key.

**Link previews (SSRF defence)**
- Every URL and every redirect hop is resolved and rejected if it points at private, loopback, link-local, reserved or otherwise internal addresses (IPv4 and every IPv6 notation, including mapped and NAT64 forms).
- One deadline covers headers and body; responses are size-capped; preview images are verified from their bytes and mirrored into your own storage, so visitors' browsers never contact third-party sites.
- Parsing uses a bounded, linear-time scanner (no backtracking regexes).

**Abuse resistance**

| Control | Default |
|---|---|
| Failed token attempts (per IP, per router) | 30 / minute |
| File reads / uploads / ZIP downloads / link creation (per IP) | 60 / 20 / 10 / 10 per minute |
| Concurrent uploads (global) | 4 (`MAX_CONCURRENT_UPLOADS`); beyond that `503` with `Retry-After` |
| Declared upload size | `413` before the body is read |
| Total storage | Optional cap via `MAX_TOTAL_STORAGE_MB` (`507` when full) |

**Hardening**
- Security headers: `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy: no-referrer`, HSTS, and a CSP pinning `frame-ancestors`, `object-src`, `base-uri` and `form-action`. `X-Powered-By` is disabled.
- Unexpected errors return a generic message (details go to the server log); malformed ids and JSON return `400`.
- Share-token collisions are retried transparently; the CI pipeline audits production dependencies.

## Tech stack

| Layer | Technology |
|---|---|
| Runtime and API | Node.js 20+, Express 5, `express-rate-limit`, Multer 2 |
| Database | MongoDB Atlas via Mongoose (multi-document transactions) |
| Object storage | Supabase Storage |
| Frontend | Vanilla JavaScript, HTML and CSS; Web Crypto API; bundled `qrcode` library for QR codes (generated in the browser); self-hosted Inter and JetBrains Mono fonts (SIL OFL, no third-party requests) |
| Archives | `archiver` (streamed ZIP downloads) |
| Quality | Vitest, ESLint, jsdom end-to-end suite, GitHub Actions |
| API docs | OpenAPI 3 via Swagger UI at `/api-docs` |

## Getting started

### Prerequisites

- **Node.js 20 or newer**
- A **MongoDB Atlas** cluster (or any replica-set deployment: the app uses transactions)
- A **Supabase** project with a Storage bucket. Create the bucket as **private**. The server uses short-lived signed upstream URLs internally, after permission checks. Existing deployments should follow the migration runbook below.

### Run locally

```bash
git clone https://github.com/Zephyrex21/cryptex-file-sharing.git
cd cryptex-file-sharing
npm install
cp .env.example .env        # then fill in the values below
npm run dev                 # nodemon, http://localhost:3000
```

For production use `npm start`.

## Configuration

Set these in `.env` (see [`.env.example`](.env.example)).

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `MONGO_URI` | yes | n/a | MongoDB connection string |
| `SUPABASE_URL` | yes | n/a | Supabase project URL |
| `SUPABASE_SERVICE_KEY` | yes | n/a | Supabase service-role key (server only, never exposed to clients) |
| `SUPABASE_BUCKET` | no | `cloudvault-files` | Storage bucket name |
| `PORT` | no | `3000` | HTTP port |
| `TRUST_PROXY` | recommended in production | unset | Number of reverse proxies in front of the app (`1` on Render and most PaaS). Without it, all visitors share one IP for rate limiting |
| `ALLOWED_ORIGIN` | no | unset | Enables CORS for one specific origin; the bundled frontend needs none |
| `VIRUSTOTAL_API_KEY` | no | unset | Enables known-hash malware screening |
| `VIRUSTOTAL_FAIL_CLOSED` | no | `false` | `true` rejects uploads when VirusTotal can't give a verdict |
| `MAX_CONCURRENT_UPLOADS` | no | `4` | Global cap on simultaneous uploads (each is buffered in memory) |
| `MAX_TOTAL_STORAGE_MB` | no | off | Global storage ceiling, e.g. `800` on a 1 GB plan |
| `PURGE_EXPIRED_AFTER_DAYS` | no | off | Delete private files whose token expired this many days ago |
| `GALLERY_MAX_ITEMS` | no | `1000` | Cap for unpaged gallery responses |
| `DISABLE_API_DOCS` | no | `false` | `true` stops serving Swagger UI at `/api-docs` |

## API reference

Interactive documentation is served at **`/api-docs`** (Swagger UI, generated from [`openapi.json`](openapi.json)).

**Authorization:** *Public* items need no token. For *private* items, send the item's current token as an `X-Share-Token` header (the web app always does) or `?token=` (needed only where a header can't be set: links, `<img>`, downloads). All mutations require the creator management key (`X-Manage-Key`); operations on multiple items may need multiple comma-separated keys.

### Files

| Method | Endpoint | Description | Access |
|---|---|---|---|
| `POST` | `/api/files/upload` | Upload an encrypted file (see below) | Open |
| `POST` | `/api/files/link` | Save a link with a generated preview | Open |
| `GET` | `/api/files` | List public files (`?page=&limit=` for paging) | Open |
| `GET` | `/api/files/token/:token` | Open an item by its token | Token |
| `GET` | `/api/files/:id` | File details | Public or token |
| `GET` | `/api/files/:id/preview` | Inline preview (images, video, PDF) | Public or token |
| `GET` | `/api/files/:id/download` | Download | Public or token |
| `PATCH` | `/api/files/:id` | Rename | Manage key |
| `PATCH` | `/api/files/:id/visibility` | Visibility, expiry, view limit, token rotation | Manage key |
| `DELETE` | `/api/files/:id` | Delete | Manage key |
| `POST` | `/api/files/batch-zip` | ZIP of selected public files | Open |

### Folders

| Method | Endpoint | Description | Access |
|---|---|---|---|
| `POST` | `/api/folders` | Create a folder or encrypted vault | Open |
| `GET` | `/api/folders` | List public folders | Open |
| `GET` | `/api/folders/token/:token` | Open a folder by its token | Token |
| `GET` | `/api/folders/:id` | Folder with its files | Public or token |
| `GET` | `/api/folders/:id/zip` | Download as ZIP | Public or token |
| `PATCH` | `/api/folders/:id` | Rename | Manage key |
| `PATCH` | `/api/folders/:id/visibility` | Visibility, expiry, view limit, token rotation | Manage key |
| `DELETE` | `/api/folders/:id` | Delete (files are unlinked, not deleted) | Manage key |
| `POST` | `/api/folders/:id/files` | Add a file to the folder | Folder and file manage keys |
| `DELETE` | `/api/folders/:id/files/:fileId` | Remove a file from the folder | Folder and file manage keys |

**Encrypted uploads** send `file` as ciphertext (`application/octet-stream`) plus the multipart fields `encrypted=true`, `iv`, `encryptedName`, `encryptedNameIV`, `encryptedMimeType` and `encryptedMimeTypeIV`. To upload into a vault, also send `vaultFolderId` and the vault owner's management key (`X-Manage-Key`).

## Testing and quality

```bash
npm run lint                      # ESLint
npm test                          # 427 unit and integration-style tests (Vitest)
cd e2e && npm ci && npm test      # 112 end-to-end checks against the real frontend (jsdom)
npm run verify                  # everything CI runs (also wired to a pre-push git hook)
npm run test:node20              # unit tests on Node 20, like CI's oldest job
```

- Unit tests cover access rules, token handling, magic-byte verification, the SSRF guard, rate limiting, vault and encryption rules, storage rotation and error handling. Some suites run the real Mongoose schemas without a database to pin down indexes, enums and defaults.
- The e2e suite loads the actual `public/js/app.js` in jsdom against a fake API built on the server's real auth code, and exercises uploads, sharing, vaults, key handling and UI flows.
- **CI** (GitHub Actions) runs lint and the unit tests on Node 20, 22 and 24, the e2e suite, and `npm audit --omit=dev --audit-level=high` on every push and pull request.
- Real MongoDB behavior (transactions, index enforcement) is not covered by the automated suite; see [TESTING.md](TESTING.md) for scope and details.

## Deployment and operations

The app runs on any Node host; the live demo is deployed on Render.

- **Build:** `npm install` · **Start:** `npm start`
- Set the required environment variables, and set **`TRUST_PROXY=1`** behind Render or a similar proxy.
- **Re-keying existing private files:** `node scripts/rotate-private-storage.js --dry-run`, then without `--dry-run`. Moves objects that were private before random paths existed to fresh random paths.
- **Housekeeping:** `PURGE_EXPIRED_AFTER_DAYS` enables a background job that deletes long-expired private files. `MAX_TOTAL_STORAGE_MB` protects a free-tier quota.

## Private-storage migration and verification

For an existing deployment, first deploy this version with `STORAGE_PRIVATE_MODE=true` (default).
It can read the existing storage bucket through server-side signed URLs even while the bucket is public.
Verify an old public file, an old private file, an encrypted share, a folder ZIP and a link preview,
then run `npm run storage:private` with the production credentials in a local environment to inspect the
bucket. Run `npm run storage:private -- --apply` only after those checks succeed. The script changes
bucket visibility in place; no metadata or object is deleted. Direct public CDN URLs will stop working;
application share links should continue to work. Legacy external storage objects without Supabase paths
need a separate inventory and migration. Do not enable insecure fallback after cutover.

- `GET /healthz`: liveness; `GET /readyz`: MongoDB readiness. Configure Render health check to `/readyz`.
- `npm test`: unit and controller regression coverage.
- `cd e2e && npm ci && npx playwright install chromium && npm run test:browser`: real browser against local fixtures.
- `npm run test:storage`: opt-in integration check using a dedicated private `SUPABASE_TEST_BUCKET`.
  It verifies upload, anonymous access denial, and signed byte round-trip, and cleans up its random canary.
- New uploads require an encrypted multipart payload; old unencrypted files remain readable.
- URL bookmarks and vault folder names are metadata, not end-to-end encrypted.
- Quota accounting is per process; a multi-instance deployment needs a shared atomic storage ledger.
- Keep the full encryption link and creator browser's management key. They are different capabilities.

## Known limitations and roadmap

**Limitations (by design or not yet addressed)**
- **No accounts.** Share tokens are read-only. Mutations require the original creator management key. Historical items lacking that key remain readable but are not anonymously modifiable; there is no safe automatic way to assign their ownership.
- A view limit (`maxViews`) caps how many times a *link is opened*, not how many follow-up requests one opened view makes, so it does not limit ciphertext downloads by someone who already holds the token.
- A vault's key is shared by all its files and can't be rotated, so revoking a vault link stops *server access* to the ciphertext but can't take back a key someone already holds.
- **Web-delivered encryption** requires trusting the server's JavaScript (see [Security model](#security-model)).
- Encryption happens at upload time only; existing plain files can't be encrypted in place or added to a vault afterwards.
- Encrypted files are excluded from ZIP downloads.
- Existing deployments must complete the private-bucket cutover below; until then previously exposed storage URLs may still work.
- Link previews pin validated DNS results to the actual connection.
- ZIP downloads are capped (`ZIP_MAX_FILES`, default 500; `ZIP_MAX_MB`, default 1024) so one click can't stream the whole bucket through the server.

**Roadmap**
- Bind the encrypted *name/type* to the file ciphertext (AES-GCM additional data). The chunked content format already binds record order and the last record; the single-blob format used for files ≤ 1 MiB and for the metadata does not.
- Dockerfile and containerized CI build.

## License

Released under the **ISC License**.

<p align="center">
  Maintained by <a href="https://github.com/Zephyrex21">@Zephyrex21</a>
</p>
