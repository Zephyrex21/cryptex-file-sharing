import { createHash, timingSafeEqual } from "node:crypto";

// Only a SHA-256 hash of a randomly generated 32-byte key is configured.
// Disabled by default; never accept a query parameter, cookie or share token.
export function requireModerator(req, res, next) {
  res.setHeader("Cache-Control", "no-store");
  const configured = process.env.ADMIN_MODERATION_KEY_HASH || "";
  if (!/^[a-f0-9]{64}$/i.test(configured)) {
    return res.status(503).json({ message: "Moderation is disabled" });
  }
  const key = req.get("X-Admin-Key") || "";
  if (!/^[A-Za-z0-9_-]{43}$/.test(key)) {
    return res.status(401).json({ message: "Invalid moderation credential" });
  }
  const actual = createHash("sha256").update(key).digest();
  if (!timingSafeEqual(actual, Buffer.from(configured, "hex"))) {
    return res.status(401).json({ message: "Invalid moderation credential" });
  }
  next();
}
