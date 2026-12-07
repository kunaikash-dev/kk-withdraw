"use strict";
// The done screen with two contracts in contracts.json (the plate of 7 Dec 2026): "Nothing more is held for this address"
// only when every other contract has a sealed list that was read and holds nothing; otherwise each contract says its own in
// the block of the other contracts, also on the done card. Nowhere a claim button without an amount, or with an amount of zero.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const f = require("./fakes.js");
const { core } = f;

const SECOND = f.address(11);
// Made-up dates: a freeze on 23 Nov 2030 and a seal the day after.
const FREEZE = Date.UTC(2030, 10, 23, 16, 0);
const VETO_END = Date.UTC(2030, 10, 25, 18, 30);
const seconds = (ms) => BigInt(ms / 1000);
const status = (state, vetoEnds, paused) => ({ state, freezeAt: seconds(FREEZE), vetoEnds, paused: !!paused, protocol: 6n });
const SEALED = status(4n, seconds(VETO_END));
const SEALED_PAUSED = status(4n, seconds(VETO_END), true);
const OPEN_PAUSED = { state: 1n, freezeAt: 0n, vetoEnds: 0n, paused: true, protocol: 6n };
const owed = (units) => ({ known: true, amount: BigInt(units), claimed: false });
const paid = (units) => ({ known: true, amount: BigInt(units), claimed: true });
const NOTHING = { known: false, amount: 0n, claimed: false };
const ZERO = { known: true, amount: 0n, claimed: false };
const done = (units) => ({ phase: "done", amount: BigInt(units), hash: f.TX_HASH, at: Date.UTC(2030, 10, 27, 9, 14) });
const LIST = { count: 2n, total: 155500000n, still: 155500000n, hash: f.SEAL_HASH };

// contracts.json with two contracts: Testnet 1 and Testnet 2.
function twoRaw() {
  const raw = f.goodRaw();
  const first = raw.contracts[f.CONTRACT];
  raw.contracts[SECOND] = Object.assign({}, first, { contract: SECOND, name: "Testnet 2", closed: null });
  return raw;
}

// The page's view of the two, connected: statuses, finals and claims per contract, and the selected one.
function view(o) {
  const list = core.selectContracts(core.validateConfig(twoRaw()), "").list;
  const statuses = o.statuses || [SEALED, SEALED];
  return core.viewModel({
    contracts: list.map((entry, i) => ({
      entry,
      status: statuses[i],
      sealed: core.phaseOf(statuses[i]) === "sealed" ? LIST : null,
      final: o.finals[i],
      claim: (o.claims || [])[i] || null,
    })),
    selected: o.selected || 0,
    foreign: false,
    confirmed: false,
    wallet: { present: true, asked: true, address: f.address(7) },
    note: "",
    copied: { contract: false, hash: false },
    now: Date.UTC(2030, 10, 27, 9, 20),
  });
}

// Every Withdraw button the player can see: the card's own on #balance, and those of the other contracts' block.
function withdrawButtons(vm) {
  const labels = vm.card === "balance" ? [vm.claimLabel] : [];
  if (vm.showOthers) for (const row of vm.others) if (row.can) labels.push(row.label);
  return labels;
}

function noEmptyOrZeroButton(vm) {
  for (const label of withdrawButtons(vm)) {
    assert.match(label, /^Withdraw \d[\d,]*\.\d{6} TKUNAI$/, "a Withdraw button carries an amount: " + label);
    assert.doesNotMatch(label, /^Withdraw 0\.0+ /, "a Withdraw button never carries zero: " + label);
  }
}

const rows = (vm) => vm.others.map((row) => [row.name, row.can, row.label]);

test("both empty: Nothing to claim, with no claim button and no amount anywhere", () => {
  for (const finals of [[NOTHING, NOTHING], [ZERO, NOTHING], [paid(120000000), ZERO]]) {
    const vm = view({ finals });
    assert.equal(vm.card, "none", JSON.stringify(finals, (k, v) => (typeof v === "bigint" ? String(v) : v)));
    assert.equal(vm.showOthers, false);
    assert.deepEqual(withdrawButtons(vm), []);
  }
});

test("one claimable: its card and button, the other says Nothing to claim; after the claim: Nothing more is held", () => {
  let vm = view({ finals: [owed(120000000), NOTHING] });
  assert.equal(vm.card, "balance");
  assert.equal(vm.cName, "Testnet 1");
  assert.deepEqual(withdrawButtons(vm), ["Withdraw 120.000000 TKUNAI"]);
  assert.deepEqual(rows(vm), [["Testnet 2", false, "Nothing to claim"]]);
  noEmptyOrZeroButton(vm);
  // The claim went through; the balance read before it still says owed until it is read again.
  for (const final of [owed(120000000), paid(120000000)]) {
    vm = view({ finals: [final, NOTHING], claims: [done(120000000)] });
    assert.equal(vm.card, "done");
    assert.equal(vm.doneTitle, "120.000000 TKUNAI is in your wallet");
    assert.equal(vm.nothingMore, true);
    assert.equal(vm.showOthers, true);
    assert.deepEqual(rows(vm), [["Testnet 2", false, "Nothing to claim"]]);
    assert.deepEqual(withdrawButtons(vm), []);
  }
  // The same with the balance in the second contract.
  vm = view({ finals: [ZERO, owed(35500000)] });
  assert.equal(vm.card, "balance");
  assert.equal(vm.cName, "Testnet 2");
  assert.deepEqual(rows(vm), [["Testnet 1", false, "Nothing to claim"]]);
  noEmptyOrZeroButton(vm);
});

test("both claimable: after the first claim the other still says its balance, and no Nothing more is held", () => {
  let vm = view({ finals: [owed(120000000), owed(35500000)] });
  assert.equal(vm.card, "balance");
  assert.deepEqual(rows(vm), [["Testnet 2", true, "Withdraw 35.500000 TKUNAI"]]);
  noEmptyOrZeroButton(vm);
  vm = view({ finals: [owed(120000000), owed(35500000)], claims: [done(120000000)] });
  assert.equal(vm.card, "done");
  assert.equal(vm.nothingMore, false, "the second contract still holds a balance");
  assert.equal(vm.showOthers, true);
  assert.deepEqual(rows(vm), [["Testnet 2", true, "Withdraw 35.500000 TKUNAI"]]);
  noEmptyOrZeroButton(vm);
  // Its button selects the second contract: its balance, and the first says Nothing to claim, also before its balance
  // is read again after the claim.
  for (const first of [owed(120000000), paid(120000000)]) {
    vm = view({ finals: [first, owed(35500000)], claims: [done(120000000)], selected: 1 });
    assert.equal(vm.card, "balance");
    assert.equal(vm.cName, "Testnet 2");
    assert.deepEqual(withdrawButtons(vm), ["Withdraw 35.500000 TKUNAI"]);
    assert.deepEqual(rows(vm), [["Testnet 1", false, "Nothing to claim"]]);
  }
  // Both claimed: Nothing more is held.
  vm = view({ finals: [paid(120000000), owed(35500000)], claims: [done(120000000), done(35500000)], selected: 1 });
  assert.equal(vm.card, "done");
  assert.equal(vm.doneTitle, "35.500000 TKUNAI is in your wallet");
  assert.equal(vm.nothingMore, true);
  assert.deepEqual(rows(vm), [["Testnet 1", false, "Nothing to claim"]]);
  assert.deepEqual(withdrawButtons(vm), []);
});

test("one paused: an open contract that is paused says Paused and leaves Nothing more is held unsaid", () => {
  let vm = view({ statuses: [SEALED, OPEN_PAUSED], finals: [owed(120000000), null] });
  assert.equal(vm.card, "balance");
  assert.deepEqual(vm.others.map((row) => [row.name, row.sub, row.can, row.label]), [["Testnet 2", "", false, "Paused"]]);
  vm = view({ statuses: [SEALED, OPEN_PAUSED], finals: [paid(120000000), null], claims: [done(120000000)] });
  assert.equal(vm.card, "done");
  assert.equal(vm.nothingMore, false, "a contract without a sealed list may still hold something");
  assert.deepEqual(rows(vm), [["Testnet 2", false, "Paused"]]);
  assert.deepEqual(withdrawButtons(vm), []);
});

test("one paused: a sealed contract that is paused still pays its balance, and says so after the other claim", () => {
  let vm = view({ statuses: [SEALED, SEALED_PAUSED], finals: [owed(120000000), owed(35500000)], claims: [done(120000000)] });
  assert.equal(vm.card, "done");
  assert.equal(vm.nothingMore, false);
  assert.deepEqual(rows(vm), [["Testnet 2", true, "Withdraw 35.500000 TKUNAI"]]);
  vm = view({ statuses: [SEALED, SEALED_PAUSED], finals: [paid(120000000), owed(35500000)], claims: [done(120000000)], selected: 1 });
  assert.equal(vm.card, "balance");
  assert.deepEqual(withdrawButtons(vm), ["Withdraw 35.500000 TKUNAI"]);
  vm = view({ statuses: [SEALED, SEALED_PAUSED], finals: [paid(120000000), ZERO], claims: [done(120000000)] });
  assert.equal(vm.nothingMore, true);
  assert.deepEqual(rows(vm), [["Testnet 2", false, "Nothing to claim"]]);
});

test("another contract still being read, or not readable, leaves Nothing more is held unsaid", () => {
  let vm = view({ finals: [paid(120000000), null], claims: [done(120000000)] });
  assert.equal(vm.card, "done");
  assert.equal(vm.nothingMore, false);
  assert.deepEqual(rows(vm), [["Testnet 2", false, "Reading"]]);
  vm = view({ finals: [paid(120000000), { error: "finalOf: the node answered 502" }], claims: [done(120000000)] });
  assert.equal(vm.nothingMore, false);
  assert.deepEqual(rows(vm), [["Testnet 2", false, "Not readable"]]);
  vm = view({ statuses: [SEALED, { error: "status: no answer within 15 seconds" }], finals: [paid(120000000), null], claims: [done(120000000)] });
  assert.equal(vm.nothingMore, false);
  assert.deepEqual(rows(vm), [["Testnet 2", false, "Not readable"]]);
  // A contract without a sealed list, whatever balance was read for it before (its seal cancelled, say).
  vm = view({ statuses: [SEALED, status(3n, 0n)], finals: [paid(120000000), NOTHING], claims: [done(120000000)] });
  assert.equal(vm.nothingMore, false);
  assert.deepEqual(rows(vm), [["Testnet 2", false, "Frozen"]]);
});

test("with one contract the done screen says Nothing more is held, and shows no block of other contracts", () => {
  const entry = core.validateConfig(f.goodRaw()).contracts[f.CONTRACT];
  const vm = core.viewModel({
    contracts: [{ entry, status: SEALED, sealed: LIST, final: paid(120000000), claim: done(120000000) }],
    selected: 0,
    wallet: { present: true, asked: true, address: f.address(7) },
    note: "",
    copied: {},
    now: Date.UTC(2030, 10, 27, 9, 20),
  });
  assert.equal(vm.card, "done");
  assert.equal(vm.nothingMore, true);
  assert.equal(vm.showOthers, false);
});

const html = () => fs.readFileSync(path.join(f.ROOT, "index.html"), "utf8");
const page = () => fs.readFileSync(path.join(f.ROOT, "page.js"), "utf8");

function card(name) {
  const text = html();
  const start = text.indexOf('data-card="' + name + '"');
  assert.ok(start >= 0, "the card " + name + " is on the page");
  const end = text.indexOf('<div class="dc" data-card="', start);
  return text.slice(start, end > start ? end : undefined);
}

test("the done card says Nothing more is held only on the view model's word, and holds the block of the other contracts", () => {
  const doneCard = card("done");
  assert.ok(doneCard.includes('Your final balance has been paid to <span class="num" data-text="addrShort" style="color: #fff;"></span>.<span data-show="nothingMore" hidden> Nothing more is held for this address.</span>'));
  const block = doneCard.slice(doneCard.indexOf('<div data-show="showOthers"'));
  assert.ok(block.startsWith('<div data-show="showOthers" hidden style="display: flex; flex-direction: column; gap: 8px; padding-top: 14px; border-top: 1px solid #2c3a7c;">'), "the block has the plate's look");
  assert.ok(block.includes('<span class="wd-cap">In the other contracts</span>'));
  assert.ok(block.includes('<div class="dc" id="others-done"></div>'));
  assert.ok(doneCard.indexOf('id="others-done"') > doneCard.indexOf("View on KleverScan"), "below the KleverScan link, as on the plate");
});

test("page.js draws the rows of the other contracts on the done card from the same rows and template as on #balance", () => {
  const text = page();
  assert.match(text, /drawList\("others", "other-row", vm\.others \|\| \[\], fillOther\);\n {4}drawList\("others-done", "other-row", vm\.others \|\| \[\], fillOther\);/);
});

// Found by the pre-push review of 7 Dec 2026: through a link to a contract outside contracts.json the page looks in that
// contract alone, so it cannot say that nothing more is held anywhere.
test("after a claim through a link to a contract outside the list, Nothing more is held is not said", () => {
  const other = f.address(9);
  const chosen = core.selectContracts(core.validateConfig(twoRaw()), "?contract=" + other + "&token=" + f.TOKEN + "&network=testnet");
  chosen.list[0].precision = 6;
  const vm = core.viewModel({
    contracts: [{ entry: chosen.list[0], status: SEALED, sealed: null, final: paid(120000000), claim: done(120000000) }],
    selected: 0,
    foreign: true,
    confirmed: true,
    wallet: { present: true, asked: true, address: f.address(7) },
    note: "",
    copied: {},
    now: Date.UTC(2030, 10, 27, 9, 20),
  });
  assert.equal(vm.card, "done");
  assert.equal(vm.nothingMore, false);
});
