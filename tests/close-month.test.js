"use strict";
// Found by the pre-push review of 7 Dec 2026: the UTC tests below only failed for local-time getters on a machine east of
// UTC. A zone fourteen hours ahead makes local and UTC differ on every date used here, on any machine (node --test runs
// each file in a process of its own).
process.env.TZ = "Pacific/Kiritimati";
// When a contract closes or closed, as the selector of contracts and the rows of the other contracts write it under
// its name: from the contract's own freeze time on chain, per phase. contracts.json's "closed" is optional and never
// shown; where it differs from the chain, the chain wins.
const test = require("node:test");
const assert = require("node:assert/strict");
const f = require("./fakes.js");
const { core } = f;

const SECOND = f.address(11);
// Made-up dates: a freeze on 23 Nov 2030, 16:00 UTC, and a seal the day after.
const FREEZE = Date.UTC(2030, 10, 23, 16, 0);
const VETO_END = Date.UTC(2030, 10, 25, 18, 30);
const seconds = (ms) => BigInt(ms / 1000);
const status = (state, freezeAt, vetoEnds, paused) => ({ state, freezeAt: seconds(freezeAt), vetoEnds: seconds(vetoEnds), paused: !!paused, protocol: 6n });
const OPEN = status(1n, 0, 0);
const CLOSING = status(2n, FREEZE, 0);
const FROZEN = status(3n, FREEZE, 0);
const VETO = status(3n, FREEZE, VETO_END);
const SEALED = status(4n, FREEZE, VETO_END);
const NOTHING = { known: false, amount: 0n, claimed: false };

function twoRaw(closed) {
  const raw = f.goodRaw();
  const first = raw.contracts[f.CONTRACT];
  raw.contracts[SECOND] = Object.assign({}, first, { contract: SECOND, name: "Testnet 2", closed });
  return raw;
}

// The page's model with two contracts, each with its status; connected and holding nothing unless finals say so.
function two(statuses, over) {
  const o = Object.assign({ raw: twoRaw("2031-03"), finals: [NOTHING, NOTHING], selected: 0 }, over);
  const list = core.selectContracts(core.validateConfig(o.raw), "").list;
  return {
    contracts: list.map((entry, i) => ({ entry, status: statuses[i], sealed: null, final: o.finals[i], claim: null })),
    selected: o.selected,
    foreign: false,
    confirmed: false,
    wallet: { present: true, asked: true, address: f.address(7) },
    note: "",
    copied: { contract: false, hash: false },
    now: Date.UTC(2030, 10, 21, 9, 0),
  };
}

test("the real contracts.json gives Testnet 1 the month it closes: December 2026", () => {
  const config = core.validateConfig(f.realConfig());
  assert.equal(config.contracts[f.CONTRACT].name, "Testnet 1");
  assert.equal(config.contracts[f.CONTRACT].closed, "2026-12");
});

test("the line under a contract's name follows its phase and its freeze time on chain", () => {
  const cases = [
    [OPEN, ""],
    [Object.assign({}, OPEN, { paused: true }), ""],
    [CLOSING, "closes 23 Nov 2030"],
    [Object.assign({}, CLOSING, { paused: true }), "closes 23 Nov 2030"],
    [FROZEN, "closed Nov 2030"],
    [VETO, "closed Nov 2030"],
    [SEALED, "closed Nov 2030"],
    [Object.assign({}, SEALED, { paused: true }), "closed Nov 2030"],
    [null, ""],
    [{ error: "status: the node answered 502" }, ""],
    [status(5n, FREEZE, 0), ""],
    [status(2n, 0, 0), ""],
  ];
  for (const [given, line] of cases) assert.equal(core.closeText(given), line, JSON.stringify(given, (k, v) => (typeof v === "bigint" ? String(v) : v)));
});

test("the day and the month are the freeze time's in UTC, also just before midnight at the end of a month", () => {
  const lastMinute = Date.UTC(2030, 10, 30, 23, 59);
  assert.equal(core.closeText(status(2n, lastMinute, 0)), "closes 30 Nov 2030");
  assert.equal(core.closeText(status(3n, lastMinute, 0)), "closed Nov 2030");
});

test("the selector and the rows of the other contracts carry that line, from each contract's own status", () => {
  let vm = core.viewModel(two([SEALED, OPEN], { finals: [{ known: true, amount: 5000000n, claimed: false }, null] }));
  assert.deepEqual(vm.tabs.map((tab) => [tab.name, tab.sub]), [["Testnet 1", "closed Nov 2030"], ["Testnet 2", ""]]);
  assert.deepEqual(vm.others.map((row) => [row.name, row.sub, row.label]), [["Testnet 2", "", "Open"]]);
  vm = core.viewModel(two([SEALED, CLOSING], { finals: [{ known: true, amount: 5000000n, claimed: false }, null] }));
  assert.deepEqual(vm.tabs.map((tab) => tab.sub), ["closed Nov 2030", "closes 23 Nov 2030"]);
  assert.deepEqual(vm.others.map((row) => [row.sub, row.label]), [["closes 23 Nov 2030", "Closing"]]);
  vm = core.viewModel(two([null, { error: "status: no answer within 15 seconds" }]));
  assert.deepEqual(vm.tabs.map((tab) => tab.sub), ["", ""], "a status not read yet, or not readable: no line");
});

test("where contracts.json names another month than the chain, the chain wins", () => {
  const raw = twoRaw("2030-10");
  raw.contracts[f.CONTRACT].closed = "2031-01";
  const vm = core.viewModel(two([SEALED, CLOSING], { raw, finals: [{ known: true, amount: 5000000n, claimed: false }, null] }));
  assert.deepEqual(vm.tabs.map((tab) => tab.sub), ["closed Nov 2030", "closes 23 Nov 2030"]);
  assert.ok(!JSON.stringify(vm.tabs).includes("Jan 2031") && !JSON.stringify(vm.tabs).includes("Oct 2030"), "the config's month is not shown");
});

test("closed is optional in contracts.json: null or left out is accepted, a value that is there must be YYYY-MM", () => {
  let raw = twoRaw(null);
  assert.equal(core.validateConfig(raw).contracts[SECOND].closed, null);
  raw = twoRaw("2031-03");
  delete raw.contracts[SECOND].closed;
  assert.equal(core.validateConfig(raw).contracts[SECOND].closed, null);
  for (const closed of ["2031-3", "2031-13", "Mar 2031", 2031, ""]) {
    raw = twoRaw(closed);
    assert.throws(() => core.validateConfig(raw), /closed is not a year and a month \(YYYY-MM\)/, String(closed));
  }
  const vm = core.viewModel(two([SEALED, CLOSING], { raw: twoRaw(null), finals: [{ known: true, amount: 5000000n, claimed: false }, null] }));
  assert.deepEqual(vm.tabs.map((tab) => tab.sub), ["closed Nov 2030", "closes 23 Nov 2030"], "a contract without closed still gets its line from the chain");
});
