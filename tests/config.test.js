"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const f = require("./fakes.js");
const { core } = f;

function refused(raw, pattern) {
  assert.throws(() => core.validateConfig(raw), (error) => {
    assert.match(error.message, pattern);
    return true;
  });
}

test("the real contracts.json is valid: its default names one of its entries, and its first entry is the testnet contract of the first close", () => {
  const config = core.validateConfig(f.realConfig());
  assert.ok(config.contracts[config.default], "the default names an entry");
  assert.equal(config.order[0], f.CONTRACT);
  const entry = config.contracts[f.CONTRACT];
  assert.deepEqual(
    { network: entry.network, contract: entry.contract, token: entry.token, precision: entry.precision, node: entry.node, api: entry.api, site: entry.site },
    { network: "testnet", contract: f.CONTRACT, token: { id: "TKUNAI-125X", label: "TKUNAI" }, precision: 6, node: f.NODE, api: f.API, site: f.SITE }
  );
  assert.equal(entry.explorer, "https://testnet.kleverscan.org");
});

test("a good config keeps its values", () => {
  const config = core.validateConfig(f.goodRaw());
  assert.equal(config.contracts[f.CONTRACT].finalBalances, null);
  assert.equal(config.networks.mainnet.node, f.MAINNET_NODE);
  assert.equal(config.networks.mainnet.api, f.MAINNET_API);
});

test("a config that is not an object is refused", () => {
  refused(null, /not an object/);
  refused([], /not an object/);
});

test("an entry whose key is not a Klever address is refused", () => {
  const raw = f.goodRaw();
  const broken = f.CONTRACT.slice(0, -1) + "8";
  raw.contracts[broken] = Object.assign({}, raw.contracts[f.CONTRACT], { contract: broken });
  refused(raw, /not a Klever address/);
});

test("an entry whose contract is not its key is refused", () => {
  const raw = f.goodRaw();
  raw.contracts[f.CONTRACT].contract = f.address(9);
  refused(raw, /not the same address as its key/);
});

test("a token id that is not a token id is refused", () => {
  for (const id of ["tkunai-125x", "TKUNAI_125X", "TKUNAI-12", "", 7]) {
    const raw = f.goodRaw();
    raw.contracts[f.CONTRACT].token.id = id;
    refused(raw, /token\.id/);
  }
});

test("a URL that is not https is refused", () => {
  for (const field of ["node", "api", "site"]) {
    const raw = f.goodRaw();
    raw.contracts[f.CONTRACT][field] = raw.contracts[f.CONTRACT][field].replace("https:", "http:");
    refused(raw, new RegExp(field + " is not an https URL"));
  }
  const raw = f.goodRaw();
  raw.networks.testnet.node = "http://node.testnet.klever.org";
  refused(raw, /networks\.testnet\.node is not an https URL/);
});

test("a URL with a user, a query or a fragment is refused", () => {
  const cases = {
    node: "https://user:pw@node.testnet.klever.org",
    api: "https://api.testnet.klever.org/?x=1",
    site: "https://play.test.kunaikash.com/#withdraw",
  };
  for (const [field, value] of Object.entries(cases)) {
    const raw = f.goodRaw();
    raw.contracts[f.CONTRACT][field] = value;
    refused(raw, new RegExp(field + " carries more than a host and a path"));
  }
});

test("an entry whose node or api is not its network's is refused", () => {
  let raw = f.goodRaw();
  raw.contracts[f.CONTRACT].node = f.MAINNET_NODE;
  refused(raw, /node is not the node of network testnet/);
  raw = f.goodRaw();
  raw.contracts[f.CONTRACT].api = f.MAINNET_API;
  refused(raw, /api is not the api of network testnet/);
});

test("a default that names no entry is refused", () => {
  let raw = f.goodRaw();
  raw.default = f.address(3);
  refused(raw, /default/);
  raw = f.goodRaw();
  delete raw.default;
  refused(raw, /default/);
});

test("a precision that is not a whole number from 0 to 18 is refused", () => {
  for (const precision of [6.5, -1, 19, "6", null]) {
    const raw = f.goodRaw();
    raw.contracts[f.CONTRACT].precision = precision;
    refused(raw, /precision/);
  }
});

test("a network other than testnet or mainnet is refused", () => {
  let raw = f.goodRaw();
  raw.networks.devnet = raw.networks.testnet;
  refused(raw, /devnet/);
  raw = f.goodRaw();
  raw.contracts[f.CONTRACT].network = "devnet";
  refused(raw, /network devnet/);
});

test("finalBalances is null or an https URL", () => {
  let raw = f.goodRaw();
  raw.contracts[f.CONTRACT].finalBalances = "http://kunaikash-dev.github.io/kk-withdraw/final-balances.json";
  refused(raw, /finalBalances is not an https URL/);
  raw = f.goodRaw();
  raw.contracts[f.CONTRACT].finalBalances = "https://kunaikash-dev.github.io/kk-withdraw/final-balances.json";
  assert.equal(core.validateConfig(raw).contracts[f.CONTRACT].finalBalances, "https://kunaikash-dev.github.io/kk-withdraw/final-balances.json");
});
