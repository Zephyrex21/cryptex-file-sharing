# Audit fixes — high-severity security and performance

Each item lists the problem, the fix, and where it is tested. Medium/low findings from the same audit are
listed at the end as **not yet addressed**.

## Security

| # | Problem | Fix | Tests |
|---|---|---|---|
| S1 | Plain uploads could claim `application/octet-stream` and skip both the type allowlist and the content check, landing in the public gallery. | `verifyMagicBytes` fails closed; plain uploads must resolve to an allowed type. Browsers that send octet-stream for ordinary `.docx/.pdf/.jpg` are typed by extension, then content-verified. | `securityHardening` S1 |
| S2 | A "private folder" only hid its listing: its files stayed public by id, their storage URLs were handed out, regenerating the folder token revoked nothing, deleting the folder dumped them in the gallery, and batch-ZIP served them. | Files in a private folder need the **folder's** current token (`canReadFile`). Their storage URLs are never listed and are rotated when a file goes behind a private folder (fails closed, rolled back on error). Deleting a private folder makes its files private. Batch-ZIP skips them. | `securityHardening` S2, e2e S26 |
| S3 | Encrypted ciphertext was served to anyone with the file id, so expiry / regenerate-token / view-limit controls did not actually cut off access. | Ciphertext needs the file's current token (a vault file: the vault's). The client now sends it. | `securityHardening` S3, e2e S24 |
| S4 | Anyone could delete, rename, move or privatise any public item (and keep the only new token). | Every new item gets a random 256-bit **manage key**; only its SHA-256 hash is stored. Changing a public, owned item needs it (`X-Manage-Key`, kept in the creator's browser). Older items without a hash behave as before. | `securityHardening` S4, e2e S25 |

## Performance

| # | Problem | Fix | Tests |
|---|---|---|---|
| P1 | Folder / batch ZIPs opened every file's storage response up front (hundreds of sockets for a big folder), had no size cap, ignored client disconnects, and deflated already-compressed files. | Entries stream one at a time with the next one's headers prefetched (max 2 open), abort on disconnect, are capped (`ZIP_MAX_FILES`, `ZIP_MAX_MB`) and stored uncompressed for jpg/png/mp4/zip/pdf/office files. | `zipHelper` |
| P2 | The download/preview proxy kept pulling bytes from storage after the browser left, had no timeout, and no `Range` support (no video seeking). | Storage request is aborted when the client disconnects and after 15 s without a response; `pipeline()` tears streams down; single-range requests are forwarded (206/416); upstream is asked for an identity encoding so `Content-Length` is always correct. | `securityHardening` P2 |
| P3 | No compression, and every static asset (incl. 113 KB of fonts) was re-requested on every load. | `compression` for text responses (not file bytes); fonts cached 1 year, images/vendor 1 week, HTML/CSS/JS revalidated with ETag. `app.js`: 157 KB → 40 KB on the wire. | verified over HTTP |
| — | Gallery cards were animated with `index × 50 ms`, so the 100th card appeared after 5 s. | Stagger capped at 12 cards. | e2e |

## Medium severity

### Security
| # | Problem | Fix | Tests |
|---|---|---|---|
| M-S1 | 6-char tokens: a guesser needs to hit *any* valid token, so with thousands of private items one IP could expect a hit within days. | New tokens are **10 characters** (`TOKEN_LENGTH` 6–16). Existing tokens keep working. | `token`, `mediumUnits` |
| M-S2 | Multer allowed unlimited fields/parts of 1 MB each; a chunked request had `NaN` size and skipped the pre-check. | `files:1, fields:10, parts:12, fieldSize:8 KB`; `Content-Length` required (411). | `uploadLimits` (real HTTP) |
| M-S3 | Any string up to 1 MB accepted for encrypted metadata. | Shape validation: base64, 12-byte IVs, capped lengths, whole v2 records; non-string fields refused. | `mediumUnits`, `uploadLimits` |
| M-S4 | DNS rebinding: the SSRF check and the connection resolved the name separately. | Connection uses a validating `lookup` hook (http/https, no extra dependency): the validated address *is* the connected address. | `mediumUnits` (incl. an end-to-end rebinding attack) |
| M-S5 | No `script-src` in the CSP. | Strict CSP (`script-src 'self'`, `connect-src 'self'`, …); the three inline theme scripts moved to `/js/theme-init.js`; Google Fonts removed from the 404 page. **Inline `onclick` handlers still need `script-src-attr 'unsafe-inline'`.** `CSP_REPORT_ONLY=true` for a trial. | `mediumUnits` (policy + page/JS guards) |
| M-S6 | An uploaded `.html`/`.svg`/`.js` rendered as a page on the storage domain. | Stored as `text/plain`; the true type stays in the database. | `mediumUnits`, `uploadLimits` |
| M-S7 | Share tokens in URLs → access logs. | Every `fetch()` / the vault upload sends tokens as `X-Share-Token` / `X-Source-Token` / `X-File-Token`. Links, `<img>`/`<video>` and downloads can't set headers, so they still use `?token=`. | e2e S27 |

### Performance
| # | Problem | Fix | Tests |
|---|---|---|---|
| M-P1 | Large files held plaintext + ciphertext + Blob (~3×) in the browser. | **Chunked AES-GCM (v2)** for files over 1 MiB, with authenticated chunk order and end. v1 files still decrypt. | `cryptoAudit` (tamper/reorder/truncate), e2e S21/S28 |
| M-P2 | Public downloads streamed through the server. | Public, ungated files redirect (302) to the storage URL (`?download=` forces attachment). Private / encrypted / private-folder files still proxy. `REDIRECT_PUBLIC_DOWNLOADS=false` to disable. | `mediumHardening` |
| M-P3 | Gallery query did a collection scan for private folders; hydrated every document. | Indexes `{visibility, folderId, createdAt}`, `{folderId}`, Folder `{visibility, createdAt}`; `.lean()` + `-manageKeyHash`. | `mediumUnits`, `mediumHardening` |
| M-P4 | Building up to 1,000 gallery cards at once. | Rendered 60 at a time with **Show more**; search/filter/count still see everything. | e2e |
| M-P5 | Decrypted preview `blob:` URLs were never revoked. | Revoked when the modal / lightbox closes. | e2e |
| M-P6 | GET /api/files and /api/folders wrote to the database (legacy-token migration). | Runs once at server start (`utils/migrateLegacyTokens.js`); reads are pure. | `mediumUnits`, `mediumHardening` |
| M-P7 | Vault upload = load → push → save (racy, and could orphan a file). | One atomic `$addToSet`; on failure the file record is deleted and storage cleaned. | `mediumHardening` |

## Not changed (low-severity findings still open)
`looksLikeText` rejecting valid UTF-8 cut at the 8,000-byte sample boundary; `decodeEntities` double decoding; `name?.trim()`
throwing on non-string input; dead `qrController.js`; public files cached up to an hour after being made private; orphaned
vault files after a vault is deleted; graceful shutdown and a health endpoint; inline `onclick` handlers (the remaining CSP gap).
