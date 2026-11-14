"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const f = require("./fakes.js");
const { core } = f;

const entry = () => core.validateConfig(f.goodRaw()).contracts[f.CONTRACT];
const needed = () => core.klvNeeded(core.CLAIM_FEE_KLV);
const kinds = (calls) => calls.map((call) => call[0]);

test("the fee figures are the old page's", () => {
  assert.equal(core.CLAIM_FEE_KLV, 12368148n);
  assert.equal(needed(), 14841778n);
  assert.equal(core.playFeeUnits(needed(), 1n, 500n), 29683n);
});

test("the fee route: KLV, the fee pool, or neither", () => {
  const cost = core.playFeeUnits(needed(), 1n, 500n);
  const bare = core.playFeeUnits(core.CLAIM_FEE_KLV, 1n, 500n);
  const pool = { active: true, fRatioKDA: 1n, fRatioKLV: 500n, klvBalance: needed() };
  assert.equal(core.claimFeeDecision(needed(), 0n, null).route, "klv");
  assert.equal(core.claimFeeDecision(needed() - 1n, cost, pool).route, "pool");
  assert.equal(core.claimFeeDecision(needed() - 1n, bare, pool).route, "none", "the token must cover the margin too");
  assert.equal(core.claimFeeDecision(needed() - 1n, cost, Object.assign({}, pool, { klvBalance: needed() - 1n })).route, "none", "the pool must hold the fee");
  assert.equal(core.claimFeeDecision(0n, cost - 1n, pool).route, "none");
  assert.equal(core.claimFeeDecision(0n, cost, Object.assign({}, pool, { active: false })).route, "none", "an inactive pool does not pay");
  assert.equal(core.claimFeeDecision(0n, cost, null).message, core.FEE_SHORT);
});

test("the claim call is claimFinal, type 63, with no fee argument on the KLV route", () => {
  const call = core.claimCall({ contract: f.CONTRACT, tokenId: f.TOKEN, route: "klv" });
  assert.deepEqual(call.contracts, [{ type: 63, payload: { address: f.CONTRACT, scType: 0 } }]);
  assert.deepEqual(call.data, [Buffer.from("claimFinal").toString("base64")]);
  assert.deepEqual(call.fee, []);
});

test("the claim call pays its fee from the token's pool on the pool route", () => {
  const call = core.claimCall({ contract: f.CONTRACT, tokenId: f.TOKEN, route: "pool" });
  assert.deepEqual(call.fee, [{ kdaFee: f.TOKEN }]);
});

test("no claim call is built without a fee route", () => {
  assert.throws(() => core.claimCall({ contract: f.CONTRACT, tokenId: f.TOKEN, route: "none" }), (error) => error.message === core.FEE_SHORT);
});

test("with enough KLV the claim builds one call with two arguments, then signs and broadcasts it", async () => {
  const player = f.address(7);
  const wallet = f.fakeHost({ klv: Number(needed()), address: player });
  const net = f.fakeFetch({});
  const outcome = await core.runClaim({ host: wallet.host, entry: entry(), foreign: false, confirmed: false, address: player, fetchFn: net.fetchFn });
  assert.deepEqual(outcome, { phase: "waiting", hash: f.TX_HASH });
  const builds = wallet.calls.filter((call) => call[0] === "build");
  assert.equal(builds.length, 1);
  assert.equal(builds[0][1].length, 2);
  assert.deepEqual(builds[0][1][0], [{ type: 63, payload: { address: f.CONTRACT, scType: 0 } }]);
  assert.deepEqual(builds[0][1][1], ["Y2xhaW1GaW5hbA=="]);
  assert.deepEqual(wallet.surface.provider, { api: f.API, node: f.NODE });
  assert.equal(net.calls.length, 0, "the fee pool is not read with enough KLV");
  assert.deepEqual(kinds(wallet.calls).filter((kind) => kind !== "initialize" && kind !== "asset"), ["build", "sign", "broadcast"]);
});

test("short of KLV the claim reads the entry token's pool at the entry's API and pays the fee from it", async () => {
  const player = f.address(7);
  const cost = core.playFeeUnits(needed(), 1n, 500n);
  const wallet = f.fakeHost({ klv: 0, play: Number(cost), address: player });
  const poolUrl = f.API + "/v1.0/assets/pool/" + f.TOKEN;
  const net = f.fakeFetch({ get: { [poolUrl]: f.json(200, { data: { pool: { active: true, fRatioKDA: 1, fRatioKLV: 500, klvBalance: Number(needed()) } } }) } });
  const outcome = await core.runClaim({ host: wallet.host, entry: entry(), foreign: false, confirmed: false, address: player, fetchFn: net.fetchFn });
  assert.equal(outcome.phase, "waiting");
  assert.deepEqual(net.calls.map((call) => call.url), [poolUrl]);
  const build = wallet.calls.find((call) => call[0] === "build");
  assert.equal(build[1].length, 3);
  assert.deepEqual(build[1][2], { kdaFee: f.TOKEN });
  assert.ok(wallet.calls.every((call) => call[0] !== "asset" || call[1] === f.TOKEN));
});

test("with neither enough KLV nor enough of the token nothing is built, signed or broadcast", async () => {
  const player = f.address(7);
  const cost = core.playFeeUnits(needed(), 1n, 500n);
  const wallet = f.fakeHost({ klv: 0, play: Number(cost) - 1, address: player });
  const net = f.fakeFetch({ get: { [f.API + "/v1.0/assets/pool/" + f.TOKEN]: f.json(200, { data: { pool: { active: true, fRatioKDA: 1, fRatioKLV: 500, klvBalance: Number(needed()) } } }) } });
  const outcome = await core.runClaim({ host: wallet.host, entry: entry(), foreign: false, confirmed: false, address: player, fetchFn: net.fetchFn });
  assert.deepEqual(outcome, { phase: "failed", reason: core.FEE_SHORT });
  assert.ok(!kinds(wallet.calls).some((kind) => kind === "build" || kind === "sign" || kind === "broadcast"));
});

test("a contract outside the list is refused until the box is ticked, then claimed on that contract", async () => {
  const other = f.address(9);
  const chosen = core.selectEntry(core.validateConfig(f.goodRaw()), "?contract=" + other + "&token=" + f.TOKEN + "&network=testnet");
  const player = f.address(7);
  const wallet = f.fakeHost({ klv: Number(needed()), address: player });
  const first = await core.runClaim({ host: wallet.host, entry: chosen.entry, foreign: true, confirmed: false, address: player, fetchFn: f.fakeFetch({}).fetchFn });
  assert.deepEqual(first, { phase: "refused", reason: core.FOREIGN });
  assert.equal(wallet.calls.length, 0);
  const second = await core.runClaim({ host: wallet.host, entry: chosen.entry, foreign: true, confirmed: true, address: player, fetchFn: f.fakeFetch({}).fetchFn });
  assert.equal(second.phase, "waiting");
  const build = wallet.calls.find((call) => call[0] === "build");
  assert.equal(build[1][0][0].payload.address, other);
  assert.equal(build[1].length, 2);
});

test("a wallet that does not sign gives cancelled, and nothing is broadcast", async () => {
  const player = f.address(7);
  const wallet = f.fakeHost({ klv: Number(needed()), address: player, sign: "User rejected the transaction" });
  const outcome = await core.runClaim({ host: wallet.host, entry: entry(), foreign: false, confirmed: false, address: player, fetchFn: f.fakeFetch({}).fetchFn });
  assert.equal(outcome.phase, "cancelled");
  assert.ok(!kinds(wallet.calls).includes("broadcast"));
});

test("a node that refuses the call while it is built gives failed with its reason", async () => {
  const player = f.address(7);
  const wallet = f.fakeHost({ klv: Number(needed()), address: player, build: "final balances can be claimed once the veto window has passed" });
  const outcome = await core.runClaim({ host: wallet.host, entry: entry(), foreign: false, confirmed: false, address: player, fetchFn: f.fakeFetch({}).fetchFn });
  assert.equal(outcome.phase, "failed");
  assert.match(outcome.reason, /veto window/);
  assert.ok(!kinds(wallet.calls).includes("sign"));
});

test("a wallet that moved to another address is not claimed for", async () => {
  const wallet = f.fakeHost({ klv: Number(needed()), address: f.address(8) });
  const outcome = await core.runClaim({ host: wallet.host, entry: entry(), foreign: false, confirmed: false, address: f.address(7), fetchFn: f.fakeFetch({}).fetchFn });
  assert.equal(outcome.phase, "moved");
  assert.equal(outcome.address, f.address(8));
  assert.ok(!kinds(wallet.calls).includes("build"));
});

test("a broadcast without a usable transaction hash is followed through finalOf, never failed into a second claim", async () => {
  const player = f.address(7);
  for (const hash of [null, "not-a-transaction-hash"]) {
    const wallet = f.fakeHost({ klv: Number(needed()), address: player, hash });
    const outcome = await core.runClaim({ host: wallet.host, entry: entry(), foreign: false, confirmed: false, address: player, fetchFn: f.fakeFetch({}).fetchFn });
    assert.deepEqual(outcome, { phase: "waiting", hash: null }, String(hash));
  }
});

test("a broadcast the node refuses sent nothing: failed with the node's reason, so Try again is safe", async () => {
  const player = f.address(7);
  const wallet = f.fakeHost({ klv: Number(needed()), address: player });
  wallet.surface.broadcastTransactions = async () => ({ data: null, error: "validation error: invalid transaction 0: insufficient funds", code: "internal_issue" });
  const outcome = await core.runClaim({ host: wallet.host, entry: entry(), foreign: false, confirmed: false, address: player, fetchFn: f.fakeFetch({}).fetchFn });
  assert.deepEqual(outcome, { phase: "failed", reason: "The network refused the transaction: validation error: invalid transaction 0: insufficient funds" });
});

const built = (calls) => kinds(calls).filter((kind) => kind === "build" || kind === "sign" || kind === "broadcast");

test("a wallet that cannot connect at the moment of the claim gives failed with its reason, and nothing is built", async () => {
  const player = f.address(7);
  const wallet = f.fakeHost({ klv: Number(needed()), address: player });
  wallet.surface.initialize = async () => {
    throw new Error("Klever Wallet is locked");
  };
  const outcome = await core.runClaim({ host: wallet.host, entry: entry(), foreign: false, confirmed: false, address: player, fetchFn: f.fakeFetch({}).fetchFn });
  assert.deepEqual(outcome, { phase: "failed", reason: "Klever Wallet is locked" });
  assert.deepEqual(built(wallet.calls), []);
});

test("a balance that cannot be read, in the wallet or at the fee pool, gives failed with its reason, and nothing is built", async () => {
  const player = f.address(7);
  const wallet = f.fakeHost({ klv: Number(needed()), address: player });
  wallet.surface.getBalance = async () => {
    throw new Error("the wallet could not read its balance");
  };
  let outcome = await core.runClaim({ host: wallet.host, entry: entry(), foreign: false, confirmed: false, address: player, fetchFn: f.fakeFetch({}).fetchFn });
  assert.deepEqual(outcome, { phase: "failed", reason: "the wallet could not read its balance" });
  assert.deepEqual(built(wallet.calls), []);
  const short = f.fakeHost({ klv: 0, play: 1000000, address: player });
  const net = f.fakeFetch({ get: { [f.API + "/v1.0/assets/pool/" + f.TOKEN]: f.json(503, { error: "unavailable" }) } });
  outcome = await core.runClaim({ host: short.host, entry: entry(), foreign: false, confirmed: false, address: player, fetchFn: net.fetchFn });
  assert.deepEqual(outcome, { phase: "failed", reason: "the fee pool answered 503" });
  assert.deepEqual(built(short.calls), []);
});

test("a broadcast that fails gives failed with its reason, after the one signature", async () => {
  const player = f.address(7);
  const wallet = f.fakeHost({ klv: Number(needed()), address: player });
  wallet.surface.broadcastTransactions = async () => {
    throw new Error("the node did not accept the transaction");
  };
  const outcome = await core.runClaim({ host: wallet.host, entry: entry(), foreign: false, confirmed: false, address: player, fetchFn: f.fakeFetch({}).fetchFn });
  assert.deepEqual(outcome, { phase: "failed", reason: "the node did not accept the transaction" });
  assert.deepEqual(built(wallet.calls), ["build", "sign"]);
});

test("an account without the token counts as holding none of it", async () => {
  const wallet = f.fakeHost({ klv: 5, play: 0 });
  assert.deepEqual(await core.walletFunds(wallet.surface, f.TOKEN), { klv: 5n, play: 0n });
});
