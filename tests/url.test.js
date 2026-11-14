"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const f = require("./fakes.js");
const { core } = f;

const config = () => core.validateConfig(f.goodRaw());

test("without a contract in the link the default entry is used", () => {
  const chosen = core.selectEntry(config(), "");
  assert.equal(chosen.entry.contract, f.CONTRACT);
  assert.equal(chosen.foreign, false);
});

test("a contract from the list selects its entry, and token and network in the link change nothing", () => {
  const chosen = core.selectEntry(config(), "?contract=" + f.CONTRACT + "&token=OTHER-0000&network=mainnet");
  assert.equal(chosen.foreign, false);
  assert.equal(chosen.entry.token.id, f.TOKEN);
  assert.equal(chosen.entry.network, "testnet");
  assert.equal(chosen.entry.node, f.NODE);
});

test("a node or an api in the link is ignored", () => {
  const evil = "https://node.evil.invalid";
  const known = core.selectEntry(config(), "?node=" + evil + "&api=" + evil);
  assert.equal(known.entry.node, f.NODE);
  assert.equal(known.entry.api, f.API);
  assert.deepEqual(known.ignored, ["node", "api"]);
  const other = f.address(9);
  const foreign = core.selectEntry(config(), "?contract=" + other + "&token=" + f.TOKEN + "&network=testnet&node=" + evil + "&api=" + evil);
  assert.equal(foreign.entry.node, f.NODE);
  assert.equal(foreign.entry.api, f.API);
});

test("a contract outside the list needs token and network in the link", () => {
  const other = f.address(9);
  assert.throws(() => core.selectEntry(config(), "?contract=" + other), /token= and network=/);
  assert.throws(() => core.selectEntry(config(), "?contract=" + other + "&token=" + f.TOKEN), /token= and network=/);
  assert.throws(() => core.selectEntry(config(), "?contract=" + other + "&network=testnet"), /token= and network=/);
});

test("a contract outside the list with token and network is foreign, on the config's node and api", () => {
  const other = f.address(9);
  const testnet = core.selectEntry(config(), "?contract=" + other + "&token=" + f.TOKEN + "&network=testnet");
  assert.equal(testnet.foreign, true);
  assert.equal(testnet.entry.contract, other);
  assert.deepEqual(testnet.entry.token, { id: f.TOKEN, label: "TKUNAI" });
  assert.equal(testnet.entry.precision, null);
  assert.equal(testnet.entry.site, null);
  assert.equal(testnet.entry.node, f.NODE);
  assert.equal(testnet.entry.api, f.API);
});

test("a link can only name a network one of the listed contracts uses: mainnet is refused until a mainnet contract is listed", () => {
  const other = f.address(9);
  const link = "?contract=" + other + "&token=USDT-23V8&network=mainnet";
  assert.throws(() => core.selectEntry(config(), link), /network in the link is not one this page's contracts use \(testnet\)/);
  const raw = f.goodRaw();
  const listed = f.address(13);
  raw.contracts[listed] = Object.assign({}, raw.contracts[f.CONTRACT], {
    name: "Mainnet 1",
    network: "mainnet",
    contract: listed,
    token: { id: "USDT-23V8", label: "USDT" },
    node: f.MAINNET_NODE,
    api: f.MAINNET_API,
  });
  const mainnet = core.selectEntry(core.validateConfig(raw), link);
  assert.equal(mainnet.foreign, true);
  assert.equal(mainnet.entry.network, "mainnet");
  assert.equal(mainnet.entry.node, f.MAINNET_NODE);
  assert.equal(mainnet.entry.api, f.MAINNET_API);
});

test("an unknown network, a bad token or a bad address in the link is refused", () => {
  const other = f.address(9);
  assert.throws(() => core.selectEntry(config(), "?contract=" + other + "&token=" + f.TOKEN + "&network=devnet"), /network/);
  assert.throws(() => core.selectEntry(config(), "?contract=" + other + "&token=tkunai&network=testnet"), /token/);
  assert.throws(() => core.selectEntry(config(), "?contract=klv1notanaddress"), /not a Klever address/);
});
