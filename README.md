<p align="center"><img src="docs/banner.svg" alt="Cryptex file sharing" width="100%"></p>
<h1 align="center">Cryptex</h1>
<p align="center"><strong>Accountless, end-to-end encrypted file sharing.</strong></p>
<p align="center">
  <a href="https://cryptex-file-sharing-9243.onrender.com/">Live application</a> ·
  <a href="https://cryptex-file-sharing-9243.onrender.com/api-docs">API reference</a> ·
  <a href="SECURITY.md">Security model</a> ·
  <a href="docs/OPERATIONS.md">Operations</a>
</p>
<p align="center">
  <a href="https://github.com/Zephyrex21/cryptex-file-sharing/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/Zephyrex21/cryptex-file-sharing/actions/workflows/ci.yml/badge.svg"></a>
  <img alt="Node.js 22+" src="https://img.shields.io/badge/Node.js-22%2B-339933?logo=nodedotjs&logoColor=white">
  <img alt="License ISC" src="https://img.shields.io/badge/license-ISC-blue">
</p>

## Overview

Cryptex is a self-hostable file and link sharing platform that does not require user accounts.
New file uploads are encrypted in the browser with AES-256-GCM before transmission.
Recipients unlock a private file using its full share link; creators retain a separate management
capability. The service operator can optionally enable a deletion-only moderation console.

### Capabilities

| Capability | Description |
| --- | --- |
| Encrypted uploads | Browser-generated keys; content, filename and MIME type encrypted; up to 50 MB including overhead. |
| Sharing | Access tokens, encrypted share links, expiration, view limits and token rotation. |
| Organization | Folders, encrypted vaults, searchable gallery, previews and ZIP downloads for supported unencrypted files. |
| Ownership | Independent 256-bit management keys for creator-authorized mutation; recipient tokens are read-only. |
| Moderation | Optional dashboard with inventory search, metrics, metadata export and confirmed single/bulk removal. No decryption or owner-key access. |
| Reliability | Bounded upload concurrency, request rate limits, storage quota, health and readiness routes, graceful shutdown. |

Legacy plaintext files and link bookmarks are not retroactively encrypted. Folder names and operational metadata remain visible to the service. The server cannot validate the plaintext inside ciphertext. See [SECURITY.md](SECURITY.md) for the trust model and limitations.

## Architecture

```mermaid
flowchart LR
  B[Browser<br/>Web Crypto + Vault UI] -->|Ciphertext / metadata| A[Express API]
  R[Recipient browser] -->|Read token| A
  C[Creator browser] -->|Management key| A
  M[Operator console] -->|Moderation credential| D[Deletion-only API]
  D -->|Transactional removal| DB[(MongoDB)]
  D -->|Object cleanup| S[(Supabase Storage)]
  A --> DB
  A -->|Server-mediated signed read / write| S
  A -->|Ciphertext| R
```

The browser generates the AES key and delivers it in the fragment of a share link. The fragment is
not sent over HTTP. MongoDB stores item metadata and hashed management credentials;
Supabase Storage holds uploaded objects. The API enforces the token, ownership and moderation
boundaries. A private bucket is a required production deployment setting.

## Technology

| Layer | Stack |
| --- | --- |
| Client | HTML, CSS, vanilla JavaScript, Web Crypto |
| API | Node.js, Express 5, Multer |
| Metadata | MongoDB Atlas, Mongoose |
| Object storage | Supabase Storage |
| Quality | Vitest, ESLint, jsdom, Playwright, GitHub Actions |
| Hosting | Render |

## Quick start

Prerequisites: Node.js 22 or 24, npm, MongoDB replica set (transactions required), Supabase project and private storage bucket.

```bash
git clone https://github.com/Zephyrex21/cryptex-file-sharing.git
cd cryptex-file-sharing
npm ci
cp .env.example .env
```

Set the required values in `.env` without committing secrets, then run:

```bash
npm start
```

Open `http://localhost:3000` (or your configured port). During development, use `npm run dev`.

| Environment variable | Purpose |
| --- | --- |
| `MONGO_URI` | MongoDB connection string |
| `SUPABASE_URL` | Supabase project URL |
| `SUPABASE_SERVICE_KEY` | Server-only service role key |
| `SUPABASE_BUCKET` | Private bucket; default `cloudvault-files` |
| `STORAGE_PRIVATE_MODE` | Signed upstream reads; default enabled |
| `MAX_TOTAL_STORAGE_MB` | Default 800 MB storage admission limit |
| `TRUST_PROXY` | Configure only for the actual trusted proxy topology |
| `ADMIN_MODERATION_KEY_HASH` | Optional SHA-256 hash of generated operator key; absent = disabled |

See [.env.example](.env.example) for the complete configuration and [operator runbook](docs/OPERATIONS.md) for deployment steps.

## Access model

| Principal | Permitted operations |
| --- | --- |
| Visitor | Read public legacy items; upload encrypted files |
| Recipient | Read via valid token; decrypt locally with complete link |
| Creator | Authorized item mutations with its management key |
| Operator | Review inventory and recorded storage; remove items individually or in bounded batches |
| Nobody via the server | Recover an absent encryption key or decrypt an encrypted upload |

The administrator can remove private or ownerless legacy items, but cannot use the moderation key
to read their contents. The operator must enable moderation explicitly.

## API surface

The OpenAPI specification is in [openapi.json](openapi.json). Interactive documentation is served at
`/api-docs` unless disabled.

| Endpoint | Purpose |
| --- | --- |
| `/api/files` | File listing, upload, token lookup, preview, download and creator mutations |
| `/api/folders` | Folder and encrypted vault operations |
| `GET /api/moderation/files` | Operator-only searchable, filtered, paginated inventory |
| `GET /api/moderation/stats` | Operator-only aggregate metadata statistics |
| `DELETE /api/moderation/files/:id` | Operator-only deletion, with exact ID confirmation |
| `GET /healthz` | Process liveness |
| `GET /readyz` | MongoDB readiness |

Read and management credentials are independent. The moderation API accepts only
`X-Admin-Key` and never shares its authority with ordinary file routes.

## Repository guide

```text
public/       Homepage, Vault, moderation console, browser crypto
routes/       API routing, rate limits, moderation boundary
controllers/  File, folder and link-preview handlers
middleware/   Authorization and upload safeguards
models/       MongoDB schemas
utils/        Storage mediation, quotas, deletion, tokens
scripts/      Operational checks and migration tools
tests/        Unit, controller and HTTP regression tests
e2e/          Browser and UI regression suites
docs/         Operations and architecture references
```

## Testing

```bash
npm run lint
npm test
npm --prefix e2e ci
npm --prefix e2e test
cd e2e
npx playwright install chromium
npm run test:browser
```

CI tests Node 20, 22 and 24, jsdom, Chromium, and production dependencies.
Consult [TESTING.md](TESTING.md) for manual smoke tests and integration limitations.

## Deployment and known limitations

Production is hosted at [cryptex-file-sharing-9243.onrender.com](https://cryptex-file-sharing-9243.onrender.com/).
The public development repository and private production repository carry matching source trees,
but keep separate Git histories. Follow [docs/OPERATIONS.md](docs/OPERATIONS.md) before migrating
storage, enabling moderation or validating a rollout.

- A browser-delivered app trusts the JavaScript served by the deployment; the operator has no escrowed decryption key.
- Encryption does not conceal upload size, time or all metadata, and cannot prevent a recipient from retaining a copy.
- A lost encryption link cannot be recovered through the service. Bookmarks and old plaintext are not encrypted.
- The default shared storage quota uses MongoDB transactions; local fallback is single-instance only. Upload memory admission remains per process.
- Object removal can fail after metadata deletion; review operator logs and reconcile storage.
- Real production storage, multi-instance behavior and external monitoring require separate integration verification.

## Maintainer

Saurabh Raj Shekhar · [GitHub](https://github.com/Zephyrex21) · [Portfolio](https://saurabhraj.is-a.dev)

Licensed under ISC (see the package metadata). For security concerns, use the reporting procedure in [SECURITY.md](SECURITY.md).

### 3.0 hardening

New browser uploads bind encrypted metadata to ciphertext (v3), while retaining legacy v1/v2 reads. Durable storage deletion recovery, reservation-based quota accounting, moderator audit retention, bucket privacy diagnostics, and responsive keyboard-accessible controls improve operational reliability. See [operations](docs/OPERATIONS.md) and [security limitations](SECURITY.md).

### 3.1 operational reliability

Shared MongoDB quota admission, pre-upload recovery journals, authenticated storage health diagnostics, bounded storage requests and expanded integration/browser CI. See [operations](docs/OPERATIONS.md) for deployment requirements and the isolated storage test.

### 3.2 Vault experience

The Vault is authored as seven feature modules, with a reproducible single-file browser bundle (`npm run build:vault`). CI checks bundle freshness and compressed asset budgets. Gallery rendering is batched; date parsing and ownership lookups are reduced, sorting and filtering are keyboard-accessible, and the mobile toolbar and list layout are responsive.

### Quality and accessibility

CI includes cross-browser smoke and responsive axe accessibility checks (Chromium, Firefox and WebKit), screenshot artifacts, and a near-limit encrypted-file stress test. The production repository also has a read-only Lighthouse workflow. See [Operations](docs/OPERATIONS.md) for commands, interpretation and limits.

### Scalability controls

The Vault fetches file metadata in cursor pages of up to 100 items, excluding private files and private-folder contents in MongoDB. Load older files to extend the locally searchable inventory. Legacy pagination remains supported. Uploads share a configurable per-process declared-body budget (104 MiB by default) and a simultaneous-request cap; overload returns HTTP 503 with Retry-After. See [operations](docs/OPERATIONS.md) for deployment limits.
