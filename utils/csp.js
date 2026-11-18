// Content-Security-Policy for the app's pages and API.
//
//  • script-src 'self': only our own files run — an injected <script> or a script
//    from another host is blocked. (The pages used to carry an inline theme script;
//    it is now /js/theme-init.js precisely so this can be strict.)
//  • script-src-attr 'unsafe-inline': the UI still uses inline onclick="…" handlers,
//    which a blocked-inline policy would break. This is the remaining gap — an
//    injected inline handler (e.g. <img onerror>) still runs; closing it means moving
//    those handlers to addEventListener.
//  • Everything else is pinned to this origin, with https: images/media allowed for
//    storage-hosted files and link-preview thumbnails, and blob:/data: for decrypted
//    previews and QR codes. connect-src 'self' means a script that did get in still
//    can't send data to another host.
//  • /api-docs (Swagger UI) needs inline scripts, so it keeps only the base rules.
//
// CSP_REPORT_ONLY=true is a trial mode: only the base rules are enforced, and the
// browser reports (in the console) what the strict policy WOULD have blocked.
export const BASE_CSP = "frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'";

export const STRICT_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "script-src-attr 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "media-src 'self' blob: https:",
  "font-src 'self'",
  "connect-src 'self'",
  BASE_CSP,
].join("; ");

// [[headerName, value], …] to set for a request path.
export const cspHeaders = (path, reportOnly = false) => {
  if (String(path).startsWith("/api-docs")) return [["Content-Security-Policy", BASE_CSP]];
  if (reportOnly) return [["Content-Security-Policy", BASE_CSP], ["Content-Security-Policy-Report-Only", STRICT_CSP]];
  return [["Content-Security-Policy", STRICT_CSP]];
};
