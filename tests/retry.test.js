"use strict";
// A claim that did not go through gives the button back (N10): refused by the wallet or by the network, or a read that
// gave up before anything was sent, shows #error with Try again and the reason under the card. A claim that may be on its
// way never does: approving, waiting for the network, or sent and not confirmed within two minutes (timed out).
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
const sent = (calls) => calls.map((call) => call[0]).filter((kind) => kind === "build" || kind === "sign" || kind === "broadcast");
// A fake wait that still gives way, so a follow that never decides runs into the test's time limit instead of holding the process.
const giveWay = () => new Promise((resolve) => setImmediate(resolve));

// The page's view of one sealed contract with a balance and the claim the page holds for it.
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

// What the page does with runClaim's outcome when it is not "waiting" (page.js claim): the claim keeps its phase and reason.
const shown = (outcome) => view({ phase: outcome.phase, amount: 120000000n, reason: outcome.reason });

function tryAgain(vm, reason) {
  assert.equal(vm.card, "error", "the card with Try again");
  assert.equal(vm.claimDisabled, false, "Try again can be pressed");
  assert.equal(vm.note, reason, "the reason stands under the card");
  assert.equal(vm.untouched, "120.000000 TKUNAI");
}

function noSecondClaim(claim) {
  assert.equal(view(claim).card, "pending", "the pending card, which has no Withdraw or Try again button");
  assert.equal(core.onItsWay(claim), true, "page.js starts no second claim while one is on its way");
}

test("refused in the wallet: Try again, with the wallet's reason, and nothing was broadcast", async () => {
  const wallet = f.fakeHost({ klv: Number(needed()), address: player(), sign: "User rejected the transaction" });
  const outcome = await core.runClaim({ host: wallet.host, entry: entry(), foreign: false, confirmed: false, address: player(), fetchFn: f.fakeFetch({}).fetchFn });
  assert.deepEqual(outcome, { phase: "cancelled", reason: "User rejected the transaction" });
  assert.deepEqual(sent(wallet.calls), ["build", "sign"]);
  tryAgain(shown(outcome), "User rejected the transaction");
  assert.equal(shown(outcome).errTitle, "You did not approve it");
});

test("refused by the node at the broadcast: Try again, with the node's reason", async () => {
  const wallet = f.fakeHost({ klv: Number(needed()), address: player() });
  wallet.surface.broadcastTransactions = async () => ({ data: null, error: "validation error: invalid transaction 0: insufficient funds", code: "internal_issue" });
  const outcome = await core.runClaim({ host: wallet.host, entry: entry(), foreign: false, confirmed: false, address: player(), fetchFn: f.fakeFetch({}).fetchFn });
  assert.equal(outcome.phase, "failed");
  tryAgain(shown(outcome), "The network refused the transaction: validation error: invalid transaction 0: insufficient funds");
  assert.equal(shown(outcome).errTitle, "The network did not take it");
});

test("refused by the network after the broadcast: the followed claim fails, and Try again comes back with the reason", { timeout: 5000 }, async () => {
  let current = { phase: "waiting", amount: 120000000n, hash: f.TX_HASH };
  let t = 0;
  const net = f.fakeFetch({
    vm: { finalOf: () => f.vmOk([f.flag(true), f.u64(120000000), ""]) },
    get: { [f.API + "/v1.0/transaction/" + f.TX_HASH]: f.json(200, { data: { transaction: { hash: f.TX_HASH, status: "fail", resultCode: "ReturnCodeUserError" } } }) },
  });
  // A clock that moves with each wait, and a stop after five minutes, so a follow that missed the refusal ends too.
  await core.followClaim({
    fetchFn: net.fetchFn,
    entry: entry(),
    address: player(),
    claim: current,
    current: () => current,
    update: async (next) => { current = next; },
    sleep: async (ms) => {
      t += ms;
      if (t > 300000) current = { phase: "stopped by the test" };
      await giveWay();
    },
    now: () => t,
    waitMs: 120000,
    pollMs: 6000,
    recheckMs: 30000,
  });
  assert.equal(current.phase, "failed");
  assert.equal(t, 6000, "decided at the first look");
  tryAgain(view(current), "The network refused the transaction (ReturnCodeUserError).");
});

test("a read that gives up before anything was sent: Try again, with why, and nothing was built", async () => {
  const wallet = f.fakeHost({ klv: 0, play: 1000000, address: player() });
  const stalled = async () => {
    throw new Error("no answer within 15 seconds");
  };
  const outcome = await core.runClaim({ host: wallet.host, entry: entry(), foreign: false, confirmed: false, address: player(), fetchFn: stalled });
  assert.deepEqual(outcome, { phase: "failed", reason: "no answer within 15 seconds" });
  assert.deepEqual(sent(wallet.calls), []);
  tryAgain(shown(outcome), "no answer within 15 seconds");
});

test("timed out: sent but not confirmed within two minutes, the claim stays on its way and the button never comes back", { timeout: 5000 }, async () => {
  let current = { phase: "waiting", amount: 120000000n, hash: f.TX_HASH };
  let t = 0;
  const net = f.fakeFetch({
    vm: { finalOf: () => f.vmOk([f.flag(true), f.u64(120000000), ""]) },
    get: { [f.API + "/v1.0/transaction/" + f.TX_HASH]: () => f.json(404, { error: "transaction not found" }) },
  });
  const updates = [];
  // Stop following at the first wait after two minutes: the page would go on asking every thirty seconds.
  await core.followClaim({
    fetchFn: net.fetchFn,
    entry: entry(),
    address: player(),
    claim: current,
    current: () => current,
    update: async (next) => {
      updates.push(next.phase);
      current = next;
    },
    sleep: async (ms) => {
      t += ms;
      if (t > 120000) current = { phase: "replaced" };
      await giveWay();
    },
    now: () => t,
    waitMs: 120000,
    pollMs: 6000,
    recheckMs: 30000,
  });
  assert.deepEqual(updates, ["unconfirmed"]);
  assert.deepEqual(current, { phase: "replaced" }, "the follow ended at the test's stop, after the two minutes");
  const unconfirmed = { phase: "unconfirmed", amount: 120000000n, hash: f.TX_HASH };
  noSecondClaim(unconfirmed);
  const vm = view(unconfirmed);
  assert.equal(vm.pendingTitle, "Not confirmed yet");
  assert.equal(vm.pendingLink, true, "it links the transaction instead");
});

test("still pending: approving in the wallet or waiting for the network shows no button to claim again", () => {
  for (const claim of [{ phase: "approve", amount: 120000000n }, { phase: "waiting", amount: 120000000n, hash: f.TX_HASH }, { phase: "waiting", amount: 120000000n, hash: null }]) {
    noSecondClaim(claim);
  }
});

const html = () => fs.readFileSync(path.join(f.ROOT, "index.html"), "utf8");
const page = () => fs.readFileSync(path.join(f.ROOT, "page.js"), "utf8");

test("the page wires it: Try again on #error claims again, enabled unless the box of a foreign contract is not ticked", () => {
  const markup = html();
  const errorCard = markup.slice(markup.indexOf('data-card="error"'), markup.indexOf('<div class="dc" data-card="unreadable"'));
  assert.match(errorCard, /<button type="button" class="wd-main" id="retry-claim" data-claim style="[^"]*">Try again<\/button>/);
  assert.ok(!/id="retry-claim"[^>]*\sdisabled/.test(errorCard), "the markup does not disable it");
  const text = page();
  assert.match(text, /each\("\[data-claim\]", function \(el\) \{ el\.disabled = !!vm\.claimDisabled; \}\);/);
  assert.match(text, /on\("retry-claim", claim\);/);
  // A claim that did not go through keeps its phase and reason; one on its way blocks a second.
  assert.match(text, /if \(outcome\.phase !== "waiting"\) \{\n {6}contract\.claim = \{ phase: outcome\.phase, amount: amount, reason: outcome\.reason \};\n {6}render\(\);/);
  assert.match(text, /if \(claimOnItsWay\(\)\) return;/);
});
