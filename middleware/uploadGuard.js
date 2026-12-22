// Bound the aggregate declared multipart size and request count before buffering.
// The byte budget is per process, not a guarantee about total RSS (parsing and
// storage SDKs can make temporary copies).
const MiB = 1024 * 1024;
const BODY_OVERHEAD_BYTES = MiB;
const positiveInteger = (value, fallback) => {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : fallback;
};

export const createUploadGuard = ({ maxConcurrent, maxFileBytes, maxBufferedBytes } = {}) => {
  let active = 0, bytes = 0;
  const reservations = new WeakMap();
  const guard = (req, res, next) => {
    const limit = positiveInteger(maxConcurrent ?? process.env.MAX_CONCURRENT_UPLOADS, 4);
    const budget = positiveInteger(maxBufferedBytes ?? Number(process.env.MAX_INFLIGHT_UPLOAD_MB) * MiB, 104 * MiB);
    const declared = Number(req.headers["content-length"]);
    if (!Number.isSafeInteger(declared) || declared <= 0) {
      return res.status(411).json({ message: "Upload error: a Content-Length header is required" });
    }
    if ((maxFileBytes && declared > maxFileBytes + BODY_OVERHEAD_BYTES) || declared > budget) {
      return res.status(413).json({ message: "Upload error: File too large" });
    }
    if (active >= limit || bytes + declared > budget) {
      res.setHeader("Retry-After", "5");
      return res.status(503).json({ message: "Server is busy with other uploads — please retry in a few seconds" });
    }
    active++;
    bytes += declared;
    const reservation = { held: false };
    const release = () => {
      if (!reservations.delete(req)) return;
      active--;
      bytes -= declared;
    };
    reservation.release = release;
    reservations.set(req, reservation);
    const onDone = () => { if (!reservation.held) release(); };
    res.on("finish", onDone);
    res.on("close", onDone);
    next();
  };
  // A disconnected client does not cancel an already-running storage operation.
  // Keep its reserved capacity until the controller's promise settles.
  guard.hold = (req) => {
    const reservation = reservations.get(req);
    if (!reservation) return () => {};
    reservation.held = true;
    return reservation.release;
  };
  guard.inFlight = () => active;
  guard.inFlightBytes = () => bytes;
  return guard;
};
