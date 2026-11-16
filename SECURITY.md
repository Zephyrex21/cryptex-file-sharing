# Cryptex — security model

This is what the end-to-end encryption does and does **not** protect, written to be checked rather than
believed. Every claim marked ✔ is covered by an automated test you can run (`npm test`, `cd e2e && npm test`).

## How it works
- The browser generates a random **AES-256-GCM** key (Web Crypto, `crypto.subtle.generateKey`), encrypts the file,
  its name and its MIME type (each with its **own random 96-bit IV**) and uploads only ciphertext + IVs.
- The key travels only inside the share link's **`#fragment`** — browsers never send the fragment in an HTTP
  request, so it is absent from the server, its logs, Supabase, proxies and `Referer` headers
  (`Referrer-Policy: no-referrer` is also set).
- After a key has been used, the app removes it from the address bar (`history.replaceState`).
- There is no key escrow and no reset. **Lose the link, lose the file.**

## What is protected (✔ = tested)
| Threat | Result |
|---|---|
| Server / database / Supabase storage compromised, or a curious operator | Sees ciphertext only. ✔ no server code reads a key; no model can hold one |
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
2. **XSS in the app = key theft.** The current CSP sets `frame-ancestors`, `object-src`, `base-uri`, `form-action`
   but **no `script-src`**, because the UI still uses inline `onclick` handlers. All user-visible decrypted text is
   escaped, but a `script-src` policy would be a second line of defence. *Planned: remove inline handlers, add CSP.*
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
   another *within the same vault/key*. They cannot read or forge content. *Planned: AAD-bound format v2.*
6. Endpoint malware, shoulder-surfing and screenshots are out of scope.
7. **A passphrase on top of the link** (so link-alone is not enough) is not implemented yet.

## Access control hardening (audit fixes)
| Threat | Result |
|---|---|
| Upload an arbitrary binary as `application/octet-stream` to dodge the file-type allowlist | Rejected: plain uploads must resolve to an allowed, content-verified type; the content check fails closed ✔ |
| Read a file in a *private folder* by its bare id / old URL | Needs the folder's current token; storage URLs are never listed for those files and are rotated when a file goes behind a private folder ✔ |
| Keep reading an encrypted file after its link expired or was regenerated | Ciphertext needs the current token ✔ |
| Delete, rename or privatise (and take the only new token of) someone else's *public* item | Needs the creator's manage key; only a hash is stored ✔ |
| Deleting a private folder spilled its files into the public gallery | Its files become private instead ✔ |
| Batch-ZIP of files that sit in a private folder | Excluded ✔ |
| Unbounded ZIP / abandoned downloads holding storage connections open | Entries stream one at a time, abort when the client disconnects, and are capped ✔ |

## Reporting
Please open a private security advisory on the GitHub repository rather than a public issue.
