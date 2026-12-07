"use strict";
// The published list of final balances (between A8 and A9 of the closing procedure): the hash the contract seals over
// it, the check of its format, and scripts/final-balances.js, which writes final-balances/<contract>.json from A8's
// export, sets the entry's finalBalances, and compares the published list with the hash on chain.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const f = require("./fakes.js");
const { core } = f;
const script = require("../scripts/final-balances.js");

const EMPTY = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
// The seventeen-row vector pinned in the play site's repository (test/chain.protocol6-hash.test.ts): public key n as 32 big-endian bytes,
// amount n * 1000, and 2^53 + 3 for row 17, so the amount uses the full width. Two pages: 16 rows, then 1.
const VECTOR = Array.from({ length: 17 }, (_, index) => {
  const n = index + 1;
  const bytes = Array.from(Buffer.from(n.toString(16).padStart(64, "0"), "hex"));
  return { address: core.encodeAddress(bytes), amount: String(n === 17 ? (1n << 53n) + 3n : BigInt(n) * 1000n) };
});
const VECTOR_HASH = "ffc9e09c8ad5e0783730d58126103e447e2576998da68fbd58739ba99e10aafa";
const REVERSED_HASH = "3cdb743b3712218a519d29da4eaa0822208dbb57b222f79525c1972098e72e6c";
const PAGES_URL = (contract) => "https://kunaikash-dev.github.io/kk-withdraw/final-balances/" + contract + ".json";

const hashOf = async (list) => core.listHash(core.parseFinalList(list));

test("the list hash is the contract's: empty, the 17-row vector of the play site, and a reversed list is another hash", async () => {
  assert.equal(await hashOf([]), EMPTY);
  assert.equal(await hashOf(VECTOR), VECTOR_HASH);
  assert.equal(await hashOf([...VECTOR].reverse()), REVERSED_HASH);
  assert.equal(await hashOf(VECTOR.slice(0, 16)), await hashOf(VECTOR.slice(0, 16)), "the same list, the same hash");
  assert.notEqual(await hashOf(VECTOR.slice(0, 16)), await hashOf(VECTOR), "one more row, another hash");
});

test("a list that is not one the seal can hash is refused, with why", () => {
  const good = VECTOR[0];
  const cases = [
    [{ balances: VECTOR }, /not a JSON array/],
    [[null], /entry 1 is not an object/],
    [[[good.address, good.amount]], /entry 1 is not an object/],
    [[{ amount: good.amount }], /entry 1 has no address/],
    [[{ address: good.address.slice(0, -1) + "q", amount: good.amount }], /entry 1: the address checksum does not match/],
    [[{ address: good.address }], /entry 1 has no amount as a decimal string/],
    [[{ address: good.address, amount: 1000 }], /entry 1 has no amount as a decimal string/],
    [[{ address: good.address, amount: "-1" }], /entry 1 has no amount as a decimal string/],
    [[{ address: good.address, amount: "1.5" }], /entry 1 has no amount as a decimal string/],
    [[{ address: good.address, amount: String(1n << 64n) }], /entry 1: the amount does not fit 8 bytes/],
    [[good, VECTOR[1], good], /entry 3: the address is in the list twice/],
  ];
  for (const [list, reason] of cases) assert.throws(() => core.parseFinalList(list), reason, JSON.stringify(list).slice(0, 80));
});

test("a zero amount and the largest amount are entries like any other, in the order given", () => {
  const list = [
    { address: VECTOR[1].address, amount: "0" },
    { address: VECTOR[0].address, amount: String((1n << 64n) - 1n) },
  ];
  const parsed = core.parseFinalList(list);
  assert.deepEqual(parsed.map((entry) => entry.amount), [0n, (1n << 64n) - 1n]);
  assert.deepEqual(parsed[1].bytes, Array.from(Buffer.from((1).toString(16).padStart(64, "0"), "hex")));
});

// ---- the script ----

// A repository of its own in a temporary folder: contracts.json with the test contract, and an A8 export of the vector.
function workspace(over) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kk-final-"));
  fs.writeFileSync(path.join(dir, "contracts.json"), JSON.stringify(f.goodRaw(), null, 2) + "\n");
  const exported = Object.assign(
    {
      contract: f.CONTRACT,
      count: VECTOR.length,
      total: String(VECTOR.reduce((sum, row) => sum + BigInt(row.amount), 0n)),
      hash: VECTOR_HASH,
      watermark: null,
      readAt: "2030-11-23T16:05:00.000Z",
      balances: VECTOR,
    },
    over
  );
  const exportPath = path.join(dir, "finalbalances.json");
  fs.writeFileSync(exportPath, JSON.stringify(exported, null, 2) + "\n");
  return { dir, exportPath, out: path.join(dir, "final-balances", f.CONTRACT + ".json") };
}

test("publish writes A8's balances, unchanged and in order, and sets the entry's finalBalances as the page reads it", async () => {
  const w = workspace();
  const lines = [];
  await script.publish({ root: w.dir, exportPath: w.exportPath, url: PAGES_URL(f.CONTRACT), log: (line) => lines.push(line) });
  const written = JSON.parse(fs.readFileSync(w.out, "utf8"));
  assert.deepEqual(written, VECTOR, "the array of the export, in its order");
  assert.equal(await hashOf(written), VECTOR_HASH);
  const config = core.validateConfig(JSON.parse(fs.readFileSync(path.join(w.dir, "contracts.json"), "utf8")));
  assert.equal(config.contracts[f.CONTRACT].finalBalances, PAGES_URL(f.CONTRACT), "the page's own check accepts it");
  assert.ok(lines.some((line) => line.includes(VECTOR_HASH)), "it prints the hash it checked");
  const raw = fs.readFileSync(path.join(w.dir, "contracts.json"), "utf8");
  assert.equal(raw.split("\n").length, (JSON.stringify(f.goodRaw(), null, 2) + "\n").split("\n").length, "only the one value changed");
});

test("publish refuses an export that does not add up, a contract not in the list, or a URL that is not this file's, and writes nothing", async () => {
  const cases = [
    [{ hash: REVERSED_HASH }, PAGES_URL(f.CONTRACT), /the export's hash .* is not the hash of its balances/],
    [{ count: 16 }, PAGES_URL(f.CONTRACT), /the export names 16 balances, and holds 17/],
    [{ total: "1" }, PAGES_URL(f.CONTRACT), /the export names a total of 1, and its balances add up to/],
    [{ contract: f.address(9) }, PAGES_URL(f.address(9)), /is not a contract in contracts\.json/],
    [{ contract: "constructor" }, PAGES_URL("constructor"), /the export's contract constructor is not a contract in contracts\.json/],
    [{ balances: [{ address: "klv1", amount: "1" }] }, PAGES_URL(f.CONTRACT), /entry 1/],
    [{}, "https://kunaikash-dev.github.io/kk-withdraw/final-balances/other.json", /must end in \/final-balances\/klv1/],
    [{}, "http://kunaikash-dev.github.io/kk-withdraw/final-balances/" + f.CONTRACT + ".json", /not an https URL/],
  ];
  for (const [over, url, reason] of cases) {
    const w = workspace(over);
    const before = fs.readFileSync(path.join(w.dir, "contracts.json"), "utf8");
    await assert.rejects(script.publish({ root: w.dir, exportPath: w.exportPath, url, log: () => {} }), reason, JSON.stringify(over));
    assert.equal(fs.existsSync(w.out), false, "no list written");
    assert.equal(fs.readFileSync(path.join(w.dir, "contracts.json"), "utf8"), before, "contracts.json untouched");
  }
});

test("publish sets finalBalances of the export's contract only, when contracts.json lists two", async () => {
  const w = workspace({ contract: f.address(11) });
  const raw = f.goodRaw();
  raw.contracts[f.address(11)] = Object.assign({}, raw.contracts[f.CONTRACT], { contract: f.address(11), name: "Testnet 2", closed: null });
  fs.writeFileSync(path.join(w.dir, "contracts.json"), JSON.stringify(raw, null, 2) + "\n");
  await script.publish({ root: w.dir, exportPath: w.exportPath, url: PAGES_URL(f.address(11)), log: () => {} });
  const config = core.validateConfig(JSON.parse(fs.readFileSync(path.join(w.dir, "contracts.json"), "utf8")));
  assert.equal(config.contracts[f.CONTRACT].finalBalances, null, "the first contract keeps its value");
  assert.equal(config.contracts[f.address(11)].finalBalances, PAGES_URL(f.address(11)));
  assert.ok(fs.existsSync(path.join(w.dir, "final-balances", f.address(11) + ".json")));
});

// The chain, faked: the contract's status, and its pendingHash and sealedHash (an Error for a view the node refuses).
function chain(state, hashes) {
  const seconds = (ms) => f.u64(ms / 1000);
  const vetoEnds = state === "veto" || state === "sealed" ? Date.UTC(2030, 10, 25, 18, 30) : 0;
  const code = { open: 1, closing: 2, frozen: 3, veto: 3, sealed: 4 }[state];
  const view = (name) => () => {
    const value = hashes[name];
    if (value instanceof Error) return f.json(200, { data: { data: { returnCode: "UserError", returnMessage: value.message } } });
    return f.vmOk([f.hex32(value)]);
  };
  return {
    vm: {
      status: [f.u64(code), seconds(Date.UTC(2030, 10, 23, 16, 0)), vetoEnds ? seconds(vetoEnds) : "", "", f.u64(6)],
      pendingHash: view("pendingHash"),
      sealedHash: view("sealedHash"),
    },
  };
}

async function checking(state, hashes, list, over) {
  const w = workspace();
  await script.publish({ root: w.dir, exportPath: w.exportPath, url: PAGES_URL(f.CONTRACT), log: () => {} });
  const answers = chain(state, hashes);
  answers.get = { [PAGES_URL(f.CONTRACT)]: list === undefined ? f.json(200, VECTOR) : list };
  const net = f.fakeFetch(answers);
  const lines = [];
  const code = await script.check(Object.assign({ root: w.dir, contract: f.CONTRACT, fetchFn: net.fetchFn, log: (line) => lines.push(line) }, over));
  return { code, lines, calls: net.calls };
}

test("check: the published list against sealedHash from the seal on, and against pendingHash before it", async () => {
  let r = await checking("sealed", { sealedHash: VECTOR_HASH });
  assert.equal(r.code, 0);
  assert.ok(r.lines.some((line) => /matches sealedHash/.test(line)));
  assert.deepEqual(r.calls.filter((call) => call.body).map((call) => call.body.FuncName), ["status", "sealedHash"]);
  assert.ok(r.calls.every((call) => !call.body || call.init.method === "POST"), "only reads: the node's vm/query and a GET of the list");
  r = await checking("veto", { sealedHash: VECTOR_HASH });
  assert.equal(r.code, 0, "in the 24-hour check too");
  r = await checking("frozen", { pendingHash: VECTOR_HASH });
  assert.equal(r.code, 0);
  assert.ok(r.lines.some((line) => /matches pendingHash/.test(line)));
});

test("check: a list whose hash differs, or that is not a list of final balances, is a mismatch (exit 1)", async () => {
  let r = await checking("sealed", { sealedHash: REVERSED_HASH });
  assert.equal(r.code, 1);
  assert.ok(r.lines.some((line) => line.includes(VECTOR_HASH) && line.includes(REVERSED_HASH)), "both hashes printed");
  r = await checking("sealed", { sealedHash: VECTOR_HASH }, f.json(200, { balances: VECTOR }));
  assert.equal(r.code, 1);
  assert.ok(r.lines.some((line) => /not a JSON array/.test(line)));
});

test("check: a list that cannot be fetched, a pending hash not finished, or a contract not closed yet cannot be compared (exit 2)", async () => {
  let r = await checking("sealed", { sealedHash: VECTOR_HASH }, f.json(404, null));
  assert.equal(r.code, 2);
  assert.ok(r.lines.some((line) => /answered 404/.test(line)));
  r = await checking("frozen", { pendingHash: new Error("the pending hash is not finished") });
  assert.equal(r.code, 2);
  assert.ok(r.lines.some((line) => /the pending hash is not finished/.test(line)));
  r = await checking("closing", {});
  assert.equal(r.code, 2);
  assert.ok(r.lines.some((line) => /no list on chain yet/.test(line)));
});

test("check --file compares a list on disk before it is pushed", async () => {
  const w = workspace();
  await script.publish({ root: w.dir, exportPath: w.exportPath, url: PAGES_URL(f.CONTRACT), log: () => {} });
  const net = f.fakeFetch(chain("frozen", { pendingHash: VECTOR_HASH }));
  const lines = [];
  const code = await script.check({ root: w.dir, contract: f.CONTRACT, file: w.out, fetchFn: net.fetchFn, log: (line) => lines.push(line) });
  assert.equal(code, 0);
  assert.ok(net.calls.every((call) => call.body), "the list is read from disk, only the chain is asked");
  const missing = await script.check({ root: w.dir, contract: f.CONTRACT, file: path.join(w.dir, "nothing.json"), fetchFn: net.fetchFn, log: () => {} });
  assert.equal(missing, 2, "a file that is not there is not compared");
  fs.writeFileSync(path.join(w.dir, "broken.json"), "[{");
  const broken = await script.check({ root: w.dir, contract: f.CONTRACT, file: path.join(w.dir, "broken.json"), fetchFn: net.fetchFn, log: () => {} });
  assert.equal(broken, 1, "a file that is not JSON is no list: a mismatch");
});

// ---- every other road through the script ----

test("publish writes an empty list as [] with the empty list's hash", async () => {
  const w = workspace({ count: 0, total: "0", hash: EMPTY, balances: [] });
  await script.publish({ root: w.dir, exportPath: w.exportPath, url: PAGES_URL(f.CONTRACT), log: () => {} });
  assert.equal(fs.readFileSync(w.out, "utf8"), "[]\n");
  assert.equal(await hashOf(JSON.parse(fs.readFileSync(w.out, "utf8"))), EMPTY);
});

test("publish refuses an export that is not A8's object, or names no contract, and a URL that is not one", async () => {
  for (const [body, reason] of [["[]", /not A8's object/], ["null", /not A8's object/], ["{ \"balances\": [] }", /the export's contract +is not a contract in contracts\.json/]]) {
    const w = workspace();
    fs.writeFileSync(w.exportPath, body);
    await assert.rejects(script.publish({ root: w.dir, exportPath: w.exportPath, url: PAGES_URL(f.CONTRACT), log: () => {} }), reason, body);
    assert.equal(fs.existsSync(w.out), false);
  }
  const w = workspace();
  await assert.rejects(script.publish({ root: w.dir, exportPath: w.exportPath, url: "final-balances/" + f.CONTRACT + ".json", log: () => {} }), /is not a URL/);
  await assert.rejects(script.publish({ root: w.dir, exportPath: path.join(w.dir, "missing.json"), url: PAGES_URL(f.CONTRACT), log: () => {} }), /could not be read/);
  assert.equal(fs.existsSync(w.out), false);
});

test("publish finds the entry in a compact contracts.json, and changes nothing else in it", async () => {
  const w = workspace();
  const compact = JSON.stringify(f.goodRaw()) + "\n";
  fs.writeFileSync(path.join(w.dir, "contracts.json"), compact);
  await script.publish({ root: w.dir, exportPath: w.exportPath, url: PAGES_URL(f.CONTRACT), log: () => {} });
  const after = fs.readFileSync(path.join(w.dir, "contracts.json"), "utf8");
  assert.equal(after, compact.replace('"finalBalances":null', '"finalBalances": "' + PAGES_URL(f.CONTRACT) + '"'));
});

test("publish refuses an entry without finalBalances and leaves the next entry's alone", async () => {
  const w = workspace();
  const raw = f.goodRaw();
  delete raw.contracts[f.CONTRACT].finalBalances;
  raw.contracts[f.address(11)] = Object.assign({}, f.goodRaw().contracts[f.CONTRACT], { contract: f.address(11), name: "Testnet 2" });
  const text = JSON.stringify(raw, null, 2) + "\n";
  fs.writeFileSync(path.join(w.dir, "contracts.json"), text);
  await assert.rejects(script.publish({ root: w.dir, exportPath: w.exportPath, url: PAGES_URL(f.CONTRACT), log: () => {} }), /has no finalBalances to set; add "finalBalances": null to it first/);
  assert.equal(fs.readFileSync(path.join(w.dir, "contracts.json"), "utf8"), text);
  assert.equal(fs.existsSync(w.out), false);
});

test("the entry's own object ends at its own brace, also with braces and escaped quotes in a name", () => {
  const raw = f.goodRaw();
  raw.contracts[f.CONTRACT].name = 'Testnet } "1" {';
  const text = JSON.stringify(raw, null, 2);
  const out = script.withFinalBalances(text, f.CONTRACT, PAGES_URL(f.CONTRACT));
  assert.equal(JSON.parse(out).contracts[f.CONTRACT].finalBalances, PAGES_URL(f.CONTRACT));
  assert.equal(JSON.parse(out).contracts[f.CONTRACT].name, 'Testnet } "1" {');
  assert.throws(() => script.withFinalBalances(text, f.address(9), PAGES_URL(f.CONTRACT)), /contracts\.json has no entry/);
  assert.throws(() => script.withFinalBalances(text.slice(0, text.indexOf('"finalBalances"')), f.CONTRACT, PAGES_URL(f.CONTRACT)), /has no finalBalances to set/, "a text cut short");
});

test("check: an unknown contract, no finalBalances, a fetch that fails, an answer that is not JSON", async () => {
  const w = workspace();
  const lines = [];
  const log = (line) => lines.push(line);
  assert.equal(await script.check({ root: w.dir, contract: f.address(9), fetchFn: f.fakeFetch({}).fetchFn, log }), 2);
  assert.match(lines.pop(), /is not a contract in contracts\.json/);
  assert.equal(await script.check({ root: w.dir, contract: "constructor", fetchFn: f.fakeFetch({}).fetchFn, log }), 2, "an inherited name is no entry");
  assert.match(lines.pop(), /^constructor is not a contract in contracts\.json/);
  assert.equal(await script.check({ root: w.dir, contract: f.CONTRACT, fetchFn: f.fakeFetch({}).fetchFn, log }), 2);
  assert.match(lines.pop(), /has no finalBalances for Testnet 1/);
  await script.publish({ root: w.dir, exportPath: w.exportPath, url: PAGES_URL(f.CONTRACT), log: () => {} });
  const failing = async () => {
    throw new Error("no answer within 15 seconds");
  };
  assert.equal(await script.check({ root: w.dir, contract: f.CONTRACT, fetchFn: failing, log }), 2);
  assert.match(lines.pop(), /could not be fetched: no answer within 15 seconds/);
  const notJson = f.fakeFetch({ get: { [PAGES_URL(f.CONTRACT)]: { ok: true, status: 200, json: async () => JSON.parse("<!doctype html>") } } });
  assert.equal(await script.check({ root: w.dir, contract: f.CONTRACT, fetchFn: notJson.fetchFn, log }), 1);
  assert.match(lines.pop(), /MISMATCH: the published list is not JSON/);
});

test("check: a status or a hash the node cannot give is not compared (exit 2)", async () => {
  const w = workspace();
  await script.publish({ root: w.dir, exportPath: w.exportPath, url: PAGES_URL(f.CONTRACT), log: () => {} });
  const lines = [];
  const statusFails = f.fakeFetch({ vm: { status: () => f.json(502, null) }, get: { [PAGES_URL(f.CONTRACT)]: f.json(200, VECTOR) } });
  assert.equal(await script.check({ root: w.dir, contract: f.CONTRACT, fetchFn: statusFails.fetchFn, log: (line) => lines.push(line) }), 2);
  assert.match(lines.pop(), /^The contract's status could not be read: status: the node answered 502/);
  const answers = chain("sealed", {});
  answers.vm.sealedHash = [];
  answers.get = { [PAGES_URL(f.CONTRACT)]: f.json(200, VECTOR) };
  assert.equal(await script.check({ root: w.dir, contract: f.CONTRACT, fetchFn: f.fakeFetch(answers).fetchFn, log: (line) => lines.push(line) }), 2);
  assert.match(lines.pop(), /^sealedHash could not be read: sealedHash: the node returned 0 bytes, not 32/);
});

test("the command line: usage, check and publish dispatch, with the repository and the network passed in", async () => {
  const w = workspace();
  const lines = [];
  const io = { root: w.dir, fetchFn: f.fakeFetch(chain("frozen", { pendingHash: VECTOR_HASH })).fetchFn, log: (line) => lines.push(line) };
  assert.equal(await script.main([], io), 2);
  assert.match(lines.pop(), /^Usage:/);
  assert.equal(await script.main(["check"], io), 2, "check needs a contract");
  assert.equal(await script.main(["publish", w.exportPath, PAGES_URL(f.CONTRACT)], io), 0);
  assert.ok(fs.existsSync(w.out));
  assert.equal(await script.main(["check", f.CONTRACT.toUpperCase(), "--file", w.out], io), 0, "the address in any case, a file on disk");
  await assert.rejects(script.main(["publish", path.join(w.dir, "missing.json"), PAGES_URL(f.CONTRACT)], io), /could not be read/);
});

test("run as a command it exits with check's code, and a publish that stops says nothing was written", () => {
  const { spawnSync } = require("node:child_process");
  const run = (args) => spawnSync(process.execPath, [path.join(f.ROOT, "scripts", "final-balances.js"), ...args], { encoding: "utf8" });
  let r = run([]);
  assert.equal(r.status, 2);
  assert.match(r.stdout, /^Usage:/);
  r = run(["check", f.address(9)]);
  assert.equal(r.status, 2, "an unknown contract: no request is made");
  assert.match(r.stdout, /is not a contract in contracts\.json/);
  r = run(["publish", path.join(os.tmpdir(), "kk-final-no-such-export.json"), PAGES_URL(f.CONTRACT)]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^Stopped: the export .* could not be read/);
});

// Found by the pre-push review of 7 Dec 2026: a write that failed after the list was written still said nothing was.
test("publish writes both files or neither: a write that fails leaves the list and contracts.json as they were, and says so", async () => {
  const w = workspace();
  const before = fs.readFileSync(path.join(w.dir, "contracts.json"), "utf8");
  // contracts.json's new text cannot be written: a folder stands where its temporary file goes.
  fs.mkdirSync(path.join(w.dir, "contracts.json.tmp-" + process.pid));
  await assert.rejects(script.publish({ root: w.dir, exportPath: w.exportPath, url: PAGES_URL(f.CONTRACT), log: () => {} }), (error) => {
    assert.match(error.message, /^writing the files failed: .*; nothing was written$/);
    return true;
  });
  assert.equal(fs.existsSync(w.out), false, "no list");
  assert.equal(fs.existsSync(w.out + ".tmp-" + process.pid), false, "no temporary list left behind");
  assert.equal(fs.readFileSync(path.join(w.dir, "contracts.json"), "utf8"), before);
});

test("when the second file cannot be put in place after the first was, the failure names the one that was written", () => {
  const done = [];
  const io = {
    mkdirSync: () => {},
    writeFileSync: (file) => done.push("write " + path.basename(file)),
    renameSync: (from, to) => {
      if (path.basename(to) === "contracts.json") throw new Error("EACCES: permission denied");
      done.push("rename " + path.basename(to));
    },
    rmSync: (file) => done.push("remove " + path.basename(file)),
  };
  const list = path.join("root", "final-balances", "x.json");
  assert.throws(() => script.writeBoth([[list, "[]\n"], [path.join("root", "contracts.json"), "{}"]], io), /^Error: writing the files failed: EACCES: permission denied; written: x\.json$/);
  assert.deepEqual(done, [
    "write x.json.tmp-" + process.pid,
    "write contracts.json.tmp-" + process.pid,
    "rename x.json",
    "remove x.json.tmp-" + process.pid,
    "remove contracts.json.tmp-" + process.pid,
  ]);
});

// Found by the pre-push review of 7 Dec 2026: a contracts.json that cannot be read made check exit 1, which means a
// mismatch; it could not compare, so it exits 2.
test("check: a contracts.json that is not JSON or not valid is not compared (exit 2)", async () => {
  for (const text of ["{", JSON.stringify({ contracts: {} })]) {
    const w = workspace();
    fs.writeFileSync(path.join(w.dir, "contracts.json"), text);
    const lines = [];
    assert.equal(await script.check({ root: w.dir, contract: f.CONTRACT, fetchFn: f.fakeFetch({}).fetchFn, log: (line) => lines.push(line) }), 2, text);
    assert.match(lines.pop(), /^Not compared: contracts\.json/);
  }
});

// Found by the review of the second push: a list whose body stalled after the headers was a mismatch (exit 1); it could
// not be read, which is exit 2, as the page's own check calls it Not checked yet.
test("check: a list whose body cannot be read is not compared (exit 2); only a body that is no JSON is a mismatch", async () => {
  const stalled = { ok: true, status: 200, json: async () => { throw new Error("no answer within 15 seconds"); } };
  const r = await checking("sealed", { sealedHash: VECTOR_HASH }, stalled);
  assert.equal(r.code, 2);
  assert.match(r.lines.pop(), /^The published list could not be read: no answer within 15 seconds/);
});
