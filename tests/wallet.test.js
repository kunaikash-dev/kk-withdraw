"use strict";
// Which wallet the page talks to (core.js walletKind): the Klever Extension in a desktop browser, and the browser inside the Klever Wallet
// app on a phone, and no other wallet that answers as a Klever wallet. It is the play site's rule (src/frontend/wallet.ts walletKind), written
// again in this page's plain JavaScript. It is NOT a security measure: a page cannot prove which software made these objects, so every case
// here is only the marks a wallet sets. What a refused wallet is spared is the point: it is asked to initialize, for its address, for a
// balance, to sign and to broadcast NONE of the time, and nothing is written on it (not even the provider).
const test = require("node:test");
const assert = require("node:assert/strict");
const f = require("./fakes.js");
const { core } = f;

const entry = () => core.validateConfig(f.goodRaw()).contracts[f.CONTRACT];
const needed = () => core.klvNeeded(core.CLAIM_FEE_KLV);
const player = f.address(7);

// The claim the page makes when the player presses Withdraw, on a wallet that holds enough KLV for the fee.
function claimOn(wallet) {
  return core.runClaim({ host: wallet.host, entry: entry(), foreign: false, confirmed: false, address: player, fetchFn: f.fakeFetch({}).fetchFn });
}

// A wallet that is refused: the claim says so, and nothing on the wallet was called or written. The claim is asked FIRST, so that a page that
// still uses the wallet is caught at what it did, before any question about what it is called.
async function assertRefused(wallet, what) {
  const outcome = await claimOn(wallet);
  assert.equal(outcome.phase, "unsupported", what + ": the claim is refused as unsupported");
  assert.deepEqual(wallet.touched, [], what + ": initialize, getWalletAddress, a balance, signing and a broadcast: none");
  assert.equal(wallet.surface.provider, null, what + ": no provider was set on it either");
  assert.equal(core.walletKind(wallet.host).kind, "unsupported", what);
}

test("the Klever Extension connects on isKlever and an EIP-6963 announcement alone, with no kleverHub and no buyProvider", async () => {
  const wallet = f.fakeHost({ klv: Number(needed()), address: player, marks: ["announce"] });
  assert.equal("kleverHub" in wallet.host, false);
  assert.equal("buyProvider" in wallet.host, false);
  assert.equal(await core.connectWallet(wallet.host, entry()), player);
  assert.ok(wallet.requests.length > 0, "the page asked the wallets to announce themselves");
  assert.equal(core.walletKind(wallet.host).kind, "extension");
  assert.deepEqual(await claimOn(wallet), { phase: "waiting", hash: f.TX_HASH });
  assert.equal(wallet.requests.length, 1, "a wallet that announced itself is not asked again at the next look");
});

test("an announcement counts by its name or by its rdns, and another wallet's announcement does not", () => {
  for (const announces of [{ name: "Klever Wallet", rdns: "com.example.placeholder" }, { name: "Klever", rdns: "io.klever" }]) {
    const wallet = f.fakeHost({ marks: ["announce"], announces });
    assert.equal(core.walletKind(wallet.host).kind, "extension", JSON.stringify(announces));
  }
  const other = f.fakeHost({ marks: ["announce"], announces: { name: "MetaMask", rdns: "io.metamask" } });
  assert.equal(core.walletKind(other.host).kind, "unsupported");
});

test("a kleverHub with initialize and onAccountChanged is a mark, and so is a buyProvider that says isKlever", async () => {
  for (const marks of [["hub"], ["buyProvider"]]) {
    const wallet = f.fakeHost({ klv: Number(needed()), address: player, marks });
    assert.equal(core.walletKind(wallet.host).kind, "extension", marks.join());
    assert.deepEqual(await claimOn(wallet), { phase: "waiting", hash: f.TX_HASH }, marks.join());
  }
});

test("the page listens from load: an announcement made once, before any look and never repeated, still counts", () => {
  const sent = f.announcingWindow({ kleverWeb: f.fakeHost({ marks: [] }).surface }, f.KLEVER_INFO, false);
  core.listenForWallets(sent.host);
  sent.announce();
  assert.equal(core.walletKind(sent.host).kind, "extension");
  // Without that ear the same single announcement is lost, and nothing else on the wallet says Klever.
  const lost = f.announcingWindow({ kleverWeb: f.fakeHost({ marks: [] }).surface }, f.KLEVER_INFO, false);
  lost.announce();
  assert.equal(core.walletKind(lost.host).kind, "unsupported");
});

test("kleverWeb alone, even with isKlever true, is refused: nothing on it is called or written", async () => {
  for (const isKlever of [true, undefined]) {
    await assertRefused(f.fakeHost({ klv: Number(needed()), address: player, marks: [], isKlever }), "kleverWeb alone, isKlever " + isKlever);
  }
});

test("a refused wallet is told apart from a missing one, in what the page asks the wallet and in the words of the refusal", async () => {
  const wallet = f.fakeHost({ klv: Number(needed()), address: player, marks: [] });
  assert.deepEqual(core.lookAtWallet(wallet.host), { present: true, unsupported: true });
  await assert.rejects(core.connectWallet(wallet.host, entry()), (error) => {
    assert.equal(error.unsupported, true);
    assert.match(error.message, /^This wallet is not supported: /);
    assert.match(error.message, /neither the Klever Extension nor the browser of the Klever Wallet app/);
    return true;
  });
  assert.deepEqual(wallet.touched, []);
});

test("marks that are not the extension's do not count: the wallet is refused and asked nothing", async () => {
  const cases = [
    ["isKlever as text, with a buyProvider", { isKlever: "true", marks: ["buyProvider"] }, {}],
    ["a hub without onAccountChanged", { marks: [] }, { kleverHub: { initialize: async () => {} } }],
    ["a hub without initialize", { marks: [] }, { kleverHub: { onAccountChanged: () => {} } }],
    ["a buyProvider without isKlever", { marks: [] }, { buyProvider: {} }],
    ["a buyProvider with isKlever as text", { marks: [] }, { buyProvider: { isKlever: "true" } }],
    ["a buyProvider that says isKlever, on a kleverWeb that does not", { isKlever: undefined, marks: ["buyProvider"] }, {}],
    ["another wallet's announcement", { marks: ["announce"], announces: { name: "MetaMask", rdns: "io.metamask" } }, {}],
    ["a Klever announcement, on a kleverWeb that does not say isKlever", { isKlever: undefined, marks: ["announce"] }, {}],
  ];
  for (const [what, options, beside] of cases) {
    const wallet = f.fakeHost(Object.assign({ klv: Number(needed()), address: player }, options));
    Object.assign(wallet.host, beside);
    await assertRefused(wallet, what);
  }
});

test("kleverWeb in an ordinary phone browser, without the extension's marks, is refused", async () => {
  for (const userAgent of [f.PHONE_UA, f.PHONE_IOS_UA]) {
    for (const isKlever of [undefined, true]) {
      await assertRefused(f.fakeHost({ klv: Number(needed()), address: player, marks: [], isKlever, userAgent }), userAgent.slice(0, 40) + " isKlever " + isKlever);
    }
  }
});

test("without kleverWeb there is no wallet, whatever else the window says, and that stays the no-wallet path", async () => {
  const host = { navigator: { userAgent: f.APP_UA }, buyProvider: { isKlever: true } };
  assert.equal(core.walletKind(host).kind, "none");
  assert.deepEqual(core.lookAtWallet(host), { present: false, unsupported: false });
  await assert.rejects(core.connectWallet(host, entry()), (error) => error.message === core.NO_WALLET && error.unsupported === undefined);
  const outcome = await core.runClaim({ host, entry: entry(), foreign: false, confirmed: false, address: player, fetchFn: f.fakeFetch({}).fetchFn });
  assert.deepEqual(outcome, { phase: "failed", reason: core.NO_WALLET });
});

test("the browser of the Klever Wallet app connects with no extension mark at all, and goes through to the claim", async () => {
  for (const userAgent of [f.APP_UA, f.APP_IOS_UA]) {
    const wallet = f.fakeHost({ klv: Number(needed()), address: player, marks: [], isKlever: undefined, userAgent });
    assert.equal(core.walletKind(wallet.host).kind, "app", userAgent);
    assert.equal(await core.connectWallet(wallet.host, entry()), player);
    assert.deepEqual(await claimOn(wallet), { phase: "waiting", hash: f.TX_HASH }, userAgent);
  }
});

test("the app's kleverWeb needs signMessage and initialize or getWalletAddress, and nothing more", () => {
  const app = (without) => {
    const wallet = f.fakeHost({ marks: [], isKlever: undefined, userAgent: f.APP_UA });
    for (const member of without) delete wallet.surface[member];
    return core.walletKind(wallet.host).kind;
  };
  assert.equal(app([]), "app");
  assert.equal(app(["initialize"]), "app", "getWalletAddress is enough");
  assert.equal(app(["getWalletAddress"]), "app", "initialize is enough");
  assert.equal(app(["signMessage"]), "unsupported", "no signMessage");
  assert.equal(app(["initialize", "getWalletAddress"]), "unsupported", "neither initialize nor getWalletAddress");
});

test("a host that cannot listen hears no announcement: the marks beside kleverWeb decide alone, and nothing throws", () => {
  const surface = f.fakeHost({ marks: [] }).surface;
  assert.equal(core.walletKind({ kleverWeb: surface }).kind, "unsupported");
  assert.equal(core.walletKind({ kleverWeb: surface, buyProvider: { isKlever: true } }).kind, "extension");
});

test("the page's model says whether a wallet answers and whether it is one the page does not support", () => {
  assert.deepEqual(core.lookAtWallet(f.fakeHost({}).host), { present: true, unsupported: false });
  assert.deepEqual(core.lookAtWallet(f.fakeHost({ marks: [], isKlever: undefined, userAgent: f.APP_UA }).host), { present: true, unsupported: false });
  assert.deepEqual(core.lookAtWallet(f.fakeHost({ marks: [] }).host), { present: true, unsupported: true });
  assert.deepEqual(core.lookAtWallet({}), { present: false, unsupported: false });
});

test("a window under 900 px is a phone, the play site's own rule, and nothing else is", () => {
  assert.equal(core.PHONE_BELOW_PX, 900);
  assert.equal(core.isPhoneWidth(320), true);
  assert.equal(core.isPhoneWidth(899), true);
  assert.equal(core.isPhoneWidth(900), false);
  assert.equal(core.isPhoneWidth(1280), false);
  assert.equal(core.isPhoneWidth(undefined), false);
});

test("an announcement with no detail, or a detail with no info, counts for nothing and throws nothing", () => {
  const wallet = f.fakeHost({ marks: [] });
  core.listenForWallets(wallet.host);
  wallet.host.dispatchEvent(new Event("eip6963:announceProvider"));
  wallet.host.dispatchEvent(Object.assign(new Event("eip6963:announceProvider"), { detail: {} }));
  assert.equal(core.walletKind(wallet.host).kind, "unsupported");
});

test("a wallet that rejects with nothing at all is a failed connect with that reason, and not a crash", async () => {
  const wallet = f.fakeHost({ klv: Number(needed()), address: player });
  wallet.surface.initialize = async () => {
    throw undefined;
  };
  assert.deepEqual(await claimOn(wallet), { phase: "failed", reason: "undefined" });
});

// Found by the pre-push review of 7 Dec 2026: the claim read window.kleverWeb again after the check, so another wallet
// that replaced it while the page connected was asked to build, sign and broadcast without ever being checked.
test("a wallet that replaces kleverWeb while the page connects is asked nothing: the claim stops, as not supported", async () => {
  const player = f.address(7);
  const wallet = f.fakeHost({ klv: Number(core.klvNeeded(core.CLAIM_FEE_KLV)), address: player });
  const intruder = [];
  const record = (name) => async () => {
    intruder.push(name);
    return name === "getWalletAddress" ? player : { data: { txsHashes: [f.TX_HASH] } };
  };
  const other = { provider: null, isKlever: false };
  for (const name of ["initialize", "getWalletAddress", "getBalance", "getAssetBalance", "buildTransaction", "signTransaction", "broadcastTransactions"]) other[name] = record(name);
  wallet.surface.initialize = async () => {
    wallet.host.kleverWeb = other;
  };
  assert.equal(core.walletKind(wallet.host).kind, "extension", "the Klever Extension at the start");
  const outcome = await core.runClaim({ host: wallet.host, entry: core.validateConfig(f.goodRaw()).contracts[f.CONTRACT], foreign: false, confirmed: false, address: player, fetchFn: f.fakeFetch({}).fetchFn });
  assert.equal(outcome.phase, "unsupported");
  assert.match(outcome.reason, /^This wallet is not supported: the wallet changed while the page connected/);
  assert.deepEqual(intruder, [], "nothing asked of the wallet that came in");
  assert.equal(other.provider, null, "nothing written on it");
  assert.ok(!wallet.calls.some((call) => call[0] === "build" || call[0] === "sign" || call[0] === "broadcast"), "and nothing built on the first");
});

test("a wallet that takes kleverWeb's place after the connect is asked nothing: the claim goes on with the wallet that was checked", async () => {
  const player = f.address(7);
  const wallet = f.fakeHost({ klv: Number(core.klvNeeded(core.CLAIM_FEE_KLV)), address: player });
  const intruder = [];
  const other = { provider: null, isKlever: false };
  for (const name of ["initialize", "getWalletAddress", "getBalance", "getAssetBalance", "buildTransaction", "signTransaction", "broadcastTransactions"]) {
    other[name] = async () => {
      intruder.push(name);
      return null;
    };
  }
  const getBalance = wallet.surface.getBalance;
  wallet.surface.getBalance = async () => {
    wallet.host.kleverWeb = other;
    return getBalance();
  };
  const outcome = await core.runClaim({ host: wallet.host, entry: core.validateConfig(f.goodRaw()).contracts[f.CONTRACT], foreign: false, confirmed: false, address: player, fetchFn: f.fakeFetch({}).fetchFn });
  assert.deepEqual(outcome, { phase: "waiting", hash: f.TX_HASH });
  assert.deepEqual(intruder, [], "nothing asked of the wallet that came in");
  assert.deepEqual(wallet.calls.filter((call) => ["build", "sign", "broadcast"].includes(call[0])).map((call) => call[0]), ["build", "sign", "broadcast"], "all on the wallet that was checked");
});
