"use strict";
// Following a sent claim until the network or the contract decides it (core.followClaim), on a fake clock.
const test = require("node:test");
const assert = require("node:assert/strict");
const f = require("./fakes.js");
const { core } = f;

const entry = () => core.validateConfig(f.goodRaw()).contracts[f.CONTRACT];
const TX_URL = f.API + "/v1.0/transaction/" + f.TX_HASH;
const AT = 1795770840;
const PENDING = () => f.json(404, { error: "transaction not found" });
const SUCCESS = () => f.json(200, { data: { transaction: { hash: f.TX_HASH, status: "success", timestamp: AT } } });
const REFUSED = () => f.json(200, { data: { transaction: { hash: f.TX_HASH, status: "fail", resultCode: "ReturnCodeUserError" } } });
// Twenty looks, six seconds apart, fill the two minutes.
const TWO_MINUTES_PENDING = Array(20).fill(PENDING);

// answers.tx: one answer per look at the transaction; answers.claimed: one finalOf answer per read, a flag or an
// answer of its own. The last of each repeats. onSleep(t, replace) runs after each wait and onFinal(n, replace) at the
// n-th finalOf read; replace() makes the page hold another claim.
function following(answers, options) {
  const o = Object.assign({ hash: f.TX_HASH, onSleep: null, onFinal: null, lookMs: 0 }, options);
  let t = 0;
  const looks = { tx: 0, final: 0 };
  const updates = [];
  const pick = (list, i) => list[Math.min(i, list.length - 1)];
  const replace = () => (current = { phase: "approve", amount: 1n });
  const net = f.fakeFetch({
    vm: {
      finalOf: () => {
        const answer = pick(answers.claimed || [false], looks.final++);
        if (o.onFinal) o.onFinal(looks.final, replace);
        return typeof answer === "function" ? answer() : f.vmOk([f.flag(true), f.u64(120000000), f.flag(answer)]);
      },
    },
    // lookMs: how long one look at the transaction takes on the fake clock.
    get: {
      [TX_URL]: () => {
        t += o.lookMs;
        return pick(answers.tx || [PENDING], looks.tx++)();
      },
    },
  });
  const claim = { phase: "waiting", amount: 120000000n, hash: o.hash };
  let current = claim;
  const run = () =>
    core.followClaim({
      fetchFn: net.fetchFn,
      entry: entry(),
      address: f.address(7),
      claim,
      current: () => current,
      update: async (next) => {
        updates.push(Object.assign({ t }, next));
        current = next;
      },
      // The fake clock moves at once, and each wait still gives way, so a loop that never decides runs into the
      // test's own time limit instead of holding the process.
      sleep: async (ms) => {
        t += ms;
        if (o.onSleep) o.onSleep(t, replace);
        await new Promise((resolve) => setImmediate(resolve));
      },
      now: () => t,
      waitMs: 120000,
      pollMs: 6000,
      recheckMs: 30000,
    });
  return { run, updates, looks };
}

test("a claim the network confirms is done, at the time the network gives", { timeout: 5000 }, async () => {
  const h = following({ tx: [PENDING, SUCCESS] });
  await h.run();
  assert.deepEqual(h.updates, [{ t: 12000, phase: "done", amount: 120000000n, hash: f.TX_HASH, at: AT * 1000 }]);
  assert.equal(h.looks.final, 0, "finalOf is not read while the network answers in time");
});

test("a claim the network refuses is failed, with the network's reason", { timeout: 5000 }, async () => {
  const h = following({ tx: [REFUSED] });
  await h.run();
  assert.deepEqual(h.updates, [
    { t: 6000, phase: "failed", amount: 120000000n, hash: f.TX_HASH, reason: "The network refused the transaction (ReturnCodeUserError)." },
  ]);
});

test("no verdict within two minutes and finalOf not claimed: not confirmed yet, until a later look decides", { timeout: 5000 }, async () => {
  const h = following({ tx: TWO_MINUTES_PENDING.concat([PENDING, SUCCESS]), claimed: [false] });
  await h.run();
  assert.deepEqual(
    h.updates.map((update) => [update.t, update.phase, update.hash]),
    [
      [120000, "unconfirmed", f.TX_HASH],
      [180000, "done", f.TX_HASH],
    ]
  );
  assert.equal(h.looks.tx, 22, "twenty looks in the two minutes, then one every thirty seconds");
});

test("the two minutes are measured by the clock: looks that take long make fewer of them", { timeout: 5000 }, async () => {
  const h = following({ tx: [PENDING], claimed: [false] }, { lookMs: 15000, onSleep: (t, replace) => t > 126000 && replace() });
  await h.run();
  assert.deepEqual(
    h.updates.map((update) => [update.t, update.phase]),
    [[126000, "unconfirmed"]],
    "six looks of six seconds' wait and fifteen seconds' answer each"
  );
});

test("no verdict within two minutes but finalOf reads claimed: done, at the time the page saw it", { timeout: 5000 }, async () => {
  const h = following({ tx: [PENDING], claimed: [true] });
  await h.run();
  assert.deepEqual(h.updates, [{ t: 120000, phase: "done", amount: 120000000n, hash: f.TX_HASH, at: 120000 }]);
});

test("a claim not confirmed yet that the network then refuses is failed", { timeout: 5000 }, async () => {
  const h = following({ tx: TWO_MINUTES_PENDING.concat([REFUSED]), claimed: [false] });
  await h.run();
  assert.deepEqual(
    h.updates.map((update) => update.phase),
    ["unconfirmed", "failed"]
  );
});

test("a claim the page replaced while it was followed gets no verdict, in the two minutes or after", { timeout: 5000 }, async () => {
  let h = following({ tx: [PENDING, SUCCESS] }, { onSleep: (t, replace) => t === 12000 && replace() });
  await h.run();
  assert.deepEqual(h.updates, [], "the success of the replaced claim is not shown");
  h = following({ tx: TWO_MINUTES_PENDING.concat([SUCCESS]), claimed: [false] }, { onSleep: (t, replace) => t === 150000 && replace() });
  await h.run();
  assert.deepEqual(
    h.updates.map((update) => update.phase),
    ["unconfirmed"]
  );
});

test("a look at the transaction that fails is no verdict yet, and a success without a time takes the page's", { timeout: 5000 }, async () => {
  const thrown = () => {
    throw new Error("no answer within 15 seconds");
  };
  const undated = () => f.json(200, { data: { transaction: { hash: f.TX_HASH, status: "success" } } });
  const h = following({ tx: [thrown, undated] });
  await h.run();
  assert.deepEqual(h.updates, [{ t: 12000, phase: "done", amount: 120000000n, hash: f.TX_HASH, at: 12000 }]);
});

test("a finalOf read that fails counts as not claimed: the claim is not confirmed yet until the network decides", { timeout: 5000 }, async () => {
  const broken = () => f.json(200, { data: { data: { returnCode: "UserError", returnMessage: "the node is busy" } } });
  const h = following({ tx: TWO_MINUTES_PENDING.concat([SUCCESS]), claimed: [broken] });
  await h.run();
  assert.deepEqual(
    h.updates.map((update) => [update.t, update.phase]),
    [
      [120000, "unconfirmed"],
      [150000, "done"],
    ]
  );
});

test("a claim replaced while the contract's record is read gets nothing more, at the two-minute mark or after", { timeout: 5000 }, async () => {
  let h = following({ tx: [PENDING], claimed: [true] }, { onFinal: (n, replace) => n === 1 && replace() });
  await h.run();
  assert.deepEqual(h.updates, [], "the replaced claim is not shown as done");
  h = following({ tx: TWO_MINUTES_PENDING.concat([PENDING]), claimed: [false, true] }, { onFinal: (n, replace) => n === 2 && replace() });
  await h.run();
  assert.deepEqual(
    h.updates.map((update) => update.phase),
    ["unconfirmed"]
  );
});

test("a claim without a hash is not confirmed yet at once, and finalOf alone decides it", { timeout: 5000 }, async () => {
  const h = following({ claimed: [false, true] }, { hash: null });
  await h.run();
  assert.deepEqual(
    h.updates.map((update) => [update.t, update.phase, update.hash]),
    [
      [0, "unconfirmed", null],
      [30000, "done", null],
    ]
  );
  assert.equal(h.looks.tx, 0, "the transaction is never looked up without a hash");
});
