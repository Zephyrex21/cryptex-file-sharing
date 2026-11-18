import { describe, it, expect, afterEach } from "vitest";
import { generateToken } from "../utils/token.js";

describe("generateToken — short, human-friendly share tokens", () => {
  afterEach(() => { delete process.env.TOKEN_LENGTH; });

  it("is 10 characters by default (36^10 ≈ 3.6e15 — a guesser hitting ANY token is no longer realistic)", () => {
    for (let i = 0; i < 200; i++) expect(generateToken()).toHaveLength(10);
  });

  it("TOKEN_LENGTH tunes it within 6–16 and ignores nonsense", () => {
    process.env.TOKEN_LENGTH = "6";  expect(generateToken()).toHaveLength(6);
    process.env.TOKEN_LENGTH = "16"; expect(generateToken()).toHaveLength(16);
    for (const bad of ["5", "17", "abc", "", "6.5", "-1"]) { process.env.TOKEN_LENGTH = bad; expect(generateToken()).toHaveLength(10); }
  });

  it("only uses lowercase letters and digits (no ambiguous capital I / lowercase l mixups, nothing needing URL-encoding)", () => {
    for (let i = 0; i < 500; i++) expect(generateToken()).toMatch(/^[0-9a-z]{10}$/);
  });

  it("doesn't repeat across a large sample (sanity check that it's actually random)", () => {
    const seen = new Set();
    for (let i = 0; i < 5000; i++) seen.add(generateToken());
    // 5000 draws from 36^10: a collision is astronomically unlikely
    expect(seen.size).toBe(5000);
  });

  it("uses the whole alphabet, not a biased subset", () => {
    const seenChars = new Set();
    for (let i = 0; i < 2000; i++) for (const c of generateToken()) seenChars.add(c);
    expect(seenChars.size).toBe(36);
  });

  it("honours an explicit length", () => {
    expect(generateToken(10)).toHaveLength(10);
  });
});
