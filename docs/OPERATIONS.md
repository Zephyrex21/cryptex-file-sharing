# Cryptex operations and moderation

## Operator setup: delete any uploaded item

Moderation is disabled unless a valid `ADMIN_MODERATION_KEY_HASH` is configured.
Generate a random 32-byte credential on your own computer (Node.js installed):

```bash
node -e "const c=require('node:crypto'); const k=c.randomBytes(32).toString('base64url'); console.log('KEY:',k); console.log('HASH:',c.createHash('sha256').update(k).digest('hex'))"
```

1. Save the **KEY** in your password manager. Do not send it in chat, put it in a URL or commit it to Git.
2. In the Render dashboard for the service whose URL ends in `-9243.onrender.com`, open Environment. Add `ADMIN_MODERATION_KEY_HASH` with the **HASH** value, not the key.
3. Save and deploy the service. Visit `/admin` over HTTPS and paste the KEY.
4. Review inventory totals and estimated storage against the configured quota. Search by exact item ID or public plaintext label; filter by type, visibility, and encryption, and sort by age.
5. Use Details to inspect safe metadata or copy an ID. Export the currently loaded inventory as JSON if needed. Select up to 20 entries and confirm a bulk deletion, or delete a single item. Review the outcome and any cleanup warnings.
6. Press **Lock** when finished. The console also locks after 15 minutes of inactivity and clears inventory, credentials and session activity from the page.

The browser holds the credential only in page memory. It clears it on lock or navigation; it is not
stored in cookies, browser storage, URL, or application source. The server compares a SHA-256 digest
in constant time and rate-limits authentication failures and operator requests. Rotate by generating a
new key/hash and redeploying; remove the environment value to disable moderation. The credential
does not authorize normal download, preview, owner mutation, token reset, folder administration or decryption.

Private and encrypted filenames are not shown. Use an item's identifier, timestamp and size to
identify ciphertext. A public legacy label may be shown, but no share token, owner secret or object
URL is returned. Bulk actions run individual confirmed requests sequentially. A failed entry stays in the inventory; a rate limit stops remaining deletions. Session activity is local and is cleared on lock; durable logs are server-side. The operation removes the metadata record and folder membership in a MongoDB
transaction; it then attempts storage removal and reports a warning if cleanup fails.
Review structured `moderator_delete` logs and storage removal warnings. The logs are operational,
not a tamper-proof audit ledger. Do not perform destructive tests on real user data.

## Deployment checklist

- Build: `npm ci`; start: `npm start`.
- Check trusted proxy settings and configure `/readyz` as the Render HTTP health-check path.
- Confirm that MongoDB has transaction support and the Supabase service role remains server-side.
- Keep private storage enabled; verify legacy links before changing existing bucket visibility.
- Check `/healthz`, `/readyz`, and `/app` after deployment. Test upload/share/download in a dedicated test environment.
- Use the production repository's main branch as the deployment source; synchronize reviewed code from the public development repo without force-pushing.
- Monitor logs, rate limiting, disk/storage pressure and readiness. No external alerting provider is configured by default.

## Private bucket migration

Existing public object URLs can bypass application access controls until the bucket is private.
First deploy and verify server-mediated signed reads using `STORAGE_PRIVATE_MODE=true`.
Run against the intended environment locally with secrets set:

```bash
npm run storage:private
```

Review the dry-run output, verify existing application share links and plan the interruption of
old direct storage URLs. Only after confirming those consequences:

```bash
npm run storage:private -- --apply
```

Test application download/preview and ensure unauthenticated direct storage access is denied.
Use a **dedicated private** test bucket for `npm run test:storage` (set `SUPABASE_TEST_BUCKET`).
It uploads and removes a test canary. Never use the production bucket for that test.

## Incident response

Rotate the operator credential if disclosed, revoke or rotate affected share tokens where appropriate,
and review deployment and storage logs. Removing an item cannot erase previously downloaded copies.
If metadata removal succeeds but object removal fails, use the secure Supabase dashboard or server logs
to reconcile only the corresponding object; avoid blanket bucket or folder deletions.


## Recovery and monitoring (3.0)

- The deletion transaction creates a durable storage cleanup job. A bounded worker retries pending jobs every minute with backoff, and checks that an object is not still referenced before retrying. Monitor structured `storage_cleanup` events. This is not a full bucket-wide orphan scanner.
- Failed upload cleanup uses the same queue when the intended storage path is known. An abrupt process crash before a cleanup job is recorded still requires operator reconciliation.
- Moderator deletion records are stored in MongoDB with a 90-day retention index; no private filenames, credentials or decryption keys are logged. The UI's activity list remains session-local.
- A read-only hourly bucket privacy check logs `storage_privacy` as private, public or unknown. A public or unknown result requires operator attention; no bucket settings are changed automatically.
- Shared MongoDB quota coordination is the default in 3.1. Provider usage can still differ from the MongoDB estimate (e.g. unknown legacy orphans). Use local mode only for a single process.
- Non-empty encrypted vaults cannot be deleted; delete their files first while the vault key is still available.
- Run `npm run verify` and the real Chromium suite in `e2e` before deployment; external monitoring and an isolated production-like storage test require the owner's configuration.


## 3.1 production verification

- In the authenticated control center, select **System health → Check system**. It reports actual bucket visibility, configured signed-read mode, quota coordination, and cleanup counts, without exposing bucket names, object paths, credentials or user metadata. A public/unknown bucket still requires the owner to follow the private migration procedure above.
- `STORAGE_QUOTA_MODE=shared` (default) uses MongoDB transactions and a shared lease ledger. Every admission includes committed bytes, active leases, and known pending cleanup sizes. Unreleased leases expire after one hour; object journals are checked after two hours. Storage requests time out after three minutes. Do not choose local mode for multi-instance deployments. If the shared quota database is unavailable, uploads are denied.
- Intended object paths are recorded before uploads in shared mode. The worker only deletes explicitly journaled objects after checking metadata references; it does not scan arbitrary bucket objects. Unknown historical orphans still require a reviewed inventory.
- Run the real MongoDB integration script against a dedicated loopback replica set: `MONGO_TEST_URI='mongodb://127.0.0.1:27017/?replicaSet=rs0' node scripts/check-mongo-quota.mjs`. This creates and deletes a randomly named isolated test database. CI runs it automatically. Firefox and WebKit smoke tests supplement the existing Chromium test.
- Run `npm run test:storage` with a dedicated test bucket and service credentials to verify anonymous denial, signed reads, and removal. Never use the production bucket.
- Configure Render's health check to `/readyz` and an external uptime monitor to `/healthz`. No outside monitoring vendor is provisioned automatically.

## Vault source workflow (3.2)

Edit the `public/js/vault-*.js` modules rather than the generated `app.js`. Run `npm run build:vault` after a change; lint rejects a stale bundle. The module order is declared in `scripts/build-vault.mjs`. The shipped browser still fetches one Vault bundle, with CI budgets and a synthetic 1,000-item browser regression. Reported timing is diagnostic, not a production Lighthouse score.

### Quality verification (3.3)

- `npm test` includes a synthetic 49 MiB authenticated-encryption round trip, verifies each source read is at most 1 MiB, compares SHA-256 digests, and checks that a corrupted final record is rejected. RSS snapshots are diagnostic, not a browser memory ceiling: ciphertext and plaintext Blobs still consume memory.
- Run `cd e2e && npm ci && npx playwright install chromium firefox webkit`, then `node quality.mjs` with `BROWSER_ENGINE=chromium|firefox|webkit` (one engine per run). The audit creates screenshots and axe WCAG 2.0/2.1 A/AA reports for home, Vault (synthetic items), and locked moderation, at 390 and 1440 px in both themes. Serious/critical findings, page errors, or horizontal overflow fail CI. Review moderate findings and screenshots manually; automated checks are not an accessibility certification.
- The production repository's **Production quality (read-only)** Actions workflow measures the live homepage and Vault with Lighthouse weekly or on manual dispatch. Reports are downloadable as workflow artifacts. Compare like-for-like mobile runs; cold starts, network and runner load affect scores. The audit does not upload or delete files.
- File creation remains in `fileUpload.js`; queries, links, file management, streaming delivery and ZIP implementation have separate controllers. Existing controller exports remain compatible with routes and tests.

### 3.4: startup, streaming and security checks

- Pages render immediately without a blocking preloader; the Vault is intentionally calmer, with static background and initial cards. Smaller homepage screens display static illustrations, while desktop animations are retained.
- v2/v3 ciphertext is authenticated directly from the response stream, with one record buffer and EOF lookahead. The full plaintext Blob is returned only after all records verify. This removes the separate full ciphertext download Blob, not all memory growth: the final plaintext Blob, uploads, network buffers and old v1 files still need memory.
- Run `node scripts/check-production.mjs` for a bounded read-only smoke test of deployed security headers, status endpoints and unauthenticated moderation denial. The production quality workflow also executes it. This is not an independent penetration test.
- To confirm the actual bucket configuration, unlock `/admin` and review **Operational health → Storage privacy** (must be Private) and **Signed reads** (must be Enabled). No storage setting is automatically altered.
- Render's idle suspension and instance limits are hosting-level constraints. A non-sleeping instance or migration requires the actual service owner's decision; no synthetic keep-alive traffic or paid upgrade is configured by this release.

## Gallery and upload capacity

- The Vault uses `GET /api/files?cursor=start&limit=100`, then the returned `nextCursor` until null. Each page is at most 100 records. The aggregation uses the ObjectId keyset, excludes private parents in MongoDB, and has a five-second database time limit. Legacy unpaged/offset requests remain supported. Gallery filtering/sorting applies to loaded pages.
- `MAX_CONCURRENT_UPLOADS` (default 4) and `MAX_INFLIGHT_UPLOAD_MB` (default 104 MiB) bound admitted multipart requests per process. Allow at least 51 MiB for max-size uploads. This is a declared-byte budget, not an RSS measurement; parsing and storage SDK overhead still require headroom. Storage operations retain their admission reservation after client disconnect until completion.
- Hosting CPU/RAM, MongoDB/Supabase capacity and the configured shared storage quota remain independent ceilings. Benchmark with representative data and traffic before increasing limits or adding instances.
