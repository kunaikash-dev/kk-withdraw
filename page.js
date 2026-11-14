/*
 * The withdraw page in the browser. It reads contracts.json, the Klever Wallet extension and every contract of
 * the config, and fills index.html. What to show is decided in core.js (window.KKWithdraw).
 */
(function () {
  "use strict";

  var K = window.KKWithdraw;

  // Inside another page's frame, a page laid over this one could steer its clicks, so it does not run there: it says
  // so, and links to itself to be opened in a tab of its own.
  if (K.isFramed(window)) {
    var refusal = document.createElement("p");
    refusal.textContent = K.FRAMED + " ";
    var own = document.createElement("a");
    own.href = window.location.href;
    own.target = "_blank";
    own.rel = "noopener";
    own.textContent = "Open it in a new tab";
    refusal.appendChild(own);
    document.body.textContent = "";
    document.body.appendChild(refusal);
    return;
  }

  var FETCH_TIMEOUT_MS = 15000;
  var TX_RECHECK_MS = 30000;
  var WALLET_WAIT_MS = 2000;
  var WALLET_POLL_MS = 100;
  var TX_POLL_MS = 2500;
  var TX_WAIT_MS = 120000;
  var COPIED_MS = 1600;
  var DEADLINE_REREAD_MS = 30000;

  // contracts: one { entry, status, sealed, final, claim } per contract the page looks in, in the config's order.
  var model = {
    fatal: null,
    contracts: [],
    selected: 0,
    foreign: false,
    confirmed: false,
    note: "",
    wallet: { present: null, asked: false, address: null },
    copied: { contract: false, hash: false }
  };
  var vm = null;
  var walletTimer = null;
  var reading = null;
  var drawn = {};

  // Every request, to contracts.json, the node or the API, gives up after FETCH_TIMEOUT_MS.
  var fetchFn = K.timedFetch(function (url, init) {
    return window.fetch(url, init);
  }, FETCH_TIMEOUT_MS);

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

  function contractAt(index) {
    return model.contracts[index] || null;
  }

  // A list (the other closed contracts, the selector) is built from its template, and built again only
  // when what it shows changed.
  function drawList(boxId, templateId, rows, fill) {
    var box = document.getElementById(boxId);
    var template = document.getElementById(templateId);
    if (!box || !template) return;
    var key = JSON.stringify(rows);
    if (drawn[boxId] === key) return;
    drawn[boxId] = key;
    while (box.firstChild) box.removeChild(box.firstChild);
    rows.forEach(function (row) {
      var item = template.content.firstElementChild.cloneNode(true);
      fill(item, row);
      box.appendChild(item);
    });
  }

  function fillSub(item, selector, text) {
    var sub = item.querySelector(selector);
    sub.textContent = text;
    sub.hidden = !text;
  }

  // A row of the other closed contracts: a Withdraw button that selects the contract, or a line.
  function fillOther(item, row) {
    item.querySelector('[data-o="name"]').textContent = row.name;
    fillSub(item, '[data-o="sub"]', row.sub);
    var pick = item.querySelector('[data-o="pick"]');
    var text = item.querySelector('[data-o="text"]');
    pick.hidden = !row.can;
    text.hidden = row.can;
    (row.can ? pick : text).textContent = row.label;
    pick.addEventListener("click", function (event) {
      event.preventDefault();
      select(row.index);
    });
  }

  // A tab of the selector. Which tab is selected is set on every render, without building the list again.
  function fillTab(item, row) {
    item.querySelector('[data-t="name"]').textContent = row.name;
    fillSub(item, '[data-t="sub"]', row.sub);
    item.setAttribute("data-index", String(row.index));
    item.addEventListener("click", function (event) {
      event.preventDefault();
      select(row.index);
    });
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
    drawList("others", "other-row", vm.others || [], fillOther);
    drawList("tabs", "tab-row", (vm.tabs || []).map(function (tab) { return { index: tab.index, name: tab.name, sub: tab.sub }; }), fillTab);
    each("#tabs [data-index]", function (el) {
      el.setAttribute("aria-selected", Number(el.getAttribute("data-index")) === vm.selected ? "true" : "false");
    });
    var stateText = document.getElementById("state-text");
    if (stateText) stateText.style.color = vm.stateColor || "";
    var tick = document.getElementById("foreign-ok");
    if (tick) tick.checked = !!model.confirmed;
    // The live region speaks one sentence when the card changes, never the countdown.
    var live = document.getElementById("announce");
    if (live && live.textContent !== (vm.announce || "")) live.textContent = vm.announce || "";
  }

  // ---- reading the contracts ----

  // The final balance of the address in every contract with a sealed list. False when the wallet moved
  // to another address while they were read: the answers are then not used.
  async function readFinals(address) {
    var finals = await K.readFinals(fetchFn, model.contracts, address);
    if (model.wallet.address !== address) return false;
    model.contracts.forEach(function (contract, i) { contract.final = finals[i]; });
    return true;
  }

  async function readFinalOf(contract) {
    var address = model.wallet.address;
    if (!address) return;
    var finals = await K.readFinals(fetchFn, [contract], address);
    if (model.wallet.address === address) contract.final = finals[0];
  }

  // The sealed list is read for the contract the panels show, when it is shown.
  async function ensureSealed(contract, again) {
    if (!contract) return;
    var phase = K.phaseOf(contract.status);
    if (phase !== "veto" && phase !== "sealed") {
      contract.sealed = null;
      return;
    }
    if (contract.sealed && !again) return;
    try {
      contract.sealed = await K.readSealedList(fetchFn, contract.entry);
    } catch (error) {
      contract.sealed = { error: messageOf(error) };
    }
  }

  // After the balances are read: the first contract with a balance to claim, unless the selected one has one.
  function autoSelect() {
    var index = K.pickContract(model.contracts, model.selected);
    if (index !== model.selected) {
      model.selected = index;
      model.copied = { contract: false, hash: false };
    }
  }

  async function readAllNow() {
    var statuses = await K.readStatuses(fetchFn, model.contracts);
    model.contracts.forEach(function (contract, i) {
      contract.status = statuses[i];
      contract.sealed = null;
    });
    render();
    var address = model.wallet.address;
    var jobs = [ensureSealed(contractAt(model.selected), true)];
    if (address) jobs.push(readFinals(address).then(function (fresh) { if (fresh) autoSelect(); }));
    await Promise.all(jobs);
    render();
    await ensureSealed(contractAt(model.selected));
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

  // One contract again, once its countdown has run out.
  async function readOne(contract) {
    var statuses = await K.readStatuses(fetchFn, [contract]);
    contract.status = statuses[0];
    if (contract === contractAt(model.selected)) await ensureSealed(contract, true);
    else contract.sealed = null;
    await readFinalOf(contract);
    render();
  }

  function select(index) {
    var contract = contractAt(index);
    if (!contract) return;
    if (index !== model.selected) {
      model.selected = index;
      model.copied = { contract: false, hash: false };
    }
    render();
    ensureSealed(contract).then(render);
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

  // A new address: what was read or claimed for the old one no longer counts; every contract is read again.
  async function adopt(address) {
    if (address !== model.wallet.address) {
      model.contracts.forEach(function (contract) {
        contract.claim = null;
        contract.final = null;
      });
    }
    model.wallet.address = address;
    render();
    if (await readFinals(address)) autoSelect();
    render();
    await ensureSealed(contractAt(model.selected));
    render();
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
      address = await K.connectWallet(window, contractAt(model.selected).entry);
    } catch (error) {
      model.note = "Klever Wallet did not connect: " + messageOf(error);
      render();
      return;
    }
    await adopt(address);
  }

  function checkAgain() {
    model.note = "";
    model.wallet.asked = false;
    watchWallet();
    render();
  }

  // ---- the claim ----

  function claimOnItsWay() {
    return model.contracts.some(function (contract) { return K.onItsWay(contract.claim); });
  }

  async function settle(contract, hash, amount, at) {
    contract.claim = { phase: "done", amount: amount, hash: hash, at: at };
    await readFinalOf(contract);
    try {
      contract.sealed = await K.readSealedList(fetchFn, contract.entry);
    } catch (error) {
      // The list read before the claim stays on the page.
    }
    render();
  }

  // One look at the transaction. True once the network decided it: settled as done, or failed with its reason.
  async function decided(contract, hash, amount) {
    var record;
    try {
      record = await K.readTransaction(fetchFn, contract.entry, hash);
    } catch (error) {
      record = { status: "pending" };
    }
    if (record.status === "success") {
      await settle(contract, hash, amount, record.at || Date.now());
      return true;
    }
    if (record.status === "failed") {
      contract.claim = { phase: "failed", amount: amount, hash: hash, reason: record.reason };
      await readFinalOf(contract);
      render();
      return true;
    }
    return false;
  }

  // Follows a sent claim for TX_WAIT_MS by the clock. Without a verdict by then, and with finalOf not reading claimed
  // either, the claim is not confirmed yet: the page links the transaction, offers no Try again, and looks again every
  // TX_RECHECK_MS until the network or the contract decides. A claim replaced meanwhile (another address connected)
  // is no longer followed.
  async function follow(contract, hash, amount) {
    var sent = contract.claim;
    var started = Date.now();
    while (Date.now() - started < TX_WAIT_MS) {
      await sleep(TX_POLL_MS);
      if (contract.claim !== sent) return;
      if (await decided(contract, hash, amount)) return;
    }
    if (contract.claim !== sent) return;
    await readFinalOf(contract);
    if (contract.claim !== sent) return;
    if (contract.final && contract.final.claimed) {
      await settle(contract, hash, amount, Date.now());
      return;
    }
    var unconfirmed = { phase: "unconfirmed", amount: amount, hash: hash };
    contract.claim = unconfirmed;
    render();
    for (;;) {
      await sleep(TX_RECHECK_MS);
      if (contract.claim !== unconfirmed) return;
      if (await decided(contract, hash, amount)) return;
      await readFinalOf(contract);
      if (contract.claim !== unconfirmed) return;
      if (contract.final && contract.final.claimed) {
        await settle(contract, hash, amount, Date.now());
        return;
      }
      render();
    }
  }

  // The claim of the contract the big card shows.
  async function claim() {
    var contract = contractAt(vm ? vm.cardIndex : model.selected);
    if (!contract) return;
    var final = contract.final;
    if (!final || final.error || !final.known || final.claimed) return;
    if (claimOnItsWay()) return;
    model.note = "";
    if (model.foreign && !model.confirmed) {
      model.note = K.FOREIGN;
      render();
      return;
    }
    var amount = final.amount;
    contract.claim = { phase: "approve", amount: amount };
    render();
    var outcome = await K.runClaim({
      host: window,
      entry: contract.entry,
      foreign: model.foreign,
      confirmed: model.confirmed,
      address: model.wallet.address,
      fetchFn: fetchFn
    });
    if (outcome.phase === "moved") {
      contract.claim = null;
      model.note = outcome.reason;
      await adopt(outcome.address);
      return;
    }
    if (outcome.phase === "refused") {
      contract.claim = null;
      model.note = outcome.reason;
      render();
      return;
    }
    if (outcome.phase !== "waiting") {
      contract.claim = { phase: outcome.phase, amount: amount, reason: outcome.reason };
      render();
      await readFinalOf(contract);
      render();
      return;
    }
    contract.claim = { phase: "waiting", amount: amount, hash: outcome.hash };
    render();
    await follow(contract, outcome.hash, amount);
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
    if (vm && (vm.state === "closing" || vm.state === "veto")) render();
    var now = Date.now();
    model.contracts.forEach(function (contract) {
      var phase = K.phaseOf(contract.status);
      if (phase !== "closing" && phase !== "veto") return;
      var deadline = Number(phase === "closing" ? contract.status.freezeAt : contract.status.vetoEnds) * 1000;
      if (now >= deadline && now - (contract.deadlineRead || 0) >= DEADLINE_REREAD_MS) {
        contract.deadlineRead = now;
        readOne(contract).catch(function (error) {
          model.note = messageOf(error);
          render();
        });
      }
    });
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
      var chosen = K.selectContracts(K.validateConfig(raw), window.location.search);
      model.contracts = chosen.list.map(function (entry) {
        return { entry: entry, status: null, sealed: null, final: null, claim: null };
      });
      model.selected = chosen.selected;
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
