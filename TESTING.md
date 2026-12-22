# Testing and release verification

## Automated checks

| Command | Coverage |
| --- | --- |
| `npm run lint` | Backend, scripts and test source |
| `npm test` | Vitest crypto, authorization, upload, quota, storage and controller regressions; HTTP moderation boundary |
| `npm --prefix e2e test` | Real UI code in jsdom with an in-memory/mock API |
| `npm --prefix e2e run test:browser` | Chromium interaction, CSP, encrypted upload request and multi-file sharing; mock API |
| `npm audit --omit=dev --audit-level=high` | Known production dependency vulnerabilities |

Install the two dependency trees with `npm ci` and `npm --prefix e2e ci`. To install Chromium use
`cd e2e && npx playwright install chromium` (add `--with-deps` on supported Linux hosts).
GitHub Actions runs the supported Node matrix and pins browser runner OS for reproducibility.

## Security regression cases

- New uploads require ciphertext metadata; ordinary plaintext uploads are rejected in production.
- Creator management credentials and read tokens are not interchangeable.
- AES-GCM format round trips, key isolation, IV uniqueness, authenticated chunk order and tamper detection.
- Private files and folders cannot be accessed with only a bare ID; signed upstream URLs are not exposed.
- Admin routes are disabled by default, reject invalid credentials, and return only allowlisted metadata.
- A moderation credential cannot authorize ordinary file reads, owner deletion or folder mutation.
- Operator deletion needs an exact ID confirmation and reports incomplete storage cleanup honestly. Chromium tests the inventory filters, details, selection, cancelled and confirmed bulk deletion, and locking. Search is limited to public plaintext labels or exact item IDs.
- Folder membership and file records are removed together; object storage removal follows commit.

## Manual release smoke test (dedicated test environment)

1. Confirm process liveness `/healthz` and DB readiness `/readyz`.
2. Upload a synthetic file; confirm the browser encrypts it and a full share link is generated.
3. Open the link in a second browser, download and compare bytes; verify a wrong or absent key fails.
4. Verify a recipient cannot delete or rename an item; confirm creator deletion works.
5. Configure a temporary moderation key, sign in to `/admin`, confirm minimal metadata, and delete a **synthetic** test item.
6. Verify the record is inaccessible, folder references are removed and the corresponding storage object is gone.
7. Lock the console, rotate the key and verify the old key is rejected. Remove the test credential.

## Integration gaps

The unit and browser suites use mocks rather than a live MongoDB/Supabase production account.
A dedicated Supabase test bucket can be checked with `npm run test:storage`, as detailed in
[docs/OPERATIONS.md](docs/OPERATIONS.md). Real transaction guarantees, live storage migration,
multi-instance quotas, and production moderation cleanup require integration verification.
