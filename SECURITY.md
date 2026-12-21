# Cryptex — security model

This is what the end-to-end encryption does and does **not** protect, written to be checked rather than
believed. Every claim marked ✔ is covered by an automated test you can run (`npm test`, `cd e2e && npm test`).

## Secure defaults

New file uploads must be encrypted. Older plaintext files and URL bookmarks are not retroactively
encrypted. Read tokens never authorize mutation; ordinary mutations require an item's creator management key. An optional, separate operator credential authorizes deletion only.
Ownerless legacy items are read-only to ordinary visitors; the operator may remove them through moderation. Storage reads are signed on
the server and never expose signed URLs, but a previously public bucket must still be switched to private
after deployment verification (see README migration runbook). The server cannot prove arbitrary ciphertext
is genuinely encrypted or detect malware within it.

## How it works
- The browser generates a random **AES-256-GCM** key (Web Crypto, `crypto.subtle.generateKey`), encrypts the file,
  its name and its MIME type (each with its **own random 96-bit IV**) and uploads only ciphertext + IVs.
- **Two content formats.** Files up to 1 MiB are one AES-GCM blob (v1). Larger files are encrypted in 1 MiB **records**
  (v2): `IV(12) | AES-GCM(chunk)`, a fresh random IV per record, and each record's authenticated data binds its **index**
  and a **last-record flag** — so reordering, duplicating, dropping or appending records (including truncating at a
  record boundary) fails the tag check. This keeps browser memory near one chunk instead of ~3× the file. Every file
  stored in v1 still decrypts.
- The key travels only inside the share link's **`#fragment`** — browsers never send the fragment in an HTTP
  request, so it is absent from the server, its logs, Supabase, proxies and `Referer` headers
  (`Referrer-Policy: no-referrer` is also set).
- After a key has been used, the app removes it from the address bar (`history.replaceState`).
- There is no key escrow and no reset. **Lose the link, lose the file.**

## What is protected (✔ = tested)
| Threat | Result |
|---|---|
| Server / database / Supabase storage compromised, or a curious operator | Sees encrypted contents and encrypted filename/MIME metadata, plus operational metadata; legacy plaintext and bookmarks are not protected. No server key escrow. |
| Network observer, server access logs, reverse proxies | Key is never in a URL path/query, header or body ✔ (e2e key canary S24) |
| Ciphertext, name or IV modified in storage | Detected: GCM authentication fails, nothing is returned ✔ |
| Wrong or guessed key | Decrypts nothing. 256-bit keys are not guessable ✔ |
| Same plaintext uploaded twice / IV reuse | Fresh IV every time; 20,000 encryptions, zero repeats ✔ |
| Key persisted in the browser | Never in localStorage / sessionStorage / cookies ✔ ("My Shares" stores only the token) |
| Key sent to a third party by the QR code | QR is rendered locally ✔ |
| Legacy `/?token=…#key=…` links | Redirect now keeps the fragment ✔ (it used to drop the key) |

## What is NOT protected (read this)
1. **A malicious or hacked *web server* can serve modified JavaScript** that reads the key in your browser. This is
   inherent to any web-based E2EE tool. The code is open source; for high-stakes use, run your own instance.
2. **Inline event handlers are blocked.** Pages use `script-src 'self'`, `script-src-attr 'none'`,
   and allowlisted delegated actions without evaluating code. User-controlled text is still escaped.
   `/api-docs` (Swagger) keeps only base rules; disable it in public deployments if unnecessary.
3. **Whoever has the full link has the file.** The key *is* the capability. Send the link over a channel you trust;
   chat apps, email, clipboard managers and browser history may keep copies. There is no per-recipient revocation —
   delete the file to revoke.
4. **Ciphertext is gated by the share token, not by the key.** An encrypted file's bytes are only served to a request
   carrying its current, unexpired token (a vault file: the vault's token), so expiring or regenerating the link really
   does cut off server access ✔. This is *not* revocation of a key someone already has — the key can't be changed, and a
   vault key is shared by all its files. Size and upload time are visible to the server. A view limit counts how often a
   link is *opened*, not how many follow-up requests that view makes.
5. **Integrity of *which* ciphertext goes with *which* name is not bound** (tracked in `tests/cryptoAudit.test.js`).
   A party who can write the database could swap two files' encrypted names, or substitute one file's ciphertext for
   another *within the same vault/key*. They cannot read or forge content. *Planned: bind file identity and encrypted metadata in a future format.*
6. Endpoint malware, shoulder-surfing and screenshots are out of scope.
7. **A passphrase on top of the link** (so link-alone is not enough) is not implemented yet.

## Access control hardening (audit fixes)
| Threat | Result |
|---|---|
| Upload an arbitrary binary as `application/octet-stream` to dodge the file-type allowlist | New plaintext file uploads are rejected; encrypted payload metadata is shape-validated. The server cannot inspect encrypted plaintext. |
| Read a file in a *private folder* by its bare id / old URL | Needs the folder's current token; storage URLs are never listed for those files and are rotated when a file goes behind a private folder ✔ |
| Keep reading an encrypted file after its link expired or was regenerated | Ciphertext needs the current token ✔ |
| Delete, rename or privatise (and take the only new token of) someone else's *public* item | Needs the creator's manage key on ordinary routes; only its hash is stored ✔. Operator deletion is separately authorized. |
| Deleting a private folder spilled its files into the public gallery | Its files become private instead ✔ |
| Batch-ZIP of files that sit in a private folder | Excluded ✔ |
| Unbounded ZIP / abandoned downloads holding storage connections open | Entries stream one at a time, abort when the client disconnects, and are capped ✔ |
| Guessing *any* valid share token (6 chars ≈ 2.2 billion) | New tokens are 10 chars (≈ 3.6 quadrillion); old ones keep working ✔ |
| Memory exhaustion with thousands of junk multipart fields; chunked bodies skipping the size pre-check | `files:1, fields:10, parts:12, fieldSize:8 KB`; a `Content-Length` is required (411) ✔ |
| Junk / oversized encrypted metadata stored in the database | Shape-validated: base64, 12-byte IVs, capped lengths, whole v2 records ✔ |
| DNS rebinding in link previews (public for the check, private for the connection) | The check *is* the connection: a validating `lookup` hook is used by the socket ✔ |
| An uploaded `.html`/`.svg`/`.js` rendering as a page on the storage domain | Stored as `text/plain`; the real type stays in the database ✔ |
| Share tokens in URLs / access logs | Every `fetch()` sends them as headers; only links, `<img>`/`<video>` and downloads (which can't set headers) still use `?token=` ✔ |
| Reordering / truncating / appending chunks of a large encrypted file | Chunk index and a last-chunk flag are authenticated per record ✔ |

## Operator moderation

The optional `/admin` console uses a separately generated 256-bit credential; only its SHA-256
hash is configured in `ADMIN_MODERATION_KEY_HASH`. It is disabled by default, rate-limited,
and accepts only `X-Admin-Key` (not query parameters, cookies or share tokens).
It can list minimal operational metadata and delete an item, including legacy ownerless records,
but does not disclose private names, tokens, file locators or decryption material, and cannot
authorize ordinary file access or mutations. An operator can cause loss of availability by design;
a holder of the full encrypted link may already retain a copy. See [the runbook](docs/OPERATIONS.md).

## Reporting
Please open a private security advisory on the GitHub repository rather than a public issue.
