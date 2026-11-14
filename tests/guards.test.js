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
  assert.match(branch, /refusal\.textContent = K\.FRAMED/);
  assert.match(branch, /document\.body\.appendChild\(refusal\)/);
  assert.match(branch, /\n {4}return;$/);
});

test("page.js fills the live region with the view model's one sentence, and only when it changes", () => {
  assert.match(page(), /var live = document\.getElementById\("announce"\);\n {4}if \(live && live\.textContent !== \(vm\.announce \|\| ""\)\) live\.textContent = vm\.announce \|\| "";/);
});
