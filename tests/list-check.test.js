"use strict";
// Item 6: the page checks the published list of final balances itself, from the seal on. It fetches the entry's
// finalBalances, hashes it as the contract does, and compares it with the hash sealed on chain. Verified: one quiet line
// with the hash. Mismatch (another hash, or no list of final balances): a clear warning with the reason, and no claim
// button for that contract. Missing or not fetched: "Not checked yet" with Check again, never verified.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const f = require("./fakes.js");
const { core } = f;

const LIST_URL = "https://kunaikash-dev.github.io/kk-withdraw/final-balances/" + f.CONTRACT + ".json";
// The seventeen-row vector of the play site's repository (see final-balances.test.js) and its hash.
const VECTOR = Array.from({ length: 17 }, (_, index) => {
  const n = index + 1;
  const bytes = Array.from(Buffer.from(n.toString(16).padStart(64, "0"), "hex"));
  return { address: core.encodeAddress(bytes), amount: String(n === 17 ? (1n << 53n) + 3n : BigInt(n) * 1000n) };
});
const VECTOR_HASH = "ffc9e09c8ad5e0783730d58126103e447e2576998da68fbd58739ba99e10aafa";
const OTHER_HASH = "3cdb743b3712218a519d29da4eaa0822208dbb57b222f79525c1972098e72e6c";
const FREEZE = Date.UTC(2030, 10, 23, 16, 0);
const VETO_END = Date.UTC(2030, 10, 25, 18, 30);
const seconds = (ms) => BigInt(ms / 1000);
const SEALED = { state: 4n, freezeAt: seconds(FREEZE), vetoEnds: seconds(VETO_END), paused: false, protocol: 6n };
const VETO = { state: 3n, freezeAt: seconds(FREEZE), vetoEnds: seconds(VETO_END), paused: false, protocol: 6n };
const OWED = { known: true, amount: 120000000n, claimed: false };
const LIST = { count: 17n, total: 9007199254876995n, still: 9007199254876995n, hash: VECTOR_HASH };

const entry = (url) => Object.assign({}, core.validateConfig(f.goodRaw()).contracts[f.CONTRACT], { finalBalances: url === undefined ? LIST_URL : url });

async function checked(answer, url, sealedHash) {
  const net = f.fakeFetch({ get: { [LIST_URL]: answer } });
  const result = await core.checkPublishedList(net.fetchFn, entry(url), sealedHash || VECTOR_HASH);
  return { result, calls: net.calls };
}

test("a published list that hashes to the sealed hash is verified, with the hash", async () => {
  const { result, calls } = await checked(f.json(200, VECTOR));
  assert.deepEqual(result, { state: "verified", hash: VECTOR_HASH });
  assert.deepEqual(calls.map((call) => [call.url, call.init && call.init.cache]), [[LIST_URL, "no-cache"]], "one GET of the list, not from the cache");
});

test("a list that hashes to another hash is a mismatch, and says both hashes", async () => {
  const { result } = await checked(f.json(200, [...VECTOR].reverse()));
  assert.equal(result.state, "mismatch");
  assert.equal(result.hash, OTHER_HASH);
  assert.equal(result.reason, "The published list hashes to 3cdb74…e72e6c, and the contract sealed ffc9e0…10aafa.");
});

test("a file that is there but is no list of final balances is a mismatch, with why", async () => {
  const notJson = { ok: true, status: 200, json: async () => JSON.parse("<!doctype html>") };
  let { result } = await checked(notJson);
  assert.equal(result.state, "mismatch");
  assert.equal(result.reason, "The published list is not JSON.");
  ({ result } = await checked(f.json(200, { balances: VECTOR })));
  assert.deepEqual(result, { state: "mismatch", reason: "The published list is not a list of final balances: the list is not a JSON array." });
  ({ result } = await checked(f.json(200, [VECTOR[0], { address: VECTOR[1].address, amount: 5 }])));
  assert.deepEqual(result, { state: "mismatch", reason: "The published list is not a list of final balances: entry 2 has no amount as a decimal string." });
});

test("a list that is missing or cannot be fetched is not checked yet, never verified, and can be checked again", async () => {
  let { result } = await checked(f.json(404, null));
  assert.deepEqual(result, { state: "unchecked", reason: "the published list answered 404" });
  const failing = async () => {
    throw new Error("no answer within 15 seconds");
  };
  result = await core.checkPublishedList(failing, entry(), VECTOR_HASH);
  assert.deepEqual(result, { state: "unchecked", reason: "the published list could not be fetched: no answer within 15 seconds" });
  // A body that stalls after the headers gives up, which is no verdict on the list.
  const stalled = { ok: true, status: 200, json: async () => { throw new Error("no answer within 15 seconds"); } };
  ({ result } = await checked(stalled));
  assert.deepEqual(result, { state: "unchecked", reason: "the published list could not be read: no answer within 15 seconds" });
  result = await core.checkPublishedList(f.fakeFetch({}).fetchFn, entry(null), VECTOR_HASH);
  assert.deepEqual(result, { state: "unpublished" }, "no URL: nothing to check, no request");
});

// ---- what the page shows ----

function view(o) {
  const config = core.validateConfig(f.goodRaw());
  const contracts = (o.contracts || [{}]).map((c, i) => {
    const key = i === 0 ? f.CONTRACT : f.address(11);
    const e = Object.assign({}, i === 0 ? config.contracts[f.CONTRACT] : Object.assign({}, config.contracts[f.CONTRACT], { contract: key, name: "Testnet 2" }), { finalBalances: LIST_URL });
    return Object.assign({ entry: e, status: SEALED, sealed: LIST, final: OWED, claim: null, listCheck: null }, c);
  });
  return core.viewModel({
    contracts,
    selected: o.selected || 0,
    foreign: false,
    confirmed: false,
    wallet: { present: true, asked: true, address: f.address(7) },
    note: "",
    copied: {},
    now: Date.UTC(2030, 10, 27, 9, 0),
  });
}

const panel = (vm) => ({ checking: vm.listChecking, verified: vm.listVerified, unchecked: vm.listUnchecked, retry: vm.listRetry, mismatch: vm.listMismatch });

test("the sealed list panel: checking, verified with the hash, not checked yet with Check again, or the mismatch with its reason", () => {
  let vm = view({ contracts: [{ listCheck: { state: "checking" } }] });
  assert.deepEqual(panel(vm), { checking: true, verified: false, unchecked: false, retry: false, mismatch: false });
  vm = view({ contracts: [{ listCheck: { state: "verified", hash: VECTOR_HASH } }] });
  assert.deepEqual(panel(vm), { checking: false, verified: true, unchecked: false, retry: false, mismatch: false });
  assert.equal(vm.listVerifiedHash, "ffc9e0…10aafa");
  vm = view({ contracts: [{ listCheck: { state: "unchecked", reason: "the published list answered 404" } }] });
  assert.deepEqual(panel(vm), { checking: false, verified: false, unchecked: true, retry: true, mismatch: false });
  assert.equal(vm.listUncheckedText, "Not checked yet: the published list answered 404.");
  vm = view({ contracts: [{ listCheck: { state: "unpublished" } }] });
  assert.deepEqual(panel(vm), { checking: false, verified: false, unchecked: true, retry: false, mismatch: false });
  assert.equal(vm.listUncheckedText, "Not checked yet: no list is published for this contract yet.");
  vm = view({ contracts: [{ listCheck: { state: "mismatch", reason: "The published list hashes to 3cdb74…e72e6c, and the contract sealed ffc9e0…10aafa." } }] });
  assert.deepEqual(panel(vm), { checking: false, verified: false, unchecked: false, retry: false, mismatch: true });
  assert.equal(vm.listMismatchReason, "The published list hashes to 3cdb74…e72e6c, and the contract sealed ffc9e0…10aafa.");
  vm = view({ contracts: [{ listCheck: null }] });
  assert.deepEqual(panel(vm), { checking: false, verified: false, unchecked: false, retry: false, mismatch: false }, "before a check: no line");
});

test("the check is shown in the 24-hour check too, and never without a sealed list", () => {
  let vm = view({ contracts: [{ status: VETO, final: OWED, listCheck: { state: "verified", hash: VECTOR_HASH } }] });
  assert.equal(vm.state, "veto");
  assert.equal(vm.listVerified, true);
  vm = view({ contracts: [{ sealed: { error: "sealedHash: the node answered 502" }, listCheck: { state: "verified", hash: VECTOR_HASH } }] });
  assert.equal(vm.listVerified, false, "a sealed list that could not be read shows no verdict");
});

test("a mismatch takes the claim button away from that contract's card, with the warning and the reason", () => {
  const mismatch = { state: "mismatch", reason: "The published list hashes to 3cdb74…e72e6c, and the contract sealed ffc9e0…10aafa." };
  let vm = view({ contracts: [{ listCheck: mismatch }] });
  assert.equal(vm.state, "blocked");
  assert.equal(vm.card, "balance", "the balance and the seal stay on screen");
  assert.equal(vm.amount, "120.000000");
  assert.equal(vm.canClaim, false);
  assert.equal(vm.claimBlocked, true);
  assert.equal(vm.claimDisabled, true, "every claim button of the page is disabled as well");
  assert.equal(vm.blockedReason, mismatch.reason);
  assert.equal(vm.announce, "This page does not offer the withdrawal");
  // A claim that failed or was cancelled before the mismatch was found gets no Try again.
  for (const phase of ["failed", "cancelled", "noanswer"]) {
    vm = view({ contracts: [{ listCheck: mismatch, claim: { phase, amount: 120000000n, reason: "x" } }] });
    assert.equal(vm.state, "blocked", phase);
  }
  // A claim already on its way, or done, is shown as it is.
  vm = view({ contracts: [{ listCheck: mismatch, claim: { phase: "waiting", amount: 120000000n, hash: f.TX_HASH } }] });
  assert.equal(vm.card, "pending");
  // Verified, checking, not checked yet: the button is there.
  for (const listCheck of [{ state: "verified", hash: VECTOR_HASH }, { state: "checking" }, { state: "unchecked", reason: "x" }, { state: "unpublished" }, null]) {
    vm = view({ contracts: [{ listCheck }] });
    assert.deepEqual([vm.state, vm.canClaim, vm.claimDisabled], ["balance", true, false], JSON.stringify(listCheck));
  }
});

test("in the rows of the other contracts, a contract whose list does not match has no Withdraw button", () => {
  const mismatch = { state: "mismatch", reason: "r" };
  const vm = view({ contracts: [{}, { final: { known: true, amount: 35500000n, claimed: false }, listCheck: mismatch }] });
  assert.equal(vm.cardIndex, 0);
  assert.deepEqual(vm.others.map((row) => [row.name, row.can, row.label]), [["Testnet 2", false, "List does not match"]]);
  const empty = view({ contracts: [{}, { final: { known: false, amount: 0n, claimed: false }, listCheck: mismatch }] });
  assert.deepEqual(empty.others.map((row) => row.label), ["Nothing to claim"], "holding nothing there, it says so");
});

const html = () => fs.readFileSync(path.join(f.ROOT, "index.html"), "utf8");
const page = () => fs.readFileSync(path.join(f.ROOT, "page.js"), "utf8");

test("the markup: the four lines of the sealed list panel, and the balance card's warning in place of the button", () => {
  const text = html();
  const right = text.slice(text.indexOf('<span class="wd-cap">The sealed list</span>'));
  assert.ok(right.includes('<span data-show="listChecking" hidden style="font-size: 12.5px; line-height: 1.5; color: #8b97c9;">Checking the published list against the chain…</span>'));
  assert.match(right, /<span class="wd-ok" data-show="listVerified" hidden>.*<span>Verified against the chain: <span class="num" data-text="listVerifiedHash"><\/span><\/span><\/span>/);
  assert.match(right, /<span data-show="listUnchecked" hidden [^>]*><span data-text="listUncheckedText" [^>]*><\/span><button type="button" class="wd-copy" id="recheck-list" data-show="listRetry" hidden>Check again<\/button><\/span>/);
  assert.match(right, /<span class="wd-bad" data-show="listMismatch" hidden><span [^>]*>The published list does not match the chain<\/span><span data-text="listMismatchReason" [^>]*><\/span><\/span>/);
  const balance = text.slice(text.indexOf('data-card="balance"'), text.indexOf('<div class="dc" data-card="pending"'));
  assert.match(balance, /<button type="button" class="wd-main" id="claim" data-claim data-show="canClaim" data-text="claimLabel" /);
  assert.match(balance, /<span data-show="canClaim" style="font-size: 12\.5px; line-height: 1\.5; color: #8b97c9;">Klever Wallet shows the transaction/);
  assert.match(balance, /<span class="wd-bad" data-show="claimBlocked" hidden><span [^>]*>This page does not offer the withdrawal<\/span><span [^>]*>The list of final balances published for this contract does not match the hash sealed on chain\. Until it does, this page offers no withdrawal from this contract\. Your balance stays in the contract, with no deadline\.<\/span><span data-text="blockedReason" [^>]*><\/span><\/span>/);
  assert.ok(fs.readFileSync(path.join(f.ROOT, "style.css"), "utf8").includes(".wd-ok{display:flex;align-items:center;gap:8px;font-size:12.5px;line-height:1.5;color:#5fd39c}"));
  assert.ok(fs.readFileSync(path.join(f.ROOT, "style.css"), "utf8").includes(".wd-bad{display:flex;flex-direction:column;gap:6px;padding:12px 14px;border-radius:14px;background:rgba(255,107,138,.10);border:1px solid rgba(255,107,138,.55)}"));
});

test("page.js checks the list after it reads the sealed list, keeps no verdict of an older seal, and claims nothing on a mismatch", () => {
  const text = page();
  assert.match(text, /contract\.sealed = \{ error: messageOf\(error\) \};\n {4}\}\n {4}await checkList\(contract\);/, "ensureSealed checks after each read of the sealed list");
  assert.match(text, /async function checkList\(contract\) \{\n {4}if \(!contract\.sealed \|\| contract\.sealed\.error\) \{\n {6}contract\.listCheck = null;\n {6}return;\n {4}\}\n {4}var hash = contract\.sealed\.hash;\n {4}var checking = \{ state: "checking" \};\n {4}contract\.listCheck = checking;\n {4}render\(\);\n {4}var result = await K\.checkPublishedList\(fetchFn, contract\.entry, hash\);\n {4}\/\/ Only the newest check says anything[^\n]*\n {4}if \(contract\.listCheck !== checking\) return;\n {4}contract\.listCheck = contract\.sealed && contract\.sealed\.hash === hash \? result : null;\n {2}\}/);
  assert.match(text, /if \(next\.stale\) \{\n {6}contract\.sealed = null;\n {6}contract\.final = null;\n {6}contract\.listCheck = null;\n {4}\}/, "a changed seal drops the verdict on the old one");
  assert.match(text, /if \(K\.listMismatch\(contract\)\) \{\n {6}render\(\);\n {6}return;\n {4}\}/, "claim() refuses a contract whose list does not match");
  assert.match(text, /on\("recheck-list", function \(\) \{ return checkList\(contractAt\(model\.selected\)\)\.then\(render\); \}\);/);
  assert.equal((html().match(/id="recheck-list"/g) || []).length, 1);
});

// Found by the pre-push review of the second push (7 Dec 2026): the check followed the selected contract, the claim the
// card. With three contracts the card could show one whose list was never checked, next to another's verdict.
test("page.js checks the list of the contract the card shows as well, and a check overtaken by a new read leaves no Checking behind", () => {
  const text = page();
  assert.match(text, /function checkShown\(\) \{\n {4}var shown = vm \? contractAt\(vm\.cardIndex\) : null;\n {4}if \(shown && shown !== contractAt\(model\.selected\)\) return ensureSealed\(shown\)\.then\(render\);\n {4}return Promise\.resolve\(\);\n {2}\}/);
  assert.match(text, /render\(\);\n {4}ensureSealed\(contract\)\.then\(render\)\.then\(checkShown\);\n {2}\}/, "select()");
  assert.match(text, /await ensureSealed\(contractAt\(model\.selected\)\);\n {4}render\(\);\n {4}await checkShown\(\);\n {2}\}\n\n {2}function readAll\(\)/, "readAllNow()");
  assert.match(text, /await ensureSealed\(contractAt\(model\.selected\)\);\n {4}render\(\);\n {4}await checkShown\(\);\n {2}\}\n\n {2}async function connect\(\)/, "adopt()");
  assert.match(text, /var checking = \{ state: "checking" \};\n {4}contract\.listCheck = checking;\n {4}render\(\);\n {4}var result = await K\.checkPublishedList\(fetchFn, contract\.entry, hash\);\n {4}\/\/ Only the newest check says anything[^\n]*\n {4}if \(contract\.listCheck !== checking\) return;\n {4}contract\.listCheck = contract\.sealed && contract\.sealed\.hash === hash \? result : null;/, "only the newest check of the seal still held says anything");
});

// Found by the review of the second push: through a link to a contract outside contracts.json the page never has a list,
// so "no list is published for this contract yet" promised a check that never comes.
test("a contract from a link has no published list on this page, and says so without a yet", () => {
  const other = f.address(9);
  const chosen = core.selectContracts(core.validateConfig(f.goodRaw()), "?contract=" + other + "&token=" + f.TOKEN + "&network=testnet");
  chosen.list[0].precision = 6;
  const vm = core.viewModel({
    contracts: [{ entry: chosen.list[0], status: SEALED, sealed: LIST, final: OWED, claim: null, listCheck: { state: "unpublished" } }],
    selected: 0, foreign: true, confirmed: true, wallet: { present: true, asked: true, address: f.address(7) }, note: "", copied: {}, now: Date.UTC(2030, 10, 27, 9, 0),
  });
  assert.equal(vm.listUnchecked, true);
  assert.equal(vm.listRetry, false);
  assert.equal(vm.listUncheckedText, "Not checked: this page has no published list for a contract outside its list.");
});
