"use strict";
// Item 7: a wallet that never answers. From the press on Withdraw to the wallet's signature it has 90 seconds; without an
// answer by then the page says so and offers Try again (nothing was sent: the wallet never signed). A late answer is still
// followed while the page holds that claim, and dropped once Try again started another: never sent twice.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const f = require("./fakes.js");
const { core } = f;

const entry = () => core.validateConfig(f.goodRaw()).contracts[f.CONTRACT];
const needed = () => core.klvNeeded(core.CLAIM_FEE_KLV);
const player = () => f.address(7);
const FREEZE = Date.UTC(2030, 10, 23, 16, 0);
const VETO_END = Date.UTC(2030, 10, 25, 18, 30);
const SEALED = { state: 4n, freezeAt: BigInt(FREEZE / 1000), vetoEnds: BigInt(VETO_END / 1000), paused: false, protocol: 6n };
const OWED = { known: true, amount: 120000000n, claimed: false };

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

// The page's 90-second wait, on a clock the test fires.
function clock() {
  const asked = [];
  const ring = deferred();
  return { asked, fire: () => ring.resolve(), sleep: (ms) => { asked.push(ms); return ring.promise; } };
}

// A wallet whose approval the test answers: sign() resolves or rejects when the test says.
function slowWallet(over) {
  const wallet = f.fakeHost(Object.assign({ klv: Number(needed()), address: player() }, over));
  const approvals = [];
  wallet.surface.signTransaction = (tx) => {
    wallet.calls.push(["sign", tx]);
    const answer = deferred();
    approvals.push(answer);
    return answer.promise;
  };
  const sent = () => wallet.calls.filter((call) => call[0] === "broadcast").length;
  return Object.assign(wallet, { approvals, sent });
}

const settle = () => new Promise((resolve) => setImmediate(resolve));
const claimWith = (wallet, timer) =>
  core.runClaim({ host: wallet.host, entry: entry(), foreign: false, confirmed: false, address: player(), fetchFn: f.fakeFetch({}).fetchFn, answerMs: 90000, sleep: timer.sleep });

test("no answer from the wallet within 90 seconds of Withdraw: noanswer, and nothing was sent", { timeout: 5000 }, async () => {
  const wallet = slowWallet();
  const timer = clock();
  const run = claimWith(wallet, timer);
  await settle();
  assert.equal(wallet.approvals.length, 1, "the wallet was asked to approve");
  timer.fire();
  const outcome = await run;
  assert.equal(outcome.phase, "noanswer");
  assert.equal(outcome.reason, core.NO_ANSWER);
  assert.deepEqual(timer.asked, [90000]);
  assert.equal(wallet.sent(), 0, "nothing broadcast");
});

test("the 90 seconds cover the whole road to the signature: a wallet that never initializes", { timeout: 5000 }, async () => {
  const wallet = slowWallet();
  wallet.surface.initialize = () => new Promise(() => {});
  const timer = clock();
  const run = claimWith(wallet, timer);
  timer.fire();
  const outcome = await run;
  assert.equal(outcome.phase, "noanswer");
  assert.ok(!wallet.calls.some((call) => call[0] === "build"), "nothing built");
});

test("a wallet that answers in time is not cut off, also when its broadcast takes longer than the 90 seconds", { timeout: 5000 }, async () => {
  const wallet = slowWallet();
  const broadcast = deferred();
  wallet.surface.broadcastTransactions = (txs) => {
    wallet.calls.push(["broadcast", txs]);
    return broadcast.promise;
  };
  const timer = clock();
  const run = claimWith(wallet, timer);
  await settle();
  wallet.approvals[0].resolve({ signed: true });
  await settle();
  timer.fire();
  await settle();
  broadcast.resolve({ data: { txsHashes: [f.TX_HASH] } });
  assert.deepEqual(await run, { phase: "waiting", hash: f.TX_HASH });
  assert.equal(wallet.sent(), 1);
});

test("a late signature while the page still holds the unanswered claim is broadcast once, and followed", { timeout: 5000 }, async () => {
  const wallet = slowWallet();
  const timer = clock();
  const run = claimWith(wallet, timer);
  await settle();
  timer.fire();
  const outcome = await run;
  const taken = [];
  const late = core.lateClaim(outcome.late, (answer) => {
    taken.push(answer.phase);
    return true;
  });
  wallet.approvals[0].resolve({ signed: true });
  assert.deepEqual(await late, { phase: "waiting", hash: f.TX_HASH });
  assert.deepEqual(taken, ["signed"]);
  assert.equal(wallet.sent(), 1);
});

test("a late signature after Try again is dropped: the claim is sent once, never twice", { timeout: 5000 }, async () => {
  const wallet = slowWallet();
  const first = clock();
  const firstRun = claimWith(wallet, first);
  await settle();
  first.fire();
  const unanswered = await firstRun;
  let holds = "first";
  const late = core.lateClaim(unanswered.late, () => holds === "first");
  // Try again: a second request, which the player approves.
  holds = "second";
  const second = clock();
  const secondRun = claimWith(wallet, second);
  await settle();
  assert.equal(wallet.approvals.length, 2);
  wallet.approvals[1].resolve({ signed: "second" });
  assert.deepEqual(await secondRun, { phase: "waiting", hash: f.TX_HASH });
  // Then the first approval comes in after all.
  wallet.approvals[0].resolve({ signed: "first" });
  assert.deepEqual(await late, { phase: "dropped" });
  assert.equal(wallet.sent(), 1, "one broadcast in all");
  assert.deepEqual(wallet.calls.filter((call) => call[0] === "broadcast").map((call) => call[1][0].signed), ["second"]);
});

test("a late refusal while the page still holds the claim shows as not approved", { timeout: 5000 }, async () => {
  const wallet = slowWallet();
  const timer = clock();
  const run = claimWith(wallet, timer);
  await settle();
  timer.fire();
  const outcome = await run;
  const late = core.lateClaim(outcome.late, () => true);
  wallet.approvals[0].reject(new Error("User rejected the transaction"));
  assert.deepEqual(await late, { phase: "cancelled", reason: "User rejected the transaction" });
  assert.equal(wallet.sent(), 0);
});

test("the page takes a late answer in the same turn as its broadcast, so no Try again can come between them", { timeout: 5000 }, async () => {
  const wallet = slowWallet();
  const order = [];
  wallet.surface.broadcastTransactions = async (txs) => {
    order.push("broadcast");
    return { data: { txsHashes: [f.TX_HASH] } };
  };
  const timer = clock();
  const run = claimWith(wallet, timer);
  await settle();
  timer.fire();
  const outcome = await run;
  const late = core.lateClaim(outcome.late, () => {
    order.push("take");
    queueMicrotask(() => order.push("anything else"));
    return true;
  });
  wallet.approvals[0].resolve({ signed: true });
  await late;
  assert.deepEqual(order, ["take", "broadcast", "anything else"]);
});

// ---- what the page shows ----

function view(claim) {
  return core.viewModel({
    contracts: [{ entry: entry(), status: SEALED, sealed: null, final: OWED, claim }],
    selected: 0,
    foreign: false,
    confirmed: false,
    wallet: { present: true, asked: true, address: player() },
    note: "",
    copied: {},
    now: Date.UTC(2030, 10, 27, 9, 0),
  });
}

test("the card after 90 seconds without an answer: the plate's words, the untouched balance, and Try again", () => {
  const vm = view({ phase: "noanswer", amount: 120000000n });
  assert.equal(vm.state, "noanswer");
  assert.equal(vm.card, "error");
  assert.equal(vm.errTitle, "Klever Wallet did not answer");
  assert.equal(vm.errLine, "Klever Wallet gave no answer within 90 seconds, so nothing was sent. If you approve it in the wallet after all, this page goes on with it; otherwise, try again.");
  assert.equal(vm.untouched, "120.000000 TKUNAI");
  assert.equal(vm.claimDisabled, false, "Try again can be pressed");
  assert.equal(vm.note, "", "the card says it; no second line under it");
  assert.equal(vm.announce, "Klever Wallet did not answer");
  assert.equal(core.onItsWay({ phase: "noanswer" }), false, "not on its way: a second request is allowed");
});

const page = () => fs.readFileSync(path.join(f.ROOT, "page.js"), "utf8");

test("page.js gives the wallet 90 seconds, takes a late answer only while it holds that claim, and settles it like any other", () => {
  const text = page();
  assert.match(text, /var WALLET_ANSWER_MS = 90000;/);
  assert.match(text, /var outcome = await K\.runClaim\(\{\n {6}host: window,[\s\S]*?\n {6}answerMs: WALLET_ANSWER_MS,\n {6}sleep: sleep,\n {6}mayBroadcast: [^\n]*\n {4}\}\);\n {4}await settle\(contract, amount, outcome\);/);
  assert.match(
    text,
    /if \(outcome\.phase === "noanswer"\) \{\n {6}var silent = \{ phase: "noanswer", amount: amount \};\n {6}contract\.claim = silent;\n {6}render\(\);\n {6}var late = await K\.lateClaim\(outcome\.late, function \(answer\) \{\n {8}if \(contract\.claim !== silent\) return false;\n {8}if \(K\.listMismatch\(contract\)\) \{\n {10}contract\.claim = null;\n {10}render\(\);\n {10}return false;\n {8}\}\n {8}contract\.claim = answer\.phase === "signed" \? \{ phase: "waiting", amount: amount, hash: null \} : silent;\n {8}render\(\);\n {8}return true;\n {6}\}\);\n {6}return settle\(contract, amount, late\);\n {4}\}/
  );
  assert.match(text, /if \(outcome\.phase === "dropped"\) return;/);
});

// The owner's decision of 7 Dec 2026 on the review of the second push: when the page finds, after the press on Withdraw,
// that the contract's published list does not match the chain, an approval that comes in after that is not sent, in time
// or late. The block wins over the late-answer rule.
test("an approval in time is not sent when the page found a mismatch since the press: withheld", { timeout: 5000 }, async () => {
  const wallet = slowWallet();
  const timer = clock();
  let mismatch = false;
  const run = core.runClaim({ host: wallet.host, entry: entry(), foreign: false, confirmed: false, address: player(), fetchFn: f.fakeFetch({}).fetchFn, answerMs: 90000, sleep: timer.sleep, mayBroadcast: () => !mismatch });
  await settle();
  mismatch = true;
  wallet.approvals[0].resolve({ signed: true });
  assert.deepEqual(await run, { phase: "withheld" });
  assert.equal(wallet.sent(), 0, "nothing broadcast");
  // Without a mismatch the same signature is sent.
  const other = slowWallet();
  const again = core.runClaim({ host: other.host, entry: entry(), foreign: false, confirmed: false, address: player(), fetchFn: f.fakeFetch({}).fetchFn, answerMs: 90000, sleep: clock().sleep, mayBroadcast: () => true });
  await settle();
  other.approvals[0].resolve({ signed: true });
  assert.deepEqual(await again, { phase: "waiting", hash: f.TX_HASH });
});

test("page.js passes the verdict as the last word before a broadcast, in time and late, and a withheld claim leaves the block on screen", () => {
  const text = page();
  assert.match(text, /\n {6}answerMs: WALLET_ANSWER_MS,\n {6}sleep: sleep,\n {6}mayBroadcast: function \(\) \{ return !K\.listMismatch\(contract\); \}\n {4}\}\);/);
  assert.match(text, /if \(contract\.claim !== silent\) return false;\n {8}if \(K\.listMismatch\(contract\)\) \{\n {10}contract\.claim = null;\n {10}render\(\);\n {10}return false;\n {8}\}/, "a late answer after a mismatch is dropped");
  assert.match(text, /if \(outcome\.phase === "withheld"\) \{\n {6}contract\.claim = null;\n {6}render\(\);\n {6}return;\n {4}\}/);
});
