/*
 * The withdraw page in the browser. It reads contracts.json, the Klever Wallet extension and the
 * contract, and fills index.html. What to show is decided in core.js (window.KKWithdraw).
 */
(function () {
  "use strict";

  var K = window.KKWithdraw;
  var WALLET_WAIT_MS = 2000;
  var WALLET_POLL_MS = 100;
  var TX_POLL_MS = 2500;
  var TX_WAIT_MS = 120000;
  var COPIED_MS = 1600;
  var DEADLINE_REREAD_MS = 30000;

  var model = {
    fatal: null,
    entry: null,
    foreign: false,
    confirmed: false,
    status: null,
    sealed: null,
    final: null,
    claim: null,
    note: "",
    wallet: { present: null, asked: false, address: null },
    copied: { contract: false, hash: false }
  };
  var vm = null;
  var walletTimer = null;
  var reading = null;
  var lastDeadlineRead = 0;

  function fetchFn(url, init) {
    return window.fetch(url, init);
  }

  function messageOf(error) {
    return error && error.message ? error.message : String(error);
  }

  function sleep(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  function each(selector, run) {
    var list = document.querySelectorAll(selector);
    for (var i = 0; i < list.length; i++) run(list[i]);
  }

  function render() {
    var input = {};
    Object.keys(model).forEach(function (key) { input[key] = model[key]; });
    input.now = Date.now();
    vm = K.viewModel(input);
    each("[data-card]", function (el) { el.hidden = el.getAttribute("data-card") !== vm.card; });
    each("[data-text]", function (el) {
      var value = vm[el.getAttribute("data-text")];
      var text = value === null || value === undefined ? "" : String(value);
      if (el.textContent !== text) el.textContent = text;
    });
    each("[data-show]", function (el) { el.hidden = !vm[el.getAttribute("data-show")]; });
    each("[data-href]", function (el) {
      var href = vm[el.getAttribute("data-href")];
      if (href) el.setAttribute("href", href);
      else el.removeAttribute("href");
    });
    each("[data-claim]", function (el) { el.disabled = !!vm.claimDisabled; });
    var stateText = document.getElementById("state-text");
    if (stateText) stateText.style.color = vm.stateColor || "";
    var tick = document.getElementById("foreign-ok");
    if (tick) tick.checked = !!model.confirmed;
  }

  // ---- reading the contract ----

  async function readFinal() {
    var address = model.wallet.address;
    if (!address) return;
    try {
      var final = await K.readFinal(fetchFn, model.entry, address);
      if (model.wallet.address === address) model.final = final;
    } catch (error) {
      if (model.wallet.address === address) model.final = { error: messageOf(error) };
    }
  }

  async function readAllNow() {
    if (model.entry.precision === null) {
      try {
        model.entry.precision = await K.readPrecision(fetchFn, model.entry);
      } catch (error) {
        model.status = { error: messageOf(error) };
        render();
        return;
      }
    }
    try {
      model.status = await K.readStatus(fetchFn, model.entry);
    } catch (error) {
      model.status = { error: messageOf(error) };
      render();
      return;
    }
    var phase = K.phaseOf(model.status);
    if (phase === "veto" || phase === "sealed") {
      try {
        model.sealed = await K.readSealedList(fetchFn, model.entry);
      } catch (error) {
        model.sealed = { error: messageOf(error) };
      }
    } else {
      model.sealed = null;
    }
    if (phase === "sealed") await readFinal();
    render();
  }

  function readAll() {
    if (!reading) {
      reading = readAllNow().then(function () { reading = null; }, function (error) {
        reading = null;
        model.note = messageOf(error);
        render();
      });
    }
    return reading;
  }

  // ---- the wallet ----

  function hasWallet() {
    return !!window.kleverWeb;
  }

  // The extension may put window.kleverWeb on the page a moment after it loads, so it is looked for a while.
  function watchWallet() {
    if (walletTimer) clearInterval(walletTimer);
    walletTimer = null;
    if (hasWallet()) {
      model.wallet.present = true;
      render();
      return;
    }
    model.wallet.present = null;
    var waited = 0;
    walletTimer = setInterval(function () {
      waited += WALLET_POLL_MS;
      if (hasWallet() || waited >= WALLET_WAIT_MS) {
        clearInterval(walletTimer);
        walletTimer = null;
        model.wallet.present = hasWallet();
        render();
      }
    }, WALLET_POLL_MS);
  }

  async function connect() {
    model.note = "";
    model.wallet.asked = true;
    if (!hasWallet()) {
      model.wallet.present = false;
      render();
      return;
    }
    model.wallet.present = true;
    var address;
    try {
      address = await K.connectWallet(window, model.entry);
    } catch (error) {
      model.note = "Klever Wallet did not connect: " + messageOf(error);
      render();
      return;
    }
    if (address !== model.wallet.address) {
      model.claim = null;
      model.final = null;
    }
    model.wallet.address = address;
    render();
    if (K.phaseOf(model.status) === "sealed") {
      await readFinal();
      render();
    }
  }

  function checkAgain() {
    model.note = "";
    model.wallet.asked = false;
    watchWallet();
    render();
  }

  // ---- the claim ----

  async function settle(hash, amount, at) {
    model.claim = { phase: "done", amount: amount, hash: hash, at: at };
    await readFinal();
    try {
      model.sealed = await K.readSealedList(fetchFn, model.entry);
    } catch (error) {
      // The list read before the claim stays on the page.
    }
    render();
  }

  async function follow(hash, amount) {
    for (var waited = 0; waited < TX_WAIT_MS; waited += TX_POLL_MS) {
      await sleep(TX_POLL_MS);
      var record;
      try {
        record = await K.readTransaction(fetchFn, model.entry, hash);
      } catch (error) {
        record = { status: "pending" };
      }
      if (record.status === "success") {
        await settle(hash, amount, record.at || Date.now());
        return;
      }
      if (record.status === "failed") {
        model.claim = { phase: "failed", amount: amount, hash: hash, reason: record.reason };
        await readFinal();
        render();
        return;
      }
    }
    // No answer in time: the balance itself says whether the claim went through.
    await readFinal();
    if (model.final && model.final.claimed) {
      await settle(hash, amount, Date.now());
      return;
    }
    model.claim = { phase: "failed", amount: amount, hash: hash, reason: K.NOT_CONFIRMED };
    render();
  }

  async function claim() {
    var final = model.final;
    if (!final || final.error || !final.known || final.claimed) return;
    if (model.claim && (model.claim.phase === "approve" || model.claim.phase === "waiting")) return;
    model.note = "";
    if (model.foreign && !model.confirmed) {
      model.note = K.FOREIGN;
      render();
      return;
    }
    var amount = final.amount;
    model.claim = { phase: "approve", amount: amount };
    render();
    var outcome = await K.runClaim({
      host: window,
      entry: model.entry,
      foreign: model.foreign,
      confirmed: model.confirmed,
      address: model.wallet.address,
      fetchFn: fetchFn
    });
    if (outcome.phase === "moved") {
      model.claim = null;
      model.final = null;
      model.wallet.address = outcome.address;
      model.note = outcome.reason;
      render();
      await readFinal();
      render();
      return;
    }
    if (outcome.phase === "refused") {
      model.claim = null;
      model.note = outcome.reason;
      render();
      return;
    }
    if (outcome.phase !== "waiting") {
      model.claim = { phase: outcome.phase, amount: amount, reason: outcome.reason };
      render();
      await readFinal();
      render();
      return;
    }
    model.claim = { phase: "waiting", amount: amount, hash: outcome.hash };
    render();
    await follow(outcome.hash, amount);
  }

  // ---- the rest ----

  function copy(which, text) {
    if (!text || !navigator.clipboard || typeof navigator.clipboard.writeText !== "function") return;
    navigator.clipboard.writeText(text).then(function () {
      model.copied[which] = true;
      render();
      setTimeout(function () {
        model.copied[which] = false;
        render();
      }, COPIED_MS);
    }, function () {});
  }

  function tick() {
    var phase = K.phaseOf(model.status);
    if (phase !== "closing" && phase !== "veto") return;
    render();
    var deadline = Number(phase === "closing" ? model.status.freezeAt : model.status.vetoEnds) * 1000;
    if (Date.now() >= deadline && Date.now() - lastDeadlineRead >= DEADLINE_REREAD_MS) {
      lastDeadlineRead = Date.now();
      readAll();
    }
  }

  async function boot() {
    var raw;
    try {
      var response = await fetchFn("contracts.json", { cache: "no-cache" });
      if (!response.ok) throw new Error("the page could not load it (" + response.status + ").");
      raw = await response.json();
    } catch (error) {
      model.fatal = "contracts.json: " + messageOf(error);
      render();
      return;
    }
    try {
      var chosen = K.selectEntry(K.validateConfig(raw), window.location.search);
      model.entry = chosen.entry;
      model.foreign = chosen.foreign;
    } catch (error) {
      model.fatal = messageOf(error);
      render();
      return;
    }
    render();
    watchWallet();
    await readAll();
    setInterval(tick, 1000);
  }

  function on(id, run) {
    var el = document.getElementById(id);
    if (!el) return;
    el.addEventListener("click", function (event) {
      event.preventDefault();
      Promise.resolve().then(run).catch(function (error) {
        model.note = messageOf(error);
        render();
      });
    });
  }

  on("head-connect", connect);
  on("connect-main", connect);
  on("reconnect", connect);
  on("check-wallet", checkAgain);
  on("claim", claim);
  on("retry-claim", claim);
  on("reread", readAll);
  on("copy-contract", function () { copy("contract", vm && vm.contract); });
  on("copy-hash", function () { copy("hash", vm && vm.hash); });
  var tickBox = document.getElementById("foreign-ok");
  if (tickBox) {
    tickBox.addEventListener("change", function () {
      model.confirmed = tickBox.checked;
      model.note = "";
      render();
    });
  }

  boot().catch(function (error) {
    model.fatal = messageOf(error);
    render();
  });
})();
