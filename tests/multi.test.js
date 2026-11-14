"use strict";
// Every closed contract: the config lists them all, and after connecting the page reads the
// connected address's final balance in each of them and shows the first one with a balance to claim.
const test = require("node:test");
const assert = require("node:assert/strict");
const f = require("./fakes.js");
const { core } = f;

const SECOND = f.address(11);
const THIRD = f.address(12);
const FREEZE = Date.UTC(2030, 10, 23, 16, 0);
const SEAL = Date.UTC(2030, 10, 24, 18, 30);
const VETO_END = SEAL + 86400000;
const seconds = (ms) => BigInt(ms / 1000);
const status = (state, vetoEnds) => ({ state, freezeAt: seconds(FREEZE), vetoEnds, paused: false, protocol: 6n });
const SEALED = status(4n, seconds(VETO_END));
const CLOSING = status(2n, 0n);
const FROZEN = status(3n, 0n);
const VETO = status(3n, seconds(VETO_END));
const owed = (units) => ({ known: true, amount: BigInt(units), claimed: false });
const NOTHING = { known: false, amount: 0n, claimed: false };
const CLAIMED = { known: true, amount: 120000000n, claimed: true };
const hash = (head, tail) => head + "1".repeat(52) + tail;
const LISTS = [
  { count: 214n, total: 18402551200n, still: 10002551200n, hash: f.SEAL_HASH },
  { count: 96n, total: 7310250000n, still: 2114000000n, hash: hash("51b0aa", "0c9e17") },
  { count: 41n, total: 1905000000n, still: 640750000n, hash: hash("e2f47d", "88a1b6") },
];
const player = () => f.address(7);

// The plate's demo: three testnet contracts, closed in Nov 2030, Mar 2031 and Aug 2031.
function threeRaw() {
  const raw = f.goodRaw();
  const first = raw.contracts[f.CONTRACT];
  raw.contracts[SECOND] = Object.assign({}, first, { contract: SECOND, name: "Testnet 2", closed: "2031-03" });
  raw.contracts[THIRD] = Object.assign({}, first, { contract: THIRD, name: "Testnet 3", closed: "2031-08" });
  return raw;
}

function refused(raw, pattern) {
  assert.throws(() => core.validateConfig(raw), (error) => {
    assert.match(error.message, pattern);
    return true;
  });
}

// The page's model with the three contracts: finals and statuses per contract, the selected index.
function three(over) {
  const o = Object.assign({ finals: [null, null, null], statuses: [SEALED, SEALED, SEALED], selected: 0, connected: true, raw: threeRaw() }, over);
  const chosen = core.selectContracts(core.validateConfig(o.raw), "");
  const contracts = chosen.list.map((entry, i) => ({
    entry,
    status: o.statuses[i],
    sealed: core.phaseOf(o.statuses[i]) === "sealed" || core.phaseOf(o.statuses[i]) === "veto" ? LISTS[i] : null,
    final: o.finals[i],
    claim: (o.claims || [])[i] || null,
  }));
  return {
    contracts,
    selected: o.selected,
    foreign: false,
    confirmed: false,
    wallet: { present: true, asked: o.connected, address: o.connected ? player() : null },
    note: "",
    copied: { contract: false, hash: false },
    now: Date.UTC(2030, 10, 27, 9, 0),
  };
}

test("the config lists every closed contract in its file order, each with its name and the month it closed", () => {
  const config = core.validateConfig(threeRaw());
  assert.deepEqual(config.order, [f.CONTRACT, SECOND, THIRD]);
  assert.deepEqual(config.order.map((key) => [config.contracts[key].name, config.contracts[key].closed]), [
    ["Testnet 1", "2030-11"],
    ["Testnet 2", "2031-03"],
    ["Testnet 3", "2031-08"],
  ]);
  assert.equal(core.closedText("2030-11"), "closed Nov 2030");
  assert.equal(core.closedText("2031-08"), "closed Aug 2031");
});

test("the row of a contract with a balance whose precision is still being read says Reading, never Nothing to claim", () => {
  const model = three({ finals: [owed(120000000), owed(35500000), NOTHING] });
  model.contracts[1].entry.precision = null;
  const row = core.viewModel(model).others.find((other) => other.index === 1);
  assert.deepEqual({ can: row.can, label: row.label }, { can: false, label: "Reading" });
});

test("a contract without a name, with a name another contract has, or without a close month is refused", () => {
  for (const name of [undefined, "", "   ", 7, "a".repeat(41), "Testnet\n1"]) {
    const raw = threeRaw();
    raw.contracts[SECOND].name = name;
    refused(raw, /name/);
  }
  let raw = threeRaw();
  raw.contracts[THIRD].name = "Testnet 1";
  refused(raw, /name Testnet 1 is used twice/);
  for (const closed of [undefined, null, "2031-3", "2031-13", "2031-00", "Mar 2031", "2031-03-01"]) {
    raw = threeRaw();
    raw.contracts[SECOND].closed = closed;
    refused(raw, /closed/);
  }
});

test("without a contract in the link every contract of the config is listed, the default one selected", () => {
  let chosen = core.selectContracts(core.validateConfig(threeRaw()), "");
  assert.deepEqual(chosen.list.map((entry) => entry.contract), [f.CONTRACT, SECOND, THIRD]);
  assert.equal(chosen.selected, 0);
  assert.equal(chosen.foreign, false);
  const raw = threeRaw();
  raw.default = THIRD;
  chosen = core.selectContracts(core.validateConfig(raw), "");
  assert.equal(chosen.selected, 2);
});

test("a link that names a contract of the config selects it, and the list stays every contract of the config", () => {
  const chosen = core.selectContracts(core.validateConfig(threeRaw()), "?contract=" + SECOND + "&token=OTHER-0000&network=mainnet");
  assert.equal(chosen.selected, 1);
  assert.equal(chosen.foreign, false);
  assert.deepEqual(chosen.list.map((entry) => entry.contract), [f.CONTRACT, SECOND, THIRD]);
  assert.equal(chosen.list[1].token.id, f.TOKEN);
  assert.equal(chosen.list[1].node, f.NODE);
});

test("a link that names a contract outside the config keeps the old rule: that contract alone, with token, network and the box", () => {
  const other = f.address(9);
  const chosen = core.selectContracts(core.validateConfig(threeRaw()), "?contract=" + other + "&token=" + f.TOKEN + "&network=testnet&node=https://node.evil.invalid");
  assert.equal(chosen.foreign, true);
  assert.equal(chosen.selected, 0);
  assert.deepEqual(chosen.list.map((entry) => entry.contract), [other]);
  assert.equal(chosen.list[0].node, f.NODE);
  assert.equal(chosen.list[0].name, core.shortContract(other));
  assert.deepEqual(chosen.ignored, ["node"]);
  assert.throws(() => core.selectContracts(core.validateConfig(threeRaw()), "?contract=" + other), /token= and network=/);
});

test("after connecting, the final balance is read in every contract with a sealed list, each at its own node", async () => {
  const raw = threeRaw();
  Object.assign(raw.contracts[SECOND], { network: "mainnet", node: f.MAINNET_NODE, api: f.MAINNET_API });
  const states = { [f.CONTRACT]: [4, VETO_END], [SECOND]: [3, VETO_END], [THIRD]: [2, 0] };
  const amounts = { [f.CONTRACT]: 120000000, [SECOND]: 35500000 };
  const net = f.fakeFetch({
    vm: {
      status: (body) => f.vmOk([f.u64(states[body.ScAddress][0]), f.u64(FREEZE / 1000), f.u64(states[body.ScAddress][1] / 1000), "", f.u64(6)]),
      finalOf: (body) => f.vmOk([f.flag(true), f.u64(amounts[body.ScAddress]), ""]),
    },
  });
  const contracts = core.selectContracts(core.validateConfig(raw), "").list.map((entry) => ({ entry, status: null }));
  const statuses = await core.readStatuses(net.fetchFn, contracts);
  assert.deepEqual(statuses.map(core.phaseOf), ["sealed", "veto", "closing"]);
  contracts.forEach((c, i) => { c.status = statuses[i]; });
  const finals = await core.readFinals(net.fetchFn, contracts, player());
  assert.deepEqual(finals, [owed(120000000), owed(35500000), null]);
  const asked = net.calls.map((call) => [call.url, call.body.FuncName, call.body.ScAddress, call.body.Args]);
  assert.deepEqual(asked.filter((a) => a[1] === "status").map((a) => [a[0], a[2]]), [
    [f.NODE + "/vm/query", f.CONTRACT],
    [f.MAINNET_NODE + "/vm/query", SECOND],
    [f.NODE + "/vm/query", THIRD],
  ]);
  assert.deepEqual(asked.filter((a) => a[1] === "finalOf"), [
    [f.NODE + "/vm/query", "finalOf", f.CONTRACT, ["07".repeat(32)]],
    [f.MAINNET_NODE + "/vm/query", "finalOf", SECOND, ["07".repeat(32)]],
  ]);
});

test("a contract the node cannot read gives its own error, and the others are still read", async () => {
  const net = f.fakeFetch({
    vm: {
      status: (body) => (body.ScAddress === SECOND ? f.json(502, null) : f.vmOk([f.u64(4), f.u64(FREEZE / 1000), f.u64(VETO_END / 1000), "", f.u64(6)])),
      finalOf: (body) => (body.ScAddress === THIRD ? f.json(500, null) : f.vmOk([f.flag(true), f.u64(5), ""])),
    },
  });
  const contracts = core.selectContracts(core.validateConfig(threeRaw()), "").list.map((entry) => ({ entry, status: null }));
  const statuses = await core.readStatuses(net.fetchFn, contracts);
  assert.equal(core.phaseOf(statuses[0]), "sealed");
  assert.match(statuses[1].error, /^status: /);
  contracts.forEach((c, i) => { c.status = statuses[i]; });
  const finals = await core.readFinals(net.fetchFn, contracts, player());
  assert.deepEqual(finals[0], owed(5));
  assert.equal(finals[1], null);
  assert.match(finals[2].error, /^finalOf: /);
});

test("the first contract with a balance to claim is selected; a selected one with a balance stays selected", () => {
  const list = (finals, statuses) => finals.map((final, i) => ({ status: (statuses || [])[i] || SEALED, final }));
  assert.equal(core.pickContract(list([NOTHING, owed(1), owed(2)]), 0), 1);
  assert.equal(core.pickContract(list([CLAIMED, NOTHING, owed(2)]), 0), 2);
  assert.equal(core.pickContract(list([owed(1), owed(2), NOTHING]), 1), 1, "a link's contract with a balance stays selected");
  assert.equal(core.pickContract(list([owed(1), NOTHING, NOTHING]), 2), 0);
  assert.equal(core.pickContract(list([owed(1), owed(2)], [VETO, SEALED]), 0), 1, "a balance to claim comes before one in its 24-hour check");
  assert.equal(core.pickContract(list([NOTHING, owed(2)], [SEALED, VETO]), 0), 1, "with nothing to claim anywhere, a balance in its 24-hour check");
  assert.equal(core.pickContract(list([NOTHING, NOTHING, CLAIMED]), 2), 2, "no balance anywhere: the selection stays");
});

test("#balance shows the selected contract, and under it the other closed contracts: a Withdraw button with the amount, or Nothing to claim", () => {
  const vm = core.viewModel(three({ finals: [owed(120000000), owed(35500000), NOTHING] }));
  assert.equal(vm.card, "balance");
  assert.equal(vm.cardIndex, 0);
  assert.equal(vm.cName, "Testnet 1");
  assert.equal(vm.amount, "120.000000");
  assert.equal(vm.claimLabel, "Withdraw 120.000000 TKUNAI");
  assert.equal(vm.showOthers, true);
  assert.deepEqual(vm.others, [
    { index: 1, name: "Testnet 2", sub: "closed Mar 2031", can: true, label: "Withdraw 35.500000 TKUNAI" },
    { index: 2, name: "Testnet 3", sub: "closed Aug 2031", can: false, label: "Nothing to claim" },
  ]);
});

test("a Withdraw button selects its contract: the card and both panels then describe that contract", () => {
  const before = core.viewModel(three({ finals: [owed(120000000), owed(35500000), NOTHING] }));
  const vm = core.viewModel(three({ finals: [owed(120000000), owed(35500000), NOTHING], selected: before.others[0].index }));
  assert.equal(vm.cardIndex, 1);
  assert.equal(vm.card, "balance");
  assert.equal(vm.cName, "Testnet 2");
  assert.equal(vm.amount, "35.500000");
  assert.equal(vm.claimLabel, "Withdraw 35.500000 TKUNAI");
  assert.equal(vm.pName, "Testnet 2");
  assert.equal(vm.contract, SECOND);
  assert.equal(vm.hashShort, "51b0aa…0c9e17");
  assert.equal(vm.sealCount, "96");
  assert.deepEqual(vm.tabs.map((tab) => tab.on), [false, true, false]);
  assert.deepEqual(vm.others.map((row) => [row.index, row.can, row.label]), [
    [0, true, "Withdraw 120.000000 TKUNAI"],
    [2, false, "Nothing to claim"],
  ]);
});

test("the selector lists every closed contract and selects what the two panels describe", () => {
  let vm = core.viewModel(three({ finals: [owed(120000000), owed(35500000), NOTHING] }));
  assert.equal(vm.showTabs, true);
  assert.deepEqual(vm.tabs, [
    { index: 0, name: "Testnet 1", sub: "closed Nov 2030", on: true },
    { index: 1, name: "Testnet 2", sub: "closed Mar 2031", on: false },
    { index: 2, name: "Testnet 3", sub: "closed Aug 2031", on: false },
  ]);
  assert.equal(vm.pName, "Testnet 1");
  // The third holds nothing for this address: the panels describe it, the card stays on a balance.
  vm = core.viewModel(three({ finals: [owed(120000000), owed(35500000), NOTHING], selected: 2 }));
  assert.equal(vm.pName, "Testnet 3");
  assert.equal(vm.contract, THIRD);
  assert.equal(vm.contractShort, core.shortContract(THIRD));
  assert.equal(vm.hashShort, "e2f47d…88a1b6");
  assert.equal(vm.sealOpenText, "640.750000 TKUNAI");
  assert.deepEqual(vm.tabs.map((tab) => tab.on), [false, false, true]);
  assert.equal(vm.card, "balance");
  assert.equal(vm.cName, "Testnet 1");
  // Before connecting, the selector moves the card too.
  vm = core.viewModel(three({ connected: false, selected: 1 }));
  assert.equal(vm.card, "connect");
  assert.equal(vm.cardIndex, 1);
  assert.equal(vm.pName, "Testnet 2");
});

test("#none only when no contract holds a balance for the address", () => {
  let vm = core.viewModel(three({ finals: [NOTHING, CLAIMED, NOTHING] }));
  assert.equal(vm.card, "none");
  vm = core.viewModel(three({ finals: [NOTHING, NOTHING, owed(640000)] }));
  assert.notEqual(vm.card, "none");
  assert.equal(vm.card, "balance");
  assert.equal(vm.cName, "Testnet 3");
  vm = core.viewModel(three({ finals: [NOTHING, owed(35500000), NOTHING], statuses: [SEALED, VETO, SEALED] }));
  assert.equal(vm.card, "notyet");
  assert.equal(vm.state, "veto");
  assert.equal(vm.cName, "Testnet 2");
  vm = core.viewModel(three({ finals: [NOTHING, { error: "finalOf: the node answered 500" }, NOTHING] }));
  assert.equal(vm.card, "unreadable", "a contract that could not be read is not reported as empty");
  vm = core.viewModel(three({ finals: [NOTHING, null, NOTHING] }));
  assert.equal(vm.card, "loading", "a contract still being read is not reported as empty");
});

test("with one contract in the config the other-contracts block and the selector are not shown", () => {
  const raw = f.goodRaw();
  const vm = core.viewModel(three({ raw, finals: [owed(120000000)] }));
  assert.equal(vm.card, "balance");
  assert.equal(vm.cName, "Testnet 1");
  assert.equal(vm.showOthers, false);
  assert.deepEqual(vm.others, []);
  assert.equal(vm.showTabs, false);
});

test("a contract that is not sealed yet shows its closing, frozen or 24-hour state when selected", () => {
  const statuses = [SEALED, CLOSING, FROZEN];
  let vm = core.viewModel(three({ finals: [owed(120000000), null, null], statuses }));
  assert.equal(vm.card, "balance");
  assert.deepEqual(vm.others.map((row) => [row.can, row.label]), [[false, "Closing"], [false, "Frozen"]]);
  vm = core.viewModel(three({ finals: [owed(120000000), null, null], statuses, selected: 1 }));
  assert.equal(vm.card, "notyet");
  assert.equal(vm.state, "closing");
  assert.equal(vm.nyCap, "KunaiKash is closing");
  assert.equal(vm.siteHref, f.SITE + "/withdraw");
  assert.equal(vm.stateText, "Closing");
  assert.equal(vm.listNotYet, true);
  vm = core.viewModel(three({ finals: [owed(120000000), null, null], statuses, selected: 2 }));
  assert.equal(vm.state, "frozen");
  assert.equal(vm.stateText, "Frozen");
  vm = core.viewModel(three({ finals: [owed(120000000), NOTHING, null], statuses: [SEALED, VETO, FROZEN], selected: 1 }));
  assert.equal(vm.state, "veto");
  assert.equal(vm.nyTitle, "Claims open on 25 Nov 2030, 18:30 UTC");
  assert.equal(vm.stateText, "Sealed, 24-hour check");
  assert.equal(vm.listShown, true);
});

test("a claim on its way keeps the card on its contract, whatever is selected", () => {
  const vm = core.viewModel(three({ finals: [owed(120000000), owed(35500000), NOTHING], claims: [{ phase: "waiting", amount: 120000000n, hash: f.TX_HASH }], selected: 1 }));
  assert.equal(vm.cardIndex, 0);
  assert.equal(vm.card, "pending");
  assert.equal(vm.pendingAmount, "120.000000 TKUNAI → " + vm.addrShort);
  assert.equal(vm.pName, "Testnet 2");
  const later = core.viewModel(three({ finals: [owed(120000000), owed(35500000), NOTHING], claims: [{ phase: "unconfirmed", amount: 120000000n, hash: f.TX_HASH }], selected: 1 }));
  assert.equal(later.cardIndex, 0, "a claim not confirmed yet keeps the card on its contract");
  assert.equal(later.pendingTitle, "Not confirmed yet");
});
