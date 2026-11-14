"use strict";
// The page's guards outside the claim itself: requests that give up, the refusal to run inside a frame, and the
// live region that speaks one sentence per card.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const f = require("./fakes.js");
const { core } = f;

const entry = () => core.validateConfig(f.goodRaw()).contracts[f.CONTRACT];
const page = () => fs.readFileSync(path.join(f.ROOT, "page.js"), "utf8");

test("a request that gets no answer gives up after its time, and the contract shows that as its own error", { timeout: 5000 }, async () => {
  const hanging = (url, init) =>
    new Promise((resolve, reject) => {
      init.signal.addEventListener("abort", () => reject(init.signal.reason));
    });
  const [status] = await core.readStatuses(core.timedFetch(hanging, 20), [{ entry: entry() }]);
  assert.deepEqual(status, { error: "no answer within 0.02 seconds" });
});

test("a request answered in time passes through with its method and body, and a signal to stop it", async () => {
  const net = f.fakeFetch({ vm: { status: [f.u64(1), "", "", "", f.u64(6)] } });
  const status = await core.readStatus(core.timedFetch(net.fetchFn, 1000), entry());
  assert.equal(status.state, 1n);
  assert.equal(net.calls[0].init.method, "POST");
  assert.deepEqual(net.calls[0].body, { ScAddress: f.CONTRACT, FuncName: "status", Args: [] });
  assert.ok(net.calls[0].init.signal instanceof AbortSignal);
  const url = f.API + "/v1.0/assets/" + f.TOKEN;
  const api = f.fakeFetch({ get: { [url]: f.json(200, { data: { asset: { precision: 6 } } }) } });
  assert.equal(await core.readPrecision(core.timedFetch(api.fetchFn, 1000), entry()), 6);
  assert.ok(api.calls[0].init.signal instanceof AbortSignal, "a read without options of its own gets the signal too");
});

test("an answer whose body stalls after the headers gives up too, and says so", { timeout: 5000 }, async () => {
  const stalled = (url, init) =>
    Promise.resolve({
      ok: true,
      status: 200,
      json: () =>
        new Promise((resolve, reject) => {
          init.signal.addEventListener("abort", () => reject(init.signal.reason));
        }),
    });
  await assert.rejects(core.readStatus(core.timedFetch(stalled, 20), entry()), /^Error: status: no answer within 0\.02 seconds$/);
});

test("an answer of 429 is asked again after each wait, and stands once the waits are used up", async () => {
  const answers = [f.json(429, null), f.json(429, null), f.vmOk([f.u64(1), "", "", "", f.u64(6)])];
  const slept = [];
  const polite = core.politeFetch(async () => answers.shift(), [5000, 10000, 20000], async (ms) => slept.push(ms));
  assert.equal((await core.readStatus(polite, entry())).state, 1n);
  assert.deepEqual(slept, [5000, 10000]);
  const waited = [];
  const always = core.politeFetch(async () => f.json(429, null), [5000, 10000, 20000], async (ms) => waited.push(ms));
  await assert.rejects(core.readStatus(always, entry()), /status: the node answered 429/);
  assert.deepEqual(waited, [5000, 10000, 20000]);
});

test("page.js builds every request with the timeout and the 429 waits, follows a claim with followClaim, and starts no second claim", () => {
  const text = page();
  assert.match(text, /var fetchFn = K\.politeFetch\(K\.timedFetch\(function \(url, init\) \{\n {4}return window\.fetch\(url, init\);\n {2}\}, FETCH_TIMEOUT_MS\), RATE_WAITS_MS, sleep\);/);
  assert.equal((text.match(/window\.fetch\(/g) || []).length, 1, "no request goes around fetchFn");
  assert.match(text, /if \(claimOnItsWay\(\)\) return;/);
  assert.match(text, /return model\.contracts\.some\(function \(contract\) \{ return K\.onItsWay\(contract\.claim\); \}\);/);
  assert.match(text, /await K\.followClaim\(\{[\s\S]*?\n {6}claim: contract\.claim,\n {6}current: function \(\) \{ return contract\.claim; \},\n {6}update: function \(next\) \{ return showClaim\(contract, next\); \},/);
});

test("page.js rereads a contract at its deadline through afterReread, and drops the list and the balance of a changed seal", () => {
  assert.match(
    page(),
    /var next = K\.afterReread\(contract\.status, statuses\[0\], contract\.final\);\n {4}contract\.status = next\.status;\n {4}if \(next\.stale\) \{\n {6}contract\.sealed = null;\n {6}contract\.final = null;\n {4}\}\n {4}if \(contract === contractAt\(model\.selected\)\) await ensureSealed\(contract\);\n {4}if \(next\.readFinal\) await readFinalOf\(contract\);/
  );
});

test("a page inside another page's frame counts as framed, and so does one whose top cannot be compared", () => {
  const alone = {};
  alone.self = alone;
  alone.top = alone;
  assert.equal(core.isFramed(alone), false);
  assert.equal(core.isFramed({ self: {}, top: {} }), true);
  const sealedOff = { self: {} };
  Object.defineProperty(sealedOff, "top", {
    get() {
      throw new Error("blocked");
    },
  });
  assert.equal(core.isFramed(sealedOff), true);
});

test("page.js refuses to run inside a frame before it reads contracts.json or listens to a click, and says so", () => {
  const text = page();
  const check = text.indexOf("if (K.isFramed(window)) {");
  assert.ok(check > 0, "page.js asks whether it is framed");
  assert.ok(check < text.indexOf('fetchFn("contracts.json"'), "before it reads contracts.json");
  assert.ok(check < text.indexOf('on("head-connect"'), "before it listens to a click");
  const branch = text.slice(check, text.indexOf("\n  }\n", check));
  assert.match(branch, /refusal\.className = "wd-framed"/);
  assert.match(branch, /refusal\.textContent = K\.FRAMED/);
  assert.match(branch, /document\.body\.appendChild\(refusal\)/);
  assert.match(branch, /\n {4}return;$/);
});

test("page.js fills the live region with the view model's one sentence, and only when it changes", () => {
  assert.match(page(), /var live = document\.getElementById\("announce"\);\n {4}if \(live && live\.textContent !== \(vm\.announce \|\| ""\)\) live\.textContent = vm\.announce \|\| "";/);
});
