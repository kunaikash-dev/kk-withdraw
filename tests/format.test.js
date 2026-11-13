"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const f = require("./fakes.js");
const { core } = f;

test("amounts are written in full at the token's precision, grouped as on the plate", () => {
  assert.equal(core.formatUnits(120000000n, 6), "120.000000");
  assert.equal(core.formatUnits(18402551200n, 6), "18,402.551200");
  assert.equal(core.formatUnits(0n, 6), "0.000000");
  assert.equal(core.formatUnits(5n, 6), "0.000005");
  assert.equal(core.formatUnits(1000n, 3), "1.000");
  assert.equal(core.formatUnits(1234567n, 0), "1,234,567");
  assert.equal(core.formatUnits(18446744073709551615n, 6), "18,446,744,073,709.551615");
  assert.throws(() => core.formatUnits(-1n, 6));
});

test("dates are written in UTC as on the plate", () => {
  assert.equal(core.formatUtc(Date.UTC(2026, 10, 23, 16, 0)), "23 Nov 2026, 16:00 UTC");
  assert.equal(core.formatUtc(Date.UTC(2026, 11, 1, 9, 5, 59)), "1 Dec 2026, 09:05 UTC");
  assert.equal(core.formatUtc(Date.UTC(2027, 0, 9, 0, 0)), "9 Jan 2027, 00:00 UTC");
});

test("a countdown is days, then hours, minutes and seconds", () => {
  assert.equal(core.formatLeft(2 * 86400000 + 7 * 3600000 + 13 * 60000), "2 d 07:13:00");
  assert.equal(core.formatLeft(23 * 3600000 + 18 * 60000), "23:18:00");
  assert.equal(core.formatLeft(59999), "00:00:59");
  assert.equal(core.formatLeft(-5), "00:00:00");
});

test("short forms as on the plate", () => {
  assert.equal(core.shortContract(f.CONTRACT), "klv1qqqq…acu7");
  assert.equal(core.shortPlayer("klv1y9u" + "q".repeat(51) + "e38d"), "klv1y9u…e38d");
  assert.equal(core.shortHash(f.SEAL_HASH), "9c41e0…d7a352");
});

test("an address round-trips through bech32, and a broken one is refused", () => {
  const bytes = Array.from({ length: 32 }, (_, i) => i);
  assert.deepEqual(core.decodeAddress(core.encodeAddress(bytes)), bytes);
  assert.equal(core.isAddress(f.CONTRACT), true);
  assert.equal(core.isAddress(f.CONTRACT.slice(0, -1) + "8"), false);
  assert.equal(core.isAddress("klv1"), false);
  assert.equal(core.isAddress(7), false);
});
