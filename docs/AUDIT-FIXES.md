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

## Not changed (medium / low findings still open)
Multer field limits and chunked-upload size pre-check; encrypted-metadata validation; DNS-rebinding window in the
link preview; `script-src` CSP (needs the inline handlers removed); HTML uploads on the storage domain; share tokens in
query strings; the 6-character token space / global failed-lookup limiter; `looksLikeText` rejecting valid UTF-8 cut
at the 8,000-byte sample boundary; `decodeEntities` double decoding; gallery query / index shape and unpaged gallery;
whole-file in-memory encryption (chunked AES-GCM); object-URL revocation; orphaned vault files after a vault is
deleted; graceful shutdown and a health endpoint.
