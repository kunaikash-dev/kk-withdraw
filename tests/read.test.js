"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const f = require("./fakes.js");
const { core } = f;

const entry = () => core.validateConfig(f.goodRaw()).contracts[f.CONTRACT];

test("the status is read from the entry's node with one vm query and gives five numbers", async () => {
  const net = f.fakeFetch({ vm: { status: [f.u64(4), f.u64(1795449600), f.u64(1795545000), "", f.u64(6)] } });
  const status = await core.readStatus(net.fetchFn, entry());
  assert.deepEqual(status, { state: 4n, freezeAt: 1795449600n, vetoEnds: 1795545000n, paused: false, protocol: 6n });
  assert.equal(net.calls.length, 1);
  assert.equal(net.calls[0].url, f.NODE + "/vm/query");
  assert.equal(net.calls[0].init.method, "POST");
  assert.deepEqual(net.calls[0].body, { ScAddress: f.CONTRACT, FuncName: "status", Args: [] });
});

test("finalOf is asked with the player's 32 bytes as hex", async () => {
  const player = f.address(7);
  const net = f.fakeFetch({ vm: { finalOf: [f.flag(true), f.u64(120000000), ""] } });
  assert.deepEqual(await core.readFinal(net.fetchFn, entry(), player), { known: true, amount: 120000000n, claimed: false });
  assert.deepEqual(net.calls[0].body.Args, ["07".repeat(32)]);
});

test("the sealed list is read from pendingCount, pendingTotal, stillOwed and sealedHash", async () => {
  const net = f.fakeFetch({
    vm: { pendingCount: [f.u64(214)], pendingTotal: [f.u64(18402551200)], stillOwed: [f.u64(10002551200)], sealedHash: [f.hex32(f.SEAL_HASH)] },
  });
  assert.deepEqual(await core.readSealedList(net.fetchFn, entry()), { count: 214n, total: 18402551200n, still: 10002551200n, hash: f.SEAL_HASH });
  assert.deepEqual(net.calls.map((call) => call.body.FuncName).sort(), ["pendingCount", "pendingTotal", "sealedHash", "stillOwed"]);
});

test("after a claim only stillOwed is read again, at the entry's node", async () => {
  const net = f.fakeFetch({ vm: { stillOwed: [f.u64(9882551200)] } });
  assert.equal(await core.readStillOwed(net.fetchFn, entry()), 9882551200n);
  assert.deepEqual(
    net.calls.map((call) => [call.url, call.body.FuncName]),
    [[f.NODE + "/vm/query", "stillOwed"]]
  );
  const empty = f.fakeFetch({ vm: { stillOwed: [] } });
  await assert.rejects(core.readStillOwed(empty.fetchFn, entry()), /stillOwed: the node returned no value/);
});

test("a view answer without a result names the node's status; a 429 page that is no JSON says 429, not the parse error", async () => {
  const shapeless = f.fakeFetch({ vm: { status: () => f.json(200, {}) } });
  await assert.rejects(core.readStatus(shapeless.fetchFn, entry()), /^Error: status: the node answered 200$/);
  const html = () => ({ ok: false, status: 429, json: async () => JSON.parse("<html>Too Many Requests</html>") });
  const busy = f.fakeFetch({ vm: { status: html } });
  await assert.rejects(core.readStatus(busy.fetchFn, entry()), /^Error: status: the node answered 429$/);
});

test("a view the node refuses throws with the node's reason", async () => {
  const net = f.fakeFetch({ vm: { status: () => f.json(200, { data: { data: { returnCode: "UserError", returnMessage: "function not found" } } }) } });
  await assert.rejects(core.readStatus(net.fetchFn, entry()), /status: function not found/);
});

test("the transaction is read at the entry's API: success with its time, fail with its code, otherwise pending", async () => {
  const url = f.API + "/v1.0/transaction/" + f.TX_HASH;
  let net = f.fakeFetch({ get: { [url]: f.json(200, { data: { transaction: { hash: f.TX_HASH, status: "success", timestamp: 1795770840 } } }) } });
  assert.deepEqual(await core.readTransaction(net.fetchFn, entry(), f.TX_HASH), { status: "success", at: 1795770840000 });
  assert.equal(net.calls[0].url, url + "?withResults=true");
  net = f.fakeFetch({ get: { [url]: f.json(200, { data: { transaction: { hash: f.TX_HASH, status: "fail", resultCode: "ReturnCodeUserError" } } }) } });
  const failed = await core.readTransaction(net.fetchFn, entry(), f.TX_HASH);
  assert.equal(failed.status, "failed");
  assert.match(failed.reason, /ReturnCodeUserError/);
  net = f.fakeFetch({ get: { [url]: f.json(404, { error: "transaction not found" }) } });
  assert.deepEqual(await core.readTransaction(net.fetchFn, entry(), f.TX_HASH), { status: "pending" });
});

test("a transaction the network refused is failed whether the API says fail or failed, and names a code only when it has one; another status stays pending; a success without a time has none", async () => {
  const url = f.API + "/v1.0/transaction/" + f.TX_HASH;
  const answering = (transaction) => f.fakeFetch({ get: { [url]: f.json(200, { data: { transaction } }) } }).fetchFn;
  const read = (transaction) => core.readTransaction(answering(Object.assign({ hash: f.TX_HASH }, transaction)), entry(), f.TX_HASH);
  assert.deepEqual(await read({ status: "failed" }), { status: "failed", reason: "The network refused the transaction." });
  assert.deepEqual(await read({ status: "fail", resultCode: "" }), { status: "failed", reason: "The network refused the transaction." });
  assert.deepEqual(await read({ status: "failed", resultCode: "ReturnCodeUserError" }), { status: "failed", reason: "The network refused the transaction (ReturnCodeUserError)." });
  assert.deepEqual(await read({ status: "pending" }), { status: "pending" });
  assert.deepEqual(await read({ status: "success" }), { status: "success", at: null });
});

test("the precision of a token outside the list is read from the API", async () => {
  const url = f.API + "/v1.0/assets/" + f.TOKEN;
  const net = f.fakeFetch({ get: { [url]: f.json(200, { data: { asset: { assetId: f.TOKEN, precision: 6 } } }) } });
  assert.equal(await core.readPrecision(net.fetchFn, entry()), 6);
  const bad = f.fakeFetch({ get: { [url]: f.json(200, { data: { asset: { precision: "6" } } }) } });
  await assert.rejects(core.readPrecision(bad.fetchFn, entry()), /precision/);
});
