import crypto from "crypto";

// ── Share token generation ───────────────────────────────────────────────────
// Tokens are drawn from a 36-character alphabet (0-9, lowercase a-z). Lowercase
// only avoids the "capital I or lowercase l" confusion for something meant to be
// typed from memory or read over a call.
//
// LENGTH. Tokens used to be 6 characters (36^6 ≈ 2.2 billion). That is fine
// against one *specific* token behind a 30-attempts-per-minute limit, but a
// guesser doesn't need a specific one: ANY valid token opens something, so the
// chance of a hit per guess is (number of private items) / 2.2 billion, and with
// thousands of items one IP could expect a hit within days. New tokens are now 10
// characters (36^10 ≈ 3.6 quadrillion — about 1.6 million times harder), still
// short enough to type. Set TOKEN_LENGTH (6–16) to trade typeability for strength.
//
// Tokens already in the database (6 chars, or the original 16 hex) are untouched
// and keep working — this only applies to newly created or regenerated tokens.
const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyz";
const DEFAULT_TOKEN_LENGTH = 10;
const configuredLength = () => {
  const n = Number(process.env.TOKEN_LENGTH);
  return Number.isInteger(n) && n >= 6 && n <= 16 ? n : DEFAULT_TOKEN_LENGTH;
};

export const generateToken = (length = configuredLength()) => {
  let token = "";
  for (let i = 0; i < length; i++) {
    // crypto.randomInt is uniformly distributed (unlike `randomBytes() %
    // alphabet.length`, which would very slightly favor some characters)
    // and still backed by the OS CSPRNG.
    token += ALPHABET[crypto.randomInt(ALPHABET.length)];
  }
  return token;
};
