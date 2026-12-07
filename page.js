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
    refusal.className = "wd-framed";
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

  // The page listens for the wallets' EIP-6963 announcements from load, so one made before its first look counts as well (core.js walletKind).
  K.listenForWallets(window);

  var FETCH_TIMEOUT_MS = 15000;
  var TX_RECHECK_MS = 30000;
  var WALLET_WAIT_MS = 2000;
  // From the press on Withdraw to the wallet's signature: without an answer by then the page offers Try again (core.js runClaim).
  var WALLET_ANSWER_MS = 90000;
  var WALLET_POLL_MS = 100;
  // The public API allows about ten requests a minute per address and endpoint: one look every six seconds stays under.
  var TX_POLL_MS = 6000;
  var RATE_WAITS_MS = [5000, 10000, 20000];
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
    wallet: { present: null, unsupported: false, asked: false, address: null },
    copied: { contract: false, hash: false }
  };
  var vm = null;
  var shownPhone = false;
  var walletTimer = null;
  var reading = null;
  var drawn = {};

  // Every request, to contracts.json, the node or the API, gives up after FETCH_TIMEOUT_MS, the reading of its answer
  // included, and an answer of 429 (too many requests) is asked again after each of RATE_WAITS_MS.
  var fetchFn = K.politeFetch(K.timedFetch(function (url, init) {
    return window.fetch(url, init);
  }, FETCH_TIMEOUT_MS), RATE_WAITS_MS, sleep);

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

  // A list (the other contracts, the selector) is built from its template, and built again only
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

  // A row of the other contracts: a Withdraw button that selects the contract, or a line.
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
    shownPhone = K.isPhoneWidth(window.innerWidth);
    input.phone = shownPhone;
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
    drawList("others-done", "other-row", vm.others || [], fillOther);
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

  // The sealed list is read for the contract the panels show, when it is shown, and the published list checked against it.
  async function ensureSealed(contract, again) {
    if (!contract) return;
    var phase = K.phaseOf(contract.status);
    if (phase !== "veto" && phase !== "sealed") {
      contract.sealed = null;
      contract.listCheck = null;
      return;
    }
    if (contract.sealed && !again) return;
    try {
      contract.sealed = await K.readSealedList(fetchFn, contract.entry);
    } catch (error) {
      contract.sealed = { error: messageOf(error) };
    }
    await checkList(contract);
  }

  // The page's own check of the published list against the sealed hash just read (core.js checkPublishedList). A verdict
  // reached for a seal the page no longer holds is dropped.
  async function checkList(contract) {
    if (!contract.sealed || contract.sealed.error) {
      contract.listCheck = null;
      return;
    }
    var hash = contract.sealed.hash;
    var checking = { state: "checking" };
    contract.listCheck = checking;
    render();
    var result = await K.checkPublishedList(fetchFn, contract.entry, hash);
    // Only the newest check says anything, and only about the seal the page still holds; an overtaken one is dropped.
    if (contract.listCheck !== checking) return;
    contract.listCheck = contract.sealed && contract.sealed.hash === hash ? result : null;
  }

  // The claim button follows the card, the panels the selection (core.js cardIndex): when the card shows another contract
  // than the selected one, that contract's sealed list is read and its published list checked as well.
  function checkShown() {
    var shown = vm ? contractAt(vm.cardIndex) : null;
    if (shown && shown !== contractAt(model.selected)) return ensureSealed(shown).then(render);
    return Promise.resolve();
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
    await checkShown();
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

  // One contract again, once its countdown has run out: one status request. A seal sealed again since (its veto end
  // changed) makes the sealed list and the balance read before stale, so both are read anew; a seal cancelled since
  // drops both and leaves the frozen state, which is read again only on a reload. Otherwise the balance is read only when
  // there is a list it was not read for. A read that fails keeps the status before it, so the next tick tries again.
  async function readOne(contract) {
    var statuses = await K.readStatuses(fetchFn, [contract]);
    var next = K.afterReread(contract.status, statuses[0], contract.final);
    contract.status = next.status;
    if (next.stale) {
      contract.sealed = null;
      contract.final = null;
      contract.listCheck = null;
    }
    if (contract === contractAt(model.selected)) await ensureSealed(contract);
    if (next.readFinal) await readFinalOf(contract);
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
    ensureSealed(contract).then(render).then(checkShown);
  }

  // ---- the wallet ----

  // Is there a wallet at all, whichever it is? Only looked at: every call to a wallet is core.js's.
  function hasWallet() {
    return !!window.kleverWeb;
  }

  // What the page knows of the wallet, from core.js: whether one answers (a window.kleverWeb), and whether it is one this page does not
  // support. Only the Klever Extension and the browser of the Klever Wallet app are supported (core.js walletKind), and any other wallet is
  // asked nothing: not to initialize, not for its address, a balance, a signature or a broadcast.
  function seeWallet() {
    var seen = K.lookAtWallet(window);
    model.wallet.present = seen.present;
    model.wallet.unsupported = seen.unsupported;
    return seen;
  }

  // A wallet this page does not support: nothing is connected, and an address read from an earlier wallet no longer counts.
  function refuseWallet() {
    model.wallet.unsupported = true;
    model.wallet.address = null;
  }

  // The extension may put window.kleverWeb on the page a moment after it loads, so it is looked for a while.
  function watchWallet() {
    if (walletTimer) clearInterval(walletTimer);
    walletTimer = null;
    if (hasWallet()) {
      seeWallet();
      render();
      return;
    }
    model.wallet.present = null;
    model.wallet.unsupported = false;
    var waited = 0;
    walletTimer = setInterval(function () {
      waited += WALLET_POLL_MS;
      if (hasWallet() || waited >= WALLET_WAIT_MS) {
        clearInterval(walletTimer);
        walletTimer = null;
        seeWallet();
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
    await checkShown();
  }

  async function connect() {
    model.note = "";
    model.wallet.asked = true;
    var seen = seeWallet();
    if (!seen.present || seen.unsupported) {
      render();
      return;
    }
    var address;
    try {
      address = await K.connectWallet(window, contractAt(model.selected).entry);
    } catch (error) {
      if (error && error.unsupported) refuseWallet();
      else model.note = "Klever Wallet did not connect: " + messageOf(error);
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

  // "Done, try again" on the not-supported card. What another wallet put on the page stays there until the page is loaded
  // again, so while that wallet is still there the page loads itself again rather than look at the same object; never
  // while a claim is on its way.
  function tryAgainUnsupported() {
    if (!claimOnItsWay() && seeWallet().unsupported) {
      window.location.reload();
      return;
    }
    checkAgain();
  }

  // ---- the claim ----

  function claimOnItsWay() {
    return model.contracts.some(function (contract) { return K.onItsWay(contract.claim); });
  }

  // A new state of a followed claim. A claim that is done or failed reads the balance again, and one that is done also
  // what is still to claim: the rest of the sealed list cannot change.
  async function showClaim(contract, next) {
    contract.claim = next;
    render();
    if (next.phase !== "done" && next.phase !== "failed") return;
    await readFinalOf(contract);
    if (next.phase === "done" && contract.sealed && !contract.sealed.error) {
      try {
        contract.sealed = Object.assign({}, contract.sealed, { still: await K.readStillOwed(fetchFn, contract.entry) });
      } catch (error) {
        // The figure read before the claim stays on the page.
      }
    }
    render();
  }

  // The claim of the contract the big card shows.
  async function claim() {
    var contract = contractAt(vm ? vm.cardIndex : model.selected);
    if (!contract) return;
    var final = contract.final;
    if (!final || final.error || !final.known || final.claimed) return;
    if (claimOnItsWay()) return;
    // The published list of this contract does not match the chain: no claim from this page.
    if (K.listMismatch(contract)) {
      render();
      return;
    }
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
      fetchFn: fetchFn,
      answerMs: WALLET_ANSWER_MS,
      sleep: sleep,
      mayBroadcast: function () { return !K.listMismatch(contract); }
    });
    await settle(contract, amount, outcome);
  }

  // What the outcome of a claim does to the page: runClaim's, or the late answer of a wallet that did not answer in time.
  // A late answer is taken only while the page still holds that unanswered claim (Try again replaces it) and the contract's
  // published list was not found not to match since (the block wins, the owner's decision of 7 Dec 2026); taking it marks
  // the claim on its way in the same turn, so a claim is never sent twice.
  async function settle(contract, amount, outcome) {
    if (outcome.phase === "dropped") return;
    // Approved in the wallet, but the page found meanwhile that it offers no withdrawal from this contract: nothing was sent.
    if (outcome.phase === "withheld") {
      contract.claim = null;
      render();
      return;
    }
    if (outcome.phase === "noanswer") {
      var silent = { phase: "noanswer", amount: amount };
      contract.claim = silent;
      render();
      var late = await K.lateClaim(outcome.late, function (answer) {
        if (contract.claim !== silent) return false;
        if (K.listMismatch(contract)) {
          contract.claim = null;
          render();
          return false;
        }
        contract.claim = answer.phase === "signed" ? { phase: "waiting", amount: amount, hash: null } : silent;
        render();
        return true;
      });
      return settle(contract, amount, late);
    }
    if (outcome.phase === "unsupported") {
      contract.claim = null;
      refuseWallet();
      render();
      return;
    }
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
    await K.followClaim({
      fetchFn: fetchFn,
      entry: contract.entry,
      address: model.wallet.address,
      claim: contract.claim,
      current: function () { return contract.claim; },
      update: function (next) { return showClaim(contract, next); },
      sleep: sleep,
      now: function () { return Date.now(); },
      waitMs: TX_WAIT_MS,
      pollMs: TX_POLL_MS,
      recheckMs: TX_RECHECK_MS
    });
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
        return { entry: entry, status: null, sealed: null, final: null, claim: null, listCheck: null };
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
  on("check-unsupported", tryAgainUnsupported);
  on("claim", claim);
  on("retry-claim", claim);
  on("reread", readAll);
  on("recheck-list", function () { return checkList(contractAt(model.selected)).then(render); });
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

  // The words follow the window: the phone's under 900 px (core.js isPhoneWidth), the desktop's otherwise.
  window.addEventListener("resize", function () {
    if (vm && K.isPhoneWidth(window.innerWidth) !== shownPhone) render();
  });

  boot().catch(function (error) {
    model.fatal = messageOf(error);
    render();
  });
})();
