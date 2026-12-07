/*
 * The withdraw page's logic, without the DOM: the config and the link, the contract's views,
 * the claimFinal call and its fee, and what the page shows in each state.
 * The page loads this file as a plain script (window.KKWithdraw); the tests load it with require.
 * Every host it talks to comes from contracts.json: this file names none.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.KKWithdraw = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
  var GENERATOR = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  var HRP = [3, 3, 3, 0, 11, 12, 22]; // "klv" expanded for the bech32 checksum

  // The contract's states (contract/src/lib.rs, STATE_OPEN to STATE_SEALED).
  var STATE_OPEN = 1n;
  var STATE_CLOSING = 2n;
  var STATE_FROZEN = 3n;
  var STATE_SEALED = 4n;
  // A seal is followed by a veto window of this length (VETO_WINDOW_SECONDS in the contract).
  var VETO_WINDOW_SECONDS = 86400;

  // The claimFinal fee estimate in KLV minor units, the same as the old page's. A wallet needs this
  // plus a fifth, rounded up, to pay in KLV; short of that it pays in the token through the fee pool.
  var CLAIM_FEE_KLV = 12368148n;
  var FEE_MARGIN_PERCENT = 20n;
  var CLAIM_DATA = "Y2xhaW1GaW5hbA=="; // base64 of the text claimFinal

  var FEE_SHORT = "The wallet does not hold enough KLV for the fee, and not enough of the play token to pay it through the fee pool. Nothing was sent.";
  var FOREIGN = "This contract is not in this page's list. Compare its address with the one the casino published, tick the box, and only then withdraw.";
  var MOVED = "The wallet address changed. Check the final balance of this address, then withdraw again.";
  var NO_WALLET = "The Klever Wallet extension is not on this page.";
  var UNSUPPORTED = "This wallet is not supported";
  var NO_HASH = "Klever Wallet gave no transaction hash back, so this page cannot look the transaction up. It keeps checking the contract until your balance shows claimed.";
  var NOT_CONFIRMED = "Sent, but the network has not confirmed it within two minutes. This page keeps checking the contract; you can follow the transaction on KleverScan.";
  var NO_ANSWER = "Klever Wallet gave no answer within 90 seconds, so nothing was sent. If you approve it in the wallet after all, this page goes on with it; otherwise, try again.";
  var FRAMED = "This page does not run inside another page. Open it in a browser tab of its own.";
  var HOLDS_NONE = /does not have asset with id/;

  var NETWORKS = {
    testnet: { chip: "Klever testnet", chipShort: "Testnet", long: "KleverChain testnet" },
    mainnet: { chip: null, chipShort: null, long: "KleverChain mainnet" }
  };

  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  // ---- bech32 addresses ----

  function polymod(values) {
    var checksum = 1;
    for (var i = 0; i < values.length; i++) {
      var top = checksum >>> 25;
      checksum = ((checksum & 0x1ffffff) << 5) ^ values[i];
      for (var g = 0; g < GENERATOR.length; g++) {
        if ((top >>> g) & 1) checksum ^= GENERATOR[g];
      }
      checksum >>>= 0;
    }
    return checksum >>> 0;
  }

  function encodeAddress(bytes) {
    if (!bytes || bytes.length !== 32) throw new Error("an address is 32 bytes");
    var groups = [];
    var acc = 0;
    var bits = 0;
    for (var i = 0; i < bytes.length; i++) {
      acc = ((acc << 8) | bytes[i]) & 0xffff;
      bits += 8;
      while (bits >= 5) {
        bits -= 5;
        groups.push((acc >>> bits) & 31);
      }
    }
    if (bits > 0) groups.push((acc << (5 - bits)) & 31);
    var value = (polymod(HRP.concat(groups).concat([0, 0, 0, 0, 0, 0])) ^ 1) >>> 0;
    var out = "klv1";
    for (var g = 0; g < groups.length; g++) out += CHARSET.charAt(groups[g]);
    for (var c = 0; c < 6; c++) out += CHARSET.charAt((value >>> (5 * (5 - c))) & 31);
    return out;
  }

  function decodeAddress(text) {
    var raw = String(text || "").trim().toLowerCase();
    if (raw.slice(0, 4) !== "klv1") throw new Error("the address does not start with klv1");
    var data = raw.slice(4);
    if (data.length !== 58) throw new Error("the address is not 62 characters");
    var values = [];
    for (var i = 0; i < data.length; i++) {
      var index = CHARSET.indexOf(data.charAt(i));
      if (index < 0) throw new Error("the address has a character bech32 does not use");
      values.push(index);
    }
    if (polymod(HRP.concat(values)) !== 1) throw new Error("the address checksum does not match");
    var payload = values.slice(0, values.length - 6);
    var acc = 0;
    var bits = 0;
    var out = [];
    for (var p = 0; p < payload.length; p++) {
      acc = ((acc << 5) | payload[p]) & 0xfff;
      bits += 5;
      while (bits >= 8) {
        bits -= 8;
        out.push((acc >>> bits) & 255);
      }
    }
    if (bits >= 5 || ((acc << (8 - bits)) & 255) !== 0) throw new Error("the address padding is not zero");
    if (out.length !== 32) throw new Error("the address does not decode to 32 bytes");
    return out;
  }

  function isAddress(text) {
    if (typeof text !== "string") return false;
    try {
      decodeAddress(text);
      return true;
    } catch (error) {
      return false;
    }
  }

  // ---- bytes ----

  function hexOf(bytes) {
    var out = "";
    for (var i = 0; i < bytes.length; i++) out += (bytes[i] < 16 ? "0" : "") + bytes[i].toString(16);
    return out;
  }

  function bytesOfBase64(text) {
    if (!text) return [];
    var binary = atob(text);
    var out = [];
    for (var i = 0; i < binary.length; i++) out.push(binary.charCodeAt(i));
    return out;
  }

  function u64Of(bytes) {
    var n = 0n;
    for (var i = 0; i < bytes.length; i++) n = (n << 8n) + BigInt(bytes[i]);
    return n;
  }

  function flagOf(bytes) {
    return bytes.length > 0 && bytes[bytes.length - 1] !== 0;
  }

  function messageOf(error) {
    return error && error.message ? error.message : String(error);
  }

  // ---- requests and frames ----

  // A fetch that gives up after ms milliseconds, the reading of its body included: a node or API that takes a
  // request and never answers, or sends its headers and then stalls, becomes an error the page can show, with Try
  // again, instead of a page that waits for ever. Its answer is { ok, status, json }, all the page reads.
  function timedFetch(fetchFn, ms) {
    return function (url, init) {
      var controller = new AbortController();
      var timer = setTimeout(function () {
        controller.abort(new Error("no answer within " + ms / 1000 + " seconds"));
      }, ms);
      var stop = function () { clearTimeout(timer); };
      var options = Object.assign({}, init, { signal: controller.signal });
      return Promise.resolve()
        .then(function () { return fetchFn(url, options); })
        .then(function (response) {
          return {
            ok: response.ok,
            status: response.status,
            json: function () {
              return Promise.resolve().then(function () { return response.json(); }).finally(stop);
            }
          };
        }, function (error) {
          stop();
          throw error;
        });
    };
  }

  // Asks again after an answer of 429 (too many requests), after each wait in turn: the public node and API allow
  // about ten requests a minute per address, and a page that waits a moment is better than one that cannot read.
  function politeFetch(fetchFn, waits, sleep) {
    return async function (url, init) {
      for (var i = 0; ; i++) {
        var response = await fetchFn(url, init);
        if (response.status !== 429 || i >= waits.length) return response;
        await sleep(waits[i]);
      }
    };
  }

  // Whether the page runs inside a frame of another page, where a page laid over it could steer the clicks. A top
  // that cannot be compared counts as a frame.
  function isFramed(win) {
    try {
      return win.top !== win.self;
    } catch (error) {
      return true;
    }
  }

  // ---- the config and the link ----

  function isTokenId(text) {
    return typeof text === "string" && /^(KLV|KFI|[A-Z0-9]{3,10}-[A-Z0-9]{4})$/.test(text);
  }

  function configError(text) {
    return new Error("contracts.json: " + text);
  }

  function parseHttps(value, what) {
    if (typeof value !== "string") throw configError(what + " is not a URL");
    var url;
    try {
      url = new URL(value);
    } catch (error) {
      throw configError(what + " is not a URL");
    }
    if (url.protocol !== "https:") throw configError(what + " is not an https URL");
    if (url.username || url.password) throw configError(what + " carries more than a host and a path");
    return url;
  }

  // A base URL: https, a host and maybe a path, no user, query or fragment. Kept without a trailing slash.
  function httpsBase(value, what) {
    var url = parseHttps(value, what);
    if (url.search || url.hash || /[?#]/.test(value)) throw configError(what + " carries more than a host and a path");
    return url.origin + url.pathname.replace(/\/+$/, "");
  }

  function validateConfig(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw configError("the file is not an object");
    if (!raw.networks || typeof raw.networks !== "object" || Array.isArray(raw.networks)) throw configError("networks is missing");
    var networks = {};
    Object.keys(raw.networks).forEach(function (name) {
      if (!Object.prototype.hasOwnProperty.call(NETWORKS, name)) throw configError("network " + name + " is not testnet or mainnet");
      var network = raw.networks[name] || {};
      networks[name] = {
        node: httpsBase(network.node, "networks." + name + ".node"),
        api: httpsBase(network.api, "networks." + name + ".api"),
        explorer: httpsBase(network.explorer, "networks." + name + ".explorer")
      };
    });
    if (!raw.contracts || typeof raw.contracts !== "object" || Array.isArray(raw.contracts)) throw configError("contracts is missing");
    var keys = Object.keys(raw.contracts);
    if (keys.length === 0) throw configError("contracts is empty");
    var contracts = {};
    var names = {};
    keys.forEach(function (key) {
      var where = "contracts." + key;
      var entry = raw.contracts[key];
      if (!entry || typeof entry !== "object") throw configError(where + " is not an object");
      if (!isAddress(key) || key !== key.toLowerCase()) throw configError(where + ": the key is not a Klever address");
      if (entry.contract !== key) throw configError(where + ": contract is not the same address as its key");
      // The name is shown in the list of contracts. The month it closed is optional, for whoever reads the file: the page
      // writes when a contract closes or closed from its freeze time on chain (closeText), never from here.
      var name = typeof entry.name === "string" ? entry.name.trim() : "";
      if (!name || name.length > 40 || /[\u0000-\u001f\u007f]/.test(name)) throw configError(where + ": name is not 1 to 40 characters of text");
      if (Object.prototype.hasOwnProperty.call(names, name)) throw configError(where + ": name " + name + " is used twice");
      names[name] = true;
      var closed = entry.closed === undefined ? null : entry.closed;
      if (closed !== null && (typeof closed !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(closed))) {
        throw configError(where + ": closed is not a year and a month (YYYY-MM)");
      }
      if (typeof entry.network !== "string" || !networks[entry.network]) throw configError(where + ": network " + String(entry.network) + " is not in networks");
      var network = networks[entry.network];
      var token = entry.token && typeof entry.token === "object" ? entry.token : {};
      if (!isTokenId(token.id)) throw configError(where + ": token.id " + String(token.id) + " is not a token id");
      if (typeof token.label !== "string" || !/^[A-Za-z0-9]{1,12}$/.test(token.label)) throw configError(where + ": token.label is not 1 to 12 letters or digits");
      if (typeof entry.precision !== "number" || !Number.isInteger(entry.precision) || entry.precision < 0 || entry.precision > 18) {
        throw configError(where + ": precision is not a whole number from 0 to 18");
      }
      var node = httpsBase(entry.node, where + ".node");
      var api = httpsBase(entry.api, where + ".api");
      if (node !== network.node) throw configError(where + ": node is not the node of network " + entry.network);
      if (api !== network.api) throw configError(where + ": api is not the api of network " + entry.network);
      var site = httpsBase(entry.site, where + ".site");
      var finalBalances = null;
      if (entry.finalBalances !== null && entry.finalBalances !== undefined) {
        finalBalances = parseHttps(entry.finalBalances, where + ".finalBalances").href;
      }
      contracts[key] = {
        name: name,
        closed: closed,
        network: entry.network,
        contract: key,
        token: { id: token.id, label: token.label },
        precision: entry.precision,
        node: node,
        api: api,
        explorer: network.explorer,
        site: site,
        finalBalances: finalBalances
      };
    });
    if (typeof raw["default"] !== "string" || !contracts[raw["default"]]) throw configError("default does not name an entry of contracts");
    // order: the contracts in the order of the file, which is the order the page lists and looks in.
    return { "default": raw["default"], networks: networks, contracts: contracts, order: keys };
  }

  function copyEntry(entry) {
    var out = {};
    Object.keys(entry).forEach(function (key) { out[key] = entry[key]; });
    out.token = { id: entry.token.id, label: entry.token.label };
    return out;
  }

  // Picks the entry from the link. Node and API never come from the link: only from the config's network.
  function selectEntry(config, search) {
    var params = new URLSearchParams(search || "");
    var ignored = ["node", "api"].filter(function (name) { return params.has(name); });
    var asked = (params.get("contract") || "").trim();
    if (!asked) return { entry: copyEntry(config.contracts[config["default"]]), foreign: false, ignored: ignored };
    if (!isAddress(asked)) throw new Error("The contract in the link is not a Klever address.");
    var address = asked.toLowerCase();
    if (config.contracts[address]) return { entry: copyEntry(config.contracts[address]), foreign: false, ignored: ignored };
    var tokenId = (params.get("token") || "").trim();
    var networkName = (params.get("network") || "").trim();
    if (!tokenId || !networkName) {
      throw new Error("This contract is not in this page's list. A link to it must also name its token and its network (token= and network=).");
    }
    if (!isTokenId(tokenId)) throw new Error("The token in the link is not a token id.");
    // Only a network one of the listed contracts uses: a link cannot bring in a contract on a network the casino does
    // not run on, such as mainnet before a mainnet contract is listed.
    var used = [];
    config.order.forEach(function (key) {
      var name = config.contracts[key].network;
      if (used.indexOf(name) < 0) used.push(name);
    });
    if (used.indexOf(networkName) < 0) {
      throw new Error("The network in the link is not one this page's contracts use (" + used.join(" or ") + ").");
    }
    var network = config.networks[networkName];
    return {
      entry: {
        name: shortContract(address),
        closed: null,
        network: networkName,
        contract: address,
        token: { id: tokenId, label: tokenId.split("-")[0] },
        precision: null,
        node: network.node,
        api: network.api,
        explorer: network.explorer,
        site: null,
        finalBalances: null
      },
      foreign: true,
      ignored: ignored
    };
  }

  // The contracts the page looks in, and the one selected at the start. Without a link: every contract of the
  // config, in its order, the default one selected. A link to a contract of the config selects it. A link to a
  // contract outside the config gives that contract alone, under the rules of selectEntry.
  function selectContracts(config, search) {
    var chosen = selectEntry(config, search);
    if (chosen.foreign) return { list: [chosen.entry], selected: 0, foreign: true, ignored: chosen.ignored };
    var list = config.order.map(function (key) { return copyEntry(config.contracts[key]); });
    return { list: list, selected: config.order.indexOf(chosen.entry.contract), foreign: false, ignored: chosen.ignored };
  }

  // ---- the fee ----

  function klvNeeded(feeKlv) {
    return (feeKlv * (100n + FEE_MARGIN_PERCENT) + 99n) / 100n;
  }

  // klever-go kdaFeesPool compute: the KLV fee times fRatioKDA, divided by fRatioKLV, integer division.
  function playFeeUnits(feeKlv, ratioKda, ratioKlv) {
    if (ratioKlv <= 0n || ratioKda <= 0n) throw new Error("the fee pool ratio is not a positive number");
    return (feeKlv * ratioKda) / ratioKlv;
  }

  function claimFeeDecision(klvUnits, playUnits, pool) {
    var needed = klvNeeded(CLAIM_FEE_KLV);
    if (klvUnits >= needed) return { route: "klv" };
    // The same margin covers the pool route. The pool must also hold that much KLV,
    // or the node cannot pay the fee and the transaction fails.
    if (pool && pool.active === true && pool.fRatioKLV > 0n && pool.fRatioKDA > 0n && pool.klvBalance >= needed) {
      if (playUnits >= playFeeUnits(needed, pool.fRatioKDA, pool.fRatioKLV)) return { route: "pool" };
    }
    return { route: "none", message: FEE_SHORT };
  }

  function unitsOf(value, what) {
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) throw new Error(what + " answered " + String(value));
    return BigInt(Math.floor(value));
  }

  async function walletFunds(surface, tokenId) {
    if (typeof surface.getBalance !== "function") throw new Error("This extension has no getBalance.");
    if (typeof surface.getAssetBalance !== "function") throw new Error("This extension has no getAssetBalance.");
    var klv = unitsOf(await surface.getBalance(), "getBalance");
    var play;
    try {
      play = unitsOf(await surface.getAssetBalance(tokenId), "getAssetBalance");
    } catch (error) {
      if (HOLDS_NONE.test(messageOf(error))) play = 0n;
      else throw error;
    }
    return { klv: klv, play: play };
  }

  async function readPool(fetchFn, api, tokenId) {
    var response = await fetchFn(api + "/v1.0/assets/pool/" + encodeURIComponent(tokenId));
    if (!response.ok) throw new Error("the fee pool answered " + response.status);
    var body = await response.json();
    var pool = body && body.data ? body.data.pool : null;
    if (!pool) return { active: false, fRatioKDA: 0n, fRatioKLV: 0n, klvBalance: 0n };
    if (typeof pool.active !== "boolean") throw new Error("the fee pool did not say whether it is active");
    function whole(name) {
      var value = pool[name];
      if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || Math.floor(value) !== value) {
        throw new Error("the fee pool " + name + " is not a whole number");
      }
      return BigInt(value);
    }
    return { active: pool.active, fRatioKDA: whole("fRatioKDA"), fRatioKLV: whole("fRatioKLV"), klvBalance: whole("klvBalance") };
  }

  // ---- which wallet this is ----

  // The page talks to two wallets only: the Klever Extension in a desktop browser, and the browser inside the Klever Wallet app on a phone.
  // It is the play site's rule (src/frontend/wallet.ts walletKind), here in plain JavaScript. Any other wallet that answers as a Klever wallet,
  // because it sets window.kleverWeb too, is refused BEFORE the page asks it anything: to initialize, for its address, for a balance, to
  // sign or to broadcast. Nothing is written on it either, not even the provider. Every road to the wallet (connectWallet, and so runClaim)
  // asks first.
  //
  //   the Klever Extension    kleverWeb.isKlever is true, and at least one mark the extension sets outside kleverWeb in the same injection:
  //                           an EIP-6963 announcement (named "Klever Wallet", or with the rdns "io.klever"), a kleverHub with initialize
  //                           and onAccountChanged, or a buyProvider whose isKlever is true.
  //   the Klever Wallet app   the user agent names the "Klever Browser", and kleverWeb has signMessage and initialize or getWalletAddress.
  //                           Nothing else of the app's object is asked of it.
  //
  // THIS IS NOT A SECURITY MEASURE. A page cannot prove which software made these objects: any extension can set the same fields and announce
  // the same name, and any browser can send any user agent. What protects a claim is the wallet's own screen, which shows the transaction
  // before the player approves it, and the contract, which pays a sealed balance only to its own address. This only keeps the page from
  // talking to wallets it was never built or tested against.
  var KLEVER_APP_BROWSER = "Klever Browser";
  var ANNOUNCED_NAME = "Klever Wallet";
  var ANNOUNCED_RDNS = "io.klever";
  var ANNOUNCE_EVENT = "eip6963:announceProvider";
  var REQUEST_EVENT = "eip6963:requestProvider";

  // What the page heard per host: whether the Klever Extension announced itself there.
  var heardOnHost = new WeakMap();

  // Whether an EIP-6963 announcement is the Klever Extension's: the info in its detail carries the name or the rdns.
  function announcesKlever(event) {
    var info = event && event.detail && event.detail.info;
    return !!info && (info.name === ANNOUNCED_NAME || info.rdns === ANNOUNCED_RDNS);
  }

  // The page's ear for announcements on a host, put up once. A wallet announces itself when it is injected and again at every request, so what
  // was heard stays heard. A host that cannot listen (no addEventListener, as a test's plain object) hears nothing.
  function heardOn(host) {
    var heard = heardOnHost.get(host);
    if (!heard && typeof host.addEventListener === "function") {
      heard = { klever: false };
      heardOnHost.set(host, heard);
      host.addEventListener(ANNOUNCE_EVENT, function (event) {
        if (announcesKlever(event)) heard.klever = true;
      });
    }
    return heard || { klever: false };
  }

  // The page listens from load (page.js calls this first), so an announcement made before its first look counts as well.
  function listenForWallets(host) {
    heardOn(host);
  }

  // Whether the Klever Extension announced itself on this host, after asking every wallet there to announce itself: the extension answers
  // each request at once, inside the dispatch. A host that cannot dispatch gets no answer.
  function announcedAsKlever(host) {
    var heard = heardOn(host);
    if (heard.klever) return true;
    if (typeof host.dispatchEvent === "function") host.dispatchEvent(new Event(REQUEST_EVENT));
    return heard.klever;
  }

  // The marks of the Klever Extension beside kleverWeb other than its announcement: its hub, and its buyProvider.
  function marksBeside(host) {
    var marks = [];
    var hub = host.kleverHub;
    if (hub && typeof hub.initialize === "function" && typeof hub.onAccountChanged === "function") marks.push("kleverHub");
    if (host.buyProvider && host.buyProvider.isKlever === true) marks.push("buyProvider");
    return marks;
  }

  // Which wallet this host carries: "extension" or "app" (the two the page supports), "unsupported" for any other that sets kleverWeb, or
  // "none" without one. detail says what decided it, for an error and a test.
  function walletKind(host) {
    var surface = host && host.kleverWeb;
    if (!surface) return { kind: "none", detail: "no kleverWeb" };
    if (surface.isKlever === true) {
      var marks = marksBeside(host);
      if (marks.length === 0 && announcedAsKlever(host)) marks.push("its announcement");
      if (marks.length > 0) return { kind: "extension", detail: "the Klever Extension (" + marks.join(", ") + ")" };
    }
    var agent = host.navigator && host.navigator.userAgent;
    var appBrowser = typeof agent === "string" && agent.indexOf(KLEVER_APP_BROWSER) >= 0;
    var callable = typeof surface.signMessage === "function" && (typeof surface.initialize === "function" || typeof surface.getWalletAddress === "function");
    if (appBrowser && callable) return { kind: "app", detail: "the browser of the Klever Wallet app" };
    return { kind: "unsupported", detail: "it answers as a Klever wallet but is neither the Klever Extension nor the browser of the Klever Wallet app" };
  }

  // The wallet part of the page's model for this host: whether a wallet answers (a kleverWeb), and whether it is one the page does not support.
  function lookAtWallet(host) {
    var kind = walletKind(host).kind;
    return { present: kind !== "none", unsupported: kind === "unsupported" };
  }

  // ---- the claim ----

  // What buildTransaction gets: claimFinal on the contract, no arguments, no tokens attached.
  function claimCall(options) {
    if (!isAddress(options.contract)) throw new Error("The claim needs a contract address.");
    if (options.route !== "klv" && options.route !== "pool") throw new Error(FEE_SHORT);
    if (options.route === "pool" && !isTokenId(options.tokenId)) throw new Error("The fee pool route needs a token id.");
    return {
      contracts: [{ type: 63, payload: { address: options.contract, scType: 0 } }],
      data: [CLAIM_DATA],
      fee: options.route === "pool" ? [{ kdaFee: options.tokenId }] : []
    };
  }

  // Sets the extension's provider to the entry's node and API, initialises it, and returns its address. A wallet the page does not support
  // (walletKind) is refused first, with an error that says so (unsupported is true on it) and is asked nothing, not even to take the provider.
  async function connectWallet(host, entry) {
    return (await connectSurface(host, entry)).address;
  }

  // connectWallet's work, returning the wallet object it checked with the address: a claim asks that very object and no
  // other. A kleverWeb that replaced it while the page connected was never checked, and is refused as not supported.
  async function connectSurface(host, entry) {
    var surface = host && host.kleverWeb;
    if (!surface) throw new Error(NO_WALLET);
    var identity = walletKind(host);
    if (identity.kind === "unsupported") {
      var refusal = new Error(UNSUPPORTED + ": " + identity.detail + ".");
      refusal.unsupported = true;
      throw refusal;
    }
    surface.provider = { api: entry.api, node: entry.node };
    if (host.kleverHub && typeof host.kleverHub.initialize === "function") await host.kleverHub.initialize();
    else if (typeof surface.initialize === "function") await surface.initialize();
    else throw new Error("This extension has no initialize.");
    if (typeof surface.getWalletAddress !== "function") throw new Error("This extension has no getWalletAddress.");
    var address = await surface.getWalletAddress();
    decodeAddress(address);
    if (host.kleverWeb !== surface) {
      var swapped = new Error(UNSUPPORTED + ": the wallet changed while the page connected.");
      swapped.unsupported = true;
      throw swapped;
    }
    return { address: address, surface: surface };
  }

  // One claim, from the check of the address to the broadcast. The phase it returns:
  // refused (a contract outside the list, not confirmed), moved (the wallet changed address),
  // failed (no fee route, or the node or the wallet refused), cancelled (not signed), waiting (sent), unsupported (the wallet is not one the
  // page supports, and nothing was asked of it), noanswer (no signature within o.answerMs of the start, so nothing was sent).
  // With o.answerMs and o.sleep the wallet has that long from the start to its signature; a broadcast after a signature is
  // never cut off. A noanswer carries late, the outcome the claim reaches after all, for lateClaim. With o.mayBroadcast a
  // signature is sent only when it still says yes at that moment; otherwise the outcome is withheld.
  async function runClaim(o) {
    var prepared = prepareClaim(o);
    var ready = o.answerMs ? await Promise.race([prepared, o.sleep(o.answerMs).then(function () { return null; })]) : await prepared;
    if (ready === null) return { phase: "noanswer", reason: NO_ANSWER, late: prepared };
    if (ready.phase !== "signed") return ready;
    // The page's last word, right before the broadcast: when it found since the press that it offers no withdrawal from
    // this contract (its published list does not match the chain), the approved claim is withheld and nothing is sent.
    if (o.mayBroadcast && !o.mayBroadcast()) return { phase: "withheld" };
    return broadcastClaim(ready.surface, ready.signed);
  }

  // A wallet's late answer after noanswer. take(outcome) is the page's: true when the page still holds the claim that went
  // unanswered, which it then marks on its way in that same call; false when Try again started another claim since, and the
  // answer is dropped, never sent. A late signature is broadcast in the same turn as take, so nothing can come between them.
  async function lateClaim(late, take) {
    var outcome = await late;
    if (!take(outcome)) return { phase: "dropped" };
    return outcome.phase === "signed" ? broadcastClaim(outcome.surface, outcome.signed) : outcome;
  }

  // The claim up to the wallet's signature: an outcome that ends it, or { phase: "signed", surface, signed }.
  async function prepareClaim(o) {
    if (o.foreign && !o.confirmed) return { phase: "refused", reason: FOREIGN };
    var connected;
    try {
      connected = await connectSurface(o.host, o.entry);
    } catch (error) {
      if (error && error.unsupported) return { phase: "unsupported", reason: messageOf(error) };
      return { phase: "failed", reason: messageOf(error) };
    }
    if (connected.address !== o.address) return { phase: "moved", address: connected.address, reason: MOVED };
    // The object that was checked, never window.kleverWeb read again: another wallet may have taken its place since.
    var surface = connected.surface;
    var decision;
    try {
      var funds = await walletFunds(surface, o.entry.token.id);
      var pool = funds.klv >= klvNeeded(CLAIM_FEE_KLV) ? null : await readPool(o.fetchFn, o.entry.api, o.entry.token.id);
      decision = claimFeeDecision(funds.klv, funds.play, pool);
    } catch (error) {
      return { phase: "failed", reason: messageOf(error) };
    }
    if (decision.route === "none") return { phase: "failed", reason: decision.message };
    var call = claimCall({ contract: o.entry.contract, tokenId: o.entry.token.id, route: decision.route });
    var unsigned;
    var signed;
    try {
      unsigned = await surface.buildTransaction.apply(surface, [call.contracts, call.data].concat(call.fee));
    } catch (error) {
      return { phase: "failed", reason: messageOf(error) };
    }
    try {
      signed = await surface.signTransaction(unsigned);
    } catch (error) {
      return { phase: "cancelled", reason: messageOf(error) };
    }
    return { phase: "signed", surface: surface, signed: signed };
  }

  // The broadcast of a signed claim: waiting (sent, with its hash or none), or failed when the node refused it.
  async function broadcastClaim(surface, signed) {
    var answer;
    try {
      answer = await surface.broadcastTransactions([signed]);
    } catch (error) {
      return { phase: "failed", reason: messageOf(error) };
    }
    var hash = answer && answer.data && answer.data.txsHashes && answer.data.txsHashes[0];
    if (typeof hash !== "string" || !/^[0-9a-fA-F]{64}$/.test(hash)) {
      // The node refused it at the broadcast: nothing entered the pool, so a second try is safe.
      var refusal = answer && typeof answer.error === "string" ? answer.error.trim() : "";
      if (refusal) return { phase: "failed", reason: "The network refused the transaction: " + refusal };
      // Neither a hash nor a refusal: the claim may still have been sent. It is followed through finalOf, never retried.
      return { phase: "waiting", hash: null };
    }
    return { phase: "waiting", hash: hash.toLowerCase() };
  }

  // Follows a sent claim until the network or the contract decides it. o carries fetchFn, entry, address, the claim
  // ({ phase: "waiting", amount, hash }), current() (the claim the page holds now for that contract), update(claim)
  // (the page shows a new state; it may return a promise), sleep(ms), now(), and the waits waitMs, pollMs, recheckMs.
  // The API is asked about the transaction every pollMs for waitMs by the clock. Without a verdict by then, and with
  // finalOf not reading claimed either, the claim is not confirmed yet: no Try again, and the API and finalOf are asked
  // again every recheckMs until one of them decides. A claim without a hash is not confirmed yet from the start, and
  // finalOf alone decides it. Following stops as soon as the page holds another claim (another address connected), so
  // o.claim must be the very object o.current() returns while that claim is the page's.
  async function followClaim(o) {
    var amount = o.claim.amount;
    var hash = o.claim.hash || null;
    var followed = o.claim;
    function stale() {
      return o.current() !== followed;
    }
    function done(at) {
      return { phase: "done", amount: amount, hash: hash, at: at };
    }
    async function verdict() {
      if (!hash) return null;
      var record;
      try {
        record = await readTransaction(o.fetchFn, o.entry, hash);
      } catch (error) {
        record = { status: "pending" };
      }
      if (record.status === "success") return done(record.at || o.now());
      if (record.status === "failed") return { phase: "failed", amount: amount, hash: hash, reason: record.reason };
      return null;
    }
    async function claimedOnChain() {
      try {
        return (await readFinal(o.fetchFn, o.entry, o.address)).claimed === true;
      } catch (error) {
        return false;
      }
    }
    // Shows a verdict, unless the claim was replaced while it was asked for. True when following is over.
    async function decided(next) {
      if (stale()) return true;
      if (!next) return false;
      await o.update(next);
      return true;
    }
    if (hash) {
      var started = o.now();
      while (o.now() - started < o.waitMs) {
        await o.sleep(o.pollMs);
        if (await decided(await verdict())) return;
      }
    }
    // The contract's own record decides next: claimed, or not confirmed yet. The check that the claim was not replaced
    // and the update follow the read with no wait between them.
    var claimed = await claimedOnChain();
    if (stale()) return;
    if (claimed) return o.update(done(o.now()));
    followed = { phase: "unconfirmed", amount: amount, hash: hash };
    await o.update(followed);
    for (;;) {
      await o.sleep(o.recheckMs);
      if (await decided(await verdict())) return;
      claimed = await claimedOnChain();
      if (stale()) return;
      if (claimed) return o.update(done(o.now()));
    }
  }

  // ---- reads from the node and the API ----

  async function vmQuery(fetchFn, node, contract, func, args) {
    var response = await fetchFn(node + "/vm/query", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ScAddress: contract, FuncName: func, Args: args || [] })
    });
    var body = null;
    var unread = null;
    try {
      body = await response.json();
    } catch (error) {
      unread = messageOf(error);
    }
    var data = body && body.data && body.data.data ? body.data.data : (body && body.data ? body.data : body);
    if (!data || data.returnCode !== "Ok") {
      // A body that could not be read says why only when the answer itself was a success (a stall, not a 429 page).
      var reason = (data && (data.returnMessage || data.returnCode)) || (body && body.error) || (response.ok && unread) || ("the node answered " + response.status);
      throw new Error(func + ": " + reason);
    }
    if (!Array.isArray(data.returnData)) throw new Error(func + ": the node returned no returnData");
    return data.returnData.map(bytesOfBase64);
  }

  async function readStatus(fetchFn, entry) {
    var rows = await vmQuery(fetchFn, entry.node, entry.contract, "status", []);
    if (rows.length < 5) throw new Error("status: the node returned " + rows.length + " values, not 5");
    var values = rows.map(u64Of);
    return { state: values[0], freezeAt: values[1], vetoEnds: values[2], paused: values[3] === 1n, protocol: values[4] };
  }

  async function readFinal(fetchFn, entry, address) {
    var rows = await vmQuery(fetchFn, entry.node, entry.contract, "finalOf", [hexOf(decodeAddress(address))]);
    return { known: flagOf(rows[0] || []), amount: u64Of(rows[1] || []), claimed: flagOf(rows[2] || []) };
  }

  // The sealed list: its count and total (fixed by the seal), what is still owed, and the sealed hash.
  async function readSealedList(fetchFn, entry) {
    var names = ["pendingCount", "pendingTotal", "stillOwed", "sealedHash"];
    var rows = await Promise.all(names.map(function (name) { return vmQuery(fetchFn, entry.node, entry.contract, name, []); }));
    var hash = hexOf(rows[3][0] || []);
    if (hash.length !== 64) throw new Error("sealedHash: the node returned " + hash.length / 2 + " bytes, not 32");
    return { count: u64Of(rows[0][0] || []), total: u64Of(rows[1][0] || []), still: u64Of(rows[2][0] || []), hash: hash };
  }

  // What is still to claim, read alone after a claim: the other three views of the sealed list cannot change.
  async function readStillOwed(fetchFn, entry) {
    var rows = await vmQuery(fetchFn, entry.node, entry.contract, "stillOwed", []);
    // An answer without a value is no figure: the page keeps the one it read before rather than show 0.
    if (rows.length < 1) throw new Error("stillOwed: the node returned no value");
    return u64Of(rows[0]);
  }

  async function readTransaction(fetchFn, entry, hash) {
    var response = await fetchFn(entry.api + "/v1.0/transaction/" + hash + "?withResults=true");
    if (!response.ok) return { status: "pending" };
    var body = null;
    try {
      body = await response.json();
    } catch (error) {
      return { status: "pending" };
    }
    var data = body && body.data ? body.data : null;
    var record = data && data.transaction ? data.transaction : data;
    if (!record || typeof record !== "object") return { status: "pending" };
    if (record.status === "success") {
      var seconds = record.timestamp;
      var at = typeof seconds === "number" && Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : null;
      return { status: "success", at: at };
    }
    if (record.status === "fail" || record.status === "failed") {
      var code = typeof record.resultCode === "string" && record.resultCode ? " (" + record.resultCode + ")" : "";
      return { status: "failed", reason: "The network refused the transaction" + code + "." };
    }
    return { status: "pending" };
  }

  async function readPrecision(fetchFn, entry) {
    var response = await fetchFn(entry.api + "/v1.0/assets/" + encodeURIComponent(entry.token.id));
    if (!response.ok) throw new Error("the token " + entry.token.id + ": the API answered " + response.status);
    var body = await response.json();
    var asset = body && body.data ? body.data.asset : null;
    var precision = asset ? asset.precision : undefined;
    if (typeof precision !== "number" || !Number.isInteger(precision) || precision < 0 || precision > 18) {
      throw new Error("the token " + entry.token.id + ": the API gave no precision");
    }
    return precision;
  }

  // The status of every contract, each at its own node, side by side. A failure is that contract's own
  // ({ error }). A token whose precision is not in the config (a contract from the link) has it read from
  // the API first, into its entry.
  function readStatuses(fetchFn, contracts) {
    return Promise.all(contracts.map(async function (contract) {
      try {
        if (contract.entry.precision === null) contract.entry.precision = await readPrecision(fetchFn, contract.entry);
        return await readStatus(fetchFn, contract.entry);
      } catch (error) {
        return { error: messageOf(error) };
      }
    }));
  }

  // The address's final balance in every contract that has a sealed list (in its 24-hour check, or sealed),
  // each at its own node, side by side. null for a contract without a list yet or whose status is not known.
  function readFinals(fetchFn, contracts, address) {
    return Promise.all(contracts.map(async function (contract) {
      var phase = phaseOf(contract.status);
      if (phase !== "veto" && phase !== "sealed") return null;
      try {
        return await readFinal(fetchFn, contract.entry, address);
      } catch (error) {
        return { error: messageOf(error) };
      }
    }));
  }

  // ---- the published list of final balances ----

  // The list the signers seal is published as final-balances/<contract>.json: A8's balances, unchanged and in order.
  var SEAL_PAGE = 16; // entries per page of the sealed hash (SEAL_PAGE in the contract)
  var EMPTY_LIST_HASH = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"; // SHA-256 of no bytes
  var U64_MAX = (1n << 64n) - 1n;

  // The published list, entry by entry, in its order: a JSON array of { address, amount }, the address a Klever address,
  // the amount a decimal string of minor units that fits 8 bytes, no address twice. Returns [{ bytes, amount }], or
  // throws why the list is not one the seal can hash.
  function parseFinalList(list) {
    if (!Array.isArray(list)) throw new Error("the list is not a JSON array");
    var seen = {};
    return list.map(function (item, i) {
      var where = "entry " + (i + 1);
      if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error(where + " is not an object");
      if (typeof item.address !== "string") throw new Error(where + " has no address");
      var bytes;
      try {
        bytes = decodeAddress(item.address);
      } catch (error) {
        throw new Error(where + ": " + messageOf(error));
      }
      if (typeof item.amount !== "string" || !/^[0-9]+$/.test(item.amount)) throw new Error(where + " has no amount as a decimal string");
      var amount = BigInt(item.amount);
      if (amount > U64_MAX) throw new Error(where + ": the amount does not fit 8 bytes");
      var key = hexOf(bytes);
      if (seen[key]) throw new Error(where + ": the address is in the list twice");
      seen[key] = true;
      return { bytes: bytes, amount: amount };
    });
  }

  async function sha256(bytes) {
    return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(bytes))));
  }

  // The hash the contract seals over the list, in the list's order (the contract's advance_pending_hash, and sealHash in
  // the play site's repository, src/chain/protocol6/hash.ts): pages of 16 entries, each entry the 32 address bytes and
  // the amount as 8 bytes big-endian; the running hash starts as 32 zero bytes and becomes SHA-256 of itself followed by
  // the SHA-256 of the page. An empty list hashes to SHA-256 of no bytes. Lowercase hex.
  async function listHash(entries) {
    if (entries.length === 0) return EMPTY_LIST_HASH;
    var running = new Array(32).fill(0);
    for (var start = 0; start < entries.length; start += SEAL_PAGE) {
      var page = [];
      entries.slice(start, start + SEAL_PAGE).forEach(function (entry) {
        page = page.concat(entry.bytes);
        for (var shift = 56n; shift >= 0n; shift -= 8n) page.push(Number((entry.amount >> shift) & 255n));
      });
      running = await sha256(running.concat(await sha256(page)));
    }
    return hexOf(running);
  }

  // The published list checked against the chain (from the seal on): the entry's finalBalances fetched, hashed as the
  // contract does, and compared with the sealed hash. { state, hash, reason }, the state one of
  //   verified     it hashes to the sealed hash
  //   mismatch     it hashes to another hash, or it is no list of final balances (not JSON, or the wrong format)
  //   unchecked    it is missing or could not be fetched or read: "Not checked yet", and it can be checked again
  //   unpublished  contracts.json names no list for the contract: nothing to check
  async function checkPublishedList(fetchFn, entry, sealedHash) {
    if (!entry.finalBalances) return { state: "unpublished" };
    var response;
    try {
      response = await fetchFn(entry.finalBalances, { cache: "no-cache" });
    } catch (error) {
      return { state: "unchecked", reason: "the published list could not be fetched: " + messageOf(error) };
    }
    if (!response.ok) return { state: "unchecked", reason: "the published list answered " + response.status };
    var list;
    try {
      list = await response.json();
    } catch (error) {
      // A body that is no JSON is a wrong file; a body that stalled or broke off says nothing about the list.
      if (error && error.name === "SyntaxError") return { state: "mismatch", reason: "The published list is not JSON." };
      return { state: "unchecked", reason: "the published list could not be read: " + messageOf(error) };
    }
    var entries;
    try {
      entries = parseFinalList(list);
    } catch (error) {
      return { state: "mismatch", reason: "The published list is not a list of final balances: " + messageOf(error) + "." };
    }
    var hash = await listHash(entries);
    if (hash === sealedHash) return { state: "verified", hash: hash };
    return { state: "mismatch", hash: hash, reason: "The published list hashes to " + shortHash(hash) + ", and the contract sealed " + shortHash(sealedHash) + "." };
  }

  // The published list of the contract does not match the chain: this page offers no withdrawal from it.
  function listMismatch(contract) {
    return !!contract && !!contract.listCheck && contract.listCheck.state === "mismatch";
  }

  // ---- writing numbers and dates ----

  function formatUnits(units, precision) {
    var value = BigInt(units);
    if (value < 0n) throw new Error("an amount cannot be negative");
    if (!Number.isInteger(precision) || precision < 0) throw new Error("the precision is not a whole number");
    var digits = value.toString();
    var whole = digits;
    var fraction = "";
    if (precision > 0) {
      while (digits.length < precision + 1) digits = "0" + digits;
      whole = digits.slice(0, digits.length - precision);
      fraction = digits.slice(digits.length - precision);
    }
    whole = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    return precision > 0 ? whole + "." + fraction : whole;
  }

  function pad2(n) {
    return (n < 10 ? "0" : "") + n;
  }

  function formatUtc(ms) {
    var d = new Date(ms);
    return d.getUTCDate() + " " + MONTHS[d.getUTCMonth()] + " " + d.getUTCFullYear() + ", " + pad2(d.getUTCHours()) + ":" + pad2(d.getUTCMinutes()) + " UTC";
  }

  function formatLeft(ms) {
    if (!(ms > 0)) ms = 0;
    var day = 86400000;
    var hour = 3600000;
    var days = Math.floor(ms / day);
    var rest = ms - days * day;
    var hours = Math.floor(rest / hour);
    var minutes = Math.floor((rest % hour) / 60000);
    var secs = Math.floor((rest % 60000) / 1000);
    return (days ? days + " d " : "") + pad2(hours) + ":" + pad2(minutes) + ":" + pad2(secs);
  }

  function shortPlayer(address) {
    return address.slice(0, 7) + "…" + address.slice(-4);
  }

  function shortContract(address) {
    return address.slice(0, 8) + "…" + address.slice(-4);
  }

  function shortHash(hex) {
    return hex.slice(0, 6) + "…" + hex.slice(-6);
  }

  // A whole address in groups of four characters, so a player can compare it, character by character, with the
  // address the casino published.
  function groupedAddress(address) {
    return String(address).replace(/(.{4})(?=.)/g, "$1 ");
  }

  // The line under a contract's name in the selector and in the rows of the other contracts: when it closes or closed,
  // from the contract's own freeze time on chain (status freezeAt, which stays set from the close on), in UTC. Open, or
  // a status not read or not readable: no line. contracts.json's "closed" is never shown, so where it differs the chain wins.
  function closeText(status) {
    var phase = phaseOf(status);
    if (phase === "open" || phase === "unknown" || !(status.freezeAt > 0n)) return "";
    var at = new Date(Number(status.freezeAt) * 1000);
    var month = MONTHS[at.getUTCMonth()] + " " + at.getUTCFullYear();
    return phase === "closing" ? "closes " + at.getUTCDate() + " " + month : "closed " + month;
  }

  // ---- the words of the wallet cards ----

  // A window narrower than this is a phone: the play site's own rule for its phone screens (web/src/lib/boot.ts, the lobby's width < 900).
  var PHONE_BELOW_PX = 900;

  function isPhoneWidth(width) {
    return typeof width === "number" && width < PHONE_BELOW_PX;
  }

  // The words of the connect, no-wallet and not-supported cards: the play site's connect plates of canvas v274 (LoginDesktop.dc.html and
  // LoginMobile.dc.html, the values of kkBaseVals, copied as they are; the plates write the apostrophe as ’). The app's words are for a
  // phone, the extension's for the rest. No sentence needed fitting to this page: each says what is true here, that KunaiKash connects only
  // with Klever and that nothing was signed.
  var WALLET_WORDS = {
    phone: {
      walletName: "Klever Wallet app",
      bestTitle: "Works best in the Klever Wallet app",
      bestLine: "Open KunaiKash in the app’s Browser tab. Other wallets are not supported.",
      noWalletTitle: "Open KunaiKash in the Klever Wallet app",
      getText: "Get the Klever Wallet app",
      otherLine: "This browser has a wallet, but it is not the Klever Wallet app. KunaiKash connects only with Klever, so signing, deposits and withdrawals work as they should. Nothing was signed.",
      otherStep1: "Open the Klever Wallet app and go to its Browser tab.",
      otherStep2: "Open this site there and tap Connect wallet."
    },
    desktop: {
      walletName: "Klever Extension",
      bestTitle: "Works best with the Klever Extension",
      bestLine: "KunaiKash connects only with the Klever Extension. Other wallet extensions are not supported.",
      noWalletTitle: "We can’t find the Klever Extension",
      getText: "Get the Klever Extension",
      otherLine: "Another wallet extension answered in this browser, not the Klever Extension. KunaiKash connects only with the Klever Extension, so signing, deposits and withdrawals work as they should. Nothing was signed.",
      otherStep1: "Switch the other wallet extension off for this site, or use a browser profile without it.",
      otherStep2: "Install or unlock the Klever Extension, then try again."
    }
  };

  function walletWords(phone) {
    var words = Object.assign({}, WALLET_WORDS[phone ? "phone" : "desktop"]);
    words.connectLabel = "Connect " + words.walletName;
    return words;
  }

  // ---- what the page shows ----

  // The status to keep after a re-read: the new one, unless it failed and an earlier one was read, so a countdown that
  // ran out is read again at the next tick instead of turning into an error.
  function keptStatus(previous, fresh) {
    return fresh && fresh.error && previous && !previous.error ? previous : fresh;
  }

  // What a re-read at a deadline means for what the page holds: the status to keep (a failed read keeps the one before
  // it); whether the sealed list and the balance read before belong to another seal (a cancelled seal sets the veto end
  // to 0 and every new seal sets a new one, so after a seal a changed veto end makes both stale); and whether the
  // balance is to be read (there is a list, and the balance was not read for it or its read failed).
  function afterReread(previous, fresh, final) {
    var status = keptStatus(previous, fresh);
    var known = !!previous && !previous.error && !!status && !status.error;
    var stale = known && previous.vetoEnds > 0n && status.vetoEnds !== previous.vetoEnds;
    var phase = phaseOf(status);
    var listed = phase === "veto" || phase === "sealed";
    return { status: status, stale: stale, readFinal: listed && (stale || !final || !!final.error) };
  }

  function phaseOf(status) {
    if (!status || status.error || typeof status.state !== "bigint") return "unknown";
    if (status.state === STATE_SEALED) return "sealed";
    if (status.state === STATE_FROZEN) return status.vetoEnds > 0n ? "veto" : "frozen";
    if (status.state === STATE_CLOSING) return "closing";
    if (status.state === STATE_OPEN) return "open";
    return "unknown";
  }

  // A claim that has not ended yet: approving in the wallet, waiting for the network, or sent and not confirmed
  // yet. While one is on its way the page shows it and offers no second claim.
  function onItsWay(claim) {
    return !!claim && (claim.phase === "approve" || claim.phase === "waiting" || claim.phase === "unconfirmed");
  }

  // The state of the page, one of: loading, unreadable, open, closing, frozen, veto,
  // nowallet, unsupported, connect, balance, blocked (a balance whose published list does not match the chain), pending,
  // done, none, error (cancelled), failed and noanswer (no answer from the wallet within its time, nothing sent).
  // nowallet and unsupported are the two states of a wallet the page cannot use: none answers, or one answers that is neither the Klever
  // Extension nor the browser of the Klever Wallet app (wallet.unsupported, set from walletKind). Both show once the contract is sealed, and
  // in any other phase once a connect was asked for.
  function chooseState(s) {
    if (!s.status) return "loading";
    var phase = phaseOf(s.status);
    if (phase === "unknown") return "unreadable";
    var wallet = s.wallet || { present: null, asked: false, address: null };
    if (wallet.asked && wallet.present === false) return "nowallet";
    if (wallet.asked && wallet.unsupported) return "unsupported";
    if (phase !== "sealed") return phase;
    var claim = s.claim;
    if (onItsWay(claim)) return "pending";
    if (claim && claim.phase === "done") return "done";
    if (wallet.present === false) return "nowallet";
    if (wallet.unsupported) return "unsupported";
    if (!wallet.address) return "connect";
    if (!s.final) return "loading";
    if (s.final.error) return "unreadable";
    var owed = s.final.known && !s.final.claimed && s.final.amount > 0n;
    if (!owed) return "none";
    // The published list does not match the chain: the balance is shown, with no claim and no Try again.
    if (s.listCheck && s.listCheck.state === "mismatch") return "blocked";
    if (claim && claim.phase === "noanswer") return "noanswer";
    if (claim && claim.phase === "cancelled") return "error";
    if (claim && claim.phase === "failed") return "failed";
    return "balance";
  }

  var CARD_OF = {
    loading: "loading", unreadable: "unreadable",
    open: "notyet", closing: "notyet", frozen: "notyet", veto: "notyet",
    nowallet: "nowallet", unsupported: "unsupported", connect: "connect", balance: "balance", blocked: "balance", pending: "pending",
    done: "done", none: "none", error: "error", failed: "error", noanswer: "error"
  };

  // The title and the line of the card for a claim that did not go through, per state.
  var NOT_WITHDRAWN = {
    failed: ["The network did not take it", "The transaction did not go through, for example because the wallet had too little KLV for the fee. Add a little KLV and try again."],
    noanswer: ["Klever Wallet did not answer", NO_ANSWER],
    error: ["You did not approve it", "The withdrawal was cancelled in Klever Wallet. Nothing was sent."]
  };

  var STATE_TEXT = {
    sealed: ["Sealed · claims open", "#5fd39c"],
    veto: ["Sealed, 24-hour check", "#8ea2ff"],
    frozen: ["Frozen", "#8ea2ff"],
    closing: ["Closing", "#fbbf24"],
    open: ["Open", "#fbbf24"]
  };

  function notYet(phase, status, now, freezeText, entry) {
    var site = entry.site ? entry.site + "/withdraw" : null;
    // A pause stops the contract's withdrawals, so a paused casino's site cannot pay out: no link to it.
    var paused = !!status && status.paused === true;
    if (phase === "open" && paused) {
      return {
        nyCap: "KunaiKash is paused", nyTitle: "Withdrawals are paused",
        nyLine: "The casino's contract is paused, so its site cannot pay out right now. Your balance stays where it is: withdraw on the casino site once the pause is lifted.",
        nyHasClock: false, nyClockLabel: "", nyClock: "", nyHasSite: false, siteHref: null
      };
    }
    if (phase === "closing" && paused) {
      return {
        nyCap: "KunaiKash is closing", nyTitle: "Withdrawals are paused",
        nyLine: "The casino's contract is paused, so its site cannot pay out right now; if the pause is lifted before " + freezeText + ", it pays out again until then. Whatever is in the casino at that moment becomes your final balance; after it is sealed on chain you claim it here.",
        nyHasClock: true, nyClockLabel: "Final balances are set in", nyClock: formatLeft(Number(status.freezeAt) * 1000 - now),
        nyHasSite: false, siteHref: null
      };
    }
    if (phase === "open") {
      return {
        nyCap: "KunaiKash is open", nyTitle: "Withdraw on the casino site",
        nyLine: "The casino is open, so its site pays out as usual. This page is for after a close: once the final balances are sealed on chain, you claim yours here.",
        nyHasClock: false, nyClockLabel: "", nyClock: "", nyHasSite: !!site, siteHref: site
      };
    }
    if (phase === "closing") {
      return {
        nyCap: "KunaiKash is closing", nyTitle: "Withdraw on the casino site until " + freezeText,
        nyLine: "Until then the casino site pays out as usual, and that is the quickest way. Whatever is left in the casino at that moment becomes your final balance; after it is sealed on chain you claim it here.",
        nyHasClock: true, nyClockLabel: "Site withdrawals stop in", nyClock: formatLeft(Number(status.freezeAt) * 1000 - now),
        nyHasSite: !!site, siteHref: site
      };
    }
    if (phase === "frozen") {
      return {
        nyCap: "KunaiKash is closed", nyTitle: "Final balances are being sealed",
        nyLine: "Withdrawals through the site stopped on " + freezeText + ". Your balance at that moment is written on chain and sealed. Come back here once the seal has passed its 24-hour check.",
        nyHasClock: true, nyClockLabel: "Stopped", nyClock: freezeText, nyHasSite: false, siteHref: null
      };
    }
    if (phase === "veto") {
      var ends = Number(status.vetoEnds) * 1000;
      return {
        nyCap: "Final balances sealed", nyTitle: "Claims open on " + formatUtc(ends),
        nyLine: "The final balances are sealed on chain. A 24-hour check comes first, in which the casino’s signers can only stop the seal to correct it, never move money. Then you withdraw here.",
        nyHasClock: true, nyClockLabel: "Claims open in", nyClock: formatLeft(ends - now), nyHasSite: false, siteHref: null
      };
    }
    return { nyHasClock: false, nyHasSite: false, siteHref: null };
  }

  // The contract's state as the panel and the list of contracts write it, with a pause before the close.
  function stateTextOf(contract) {
    var phase = phaseOf(contract.status);
    var paused = !!contract.status && contract.status.paused === true;
    if (paused && phase === "open") return ["Paused", "#fbbf24"];
    if (paused && phase === "closing") return ["Closing, paused", "#fbbf24"];
    return STATE_TEXT[phase] || null;
  }

  function holds(final) {
    return !!final && !final.error && final.known === true && final.claimed !== true && typeof final.amount === "bigint" && final.amount > 0n;
  }

  // The page's own claim in the contract went through. Its balance then counts as nothing, also while the balance read
  // before the claim has not been read again.
  function paidOut(contract) {
    return !!contract.claim && contract.claim.phase === "done";
  }

  // A balance to claim now: the contract is sealed and the address holds a balance there that was not claimed.
  function claimable(contract) {
    return phaseOf(contract.status) === "sealed" && holds(contract.final);
  }

  // The contract holds nothing more for the address, as far as the page can tell: its sealed list was read and holds
  // nothing for it, or the page's claim there went through. A contract without a sealed list yet (open, closing, frozen),
  // or not read or not readable, may still hold something.
  function settledEmpty(contract) {
    if (paidOut(contract)) return true;
    var phase = phaseOf(contract.status);
    return (phase === "veto" || phase === "sealed") && !!contract.final && !contract.final.error && !holds(contract.final);
  }

  function firstIndex(list, test) {
    for (var i = 0; i < list.length; i++) if (test(list[i], i)) return i;
    return -1;
  }

  // After connecting: the contract to select. A selected contract with a balance to claim stays selected
  // (the link's choice); otherwise the first one, in the config's order, with a balance to claim; then the
  // first whose balance waits for its 24-hour check; with no balance anywhere the selection stays.
  function pickContract(contracts, selected) {
    var current = contracts[selected];
    if (current && claimable(current)) return selected;
    var index = firstIndex(contracts, claimable);
    if (index >= 0) return index;
    if (current && holds(current.final)) return selected;
    index = firstIndex(contracts, function (contract) { return holds(contract.final); });
    return index >= 0 ? index : selected;
  }

  // The contract the big card shows. A claim on its way keeps the card on its contract. Otherwise it is the
  // selected one, unless that one is sealed and holds nothing for the connected address: then the card goes
  // to a contract with a balance, or to one still being read or that could not be read, so "Nothing to
  // claim" is only said once every contract was read and none holds a balance.
  function cardIndex(s) {
    var list = s.contracts;
    var selected = s.selected;
    var flying = firstIndex(list, function (contract) { return onItsWay(contract.claim); });
    if (flying >= 0) return flying;
    var current = list[selected];
    if (!s.wallet || !s.wallet.address) return selected;
    if (phaseOf(current.status) !== "sealed") return selected;
    if (!current.final || current.final.error || holds(current.final)) return selected;
    if (current.claim && current.claim.phase === "done") return selected;
    var index = firstIndex(list, claimable);
    if (index < 0) index = firstIndex(list, function (contract) { return holds(contract.final); });
    if (index < 0) {
      index = firstIndex(list, function (contract) {
        var phase = phaseOf(contract.status);
        return phase === "unknown" || ((phase === "veto" || phase === "sealed") && (!contract.final || !!contract.final.error));
      });
    }
    return index >= 0 ? index : selected;
  }

  // A row of "In the other contracts": a Withdraw button with the amount where the address holds a
  // balance (it selects that contract); otherwise a line: nothing to claim, the state of a contract without a
  // sealed list yet, or that it is still being read or could not be read.
  function otherRow(contract, index) {
    var entry = contract.entry;
    var row = { index: index, name: entry.name, sub: closeText(contract.status), can: false, label: "" };
    var phase = phaseOf(contract.status);
    if (paidOut(contract)) {
      row.label = "Nothing to claim";
    } else if (holds(contract.final) && listMismatch(contract)) {
      // No Withdraw button for a contract whose published list does not match the chain.
      row.label = "List does not match";
    } else if (holds(contract.final) && entry.precision !== null) {
      row.can = true;
      row.label = "Withdraw " + formatUnits(contract.final.amount, entry.precision) + " " + entry.token.label;
    } else if (holds(contract.final)) {
      // A balance whose token precision is still being read cannot be written yet.
      row.label = "Reading";
    } else if (phase === "unknown") {
      row.label = contract.status ? "Not readable" : "Reading";
    } else if (phase === "open" || phase === "closing" || phase === "frozen") {
      row.label = stateTextOf(contract)[0];
    } else if (!contract.final) {
      row.label = "Reading";
    } else if (contract.final.error) {
      row.label = "Not readable";
    } else {
      row.label = "Nothing to claim";
    }
    return row;
  }

  // What the big card shows, for the contract it shows.
  function cardModel(contract, s) {
    var entry = contract.entry;
    var network = NETWORKS[entry.network];
    var state = chooseState({ status: contract.status, wallet: s.wallet, claim: contract.claim, final: contract.final, listCheck: contract.listCheck });
    var phase = phaseOf(contract.status);
    var status = phase === "unknown" ? null : contract.status;
    var precision = entry.precision;
    var label = entry.token.label;
    var address = s.wallet && s.wallet.address ? s.wallet.address : null;
    var claim = contract.claim || null;
    var vm = {
      state: state,
      card: CARD_OF[state],
      hasEntry: true,
      netChip: !!network.chip,
      netChipLong: network.chip || "",
      netChipShort: network.chipShort || "",
      token: label,
      tokenId: entry.token.id,
      showAddr: !!address && state !== "nowallet" && state !== "unsupported",
      addrShort: address ? shortPlayer(address) : "",
      avatar: address ? address.slice(-2) : "",
      foreign: !!s.foreign,
      confirmed: !!s.confirmed,
      note: s.note || ""
    };
    Object.assign(vm, walletWords(!!s.phone));
    vm.showConnect = !vm.showAddr && state !== "nowallet" && state !== "unsupported";

    var freezeText = status && status.freezeAt > 0n ? formatUtc(Number(status.freezeAt) * 1000) : "";
    vm.sealText = status && status.vetoEnds > 0n ? formatUtc((Number(status.vetoEnds) - VETO_WINDOW_SECONDS) * 1000) : "";

    var amount = claim && typeof claim.amount === "bigint" ? claim.amount : (contract.final && !contract.final.error ? contract.final.amount : null);
    var amountText = amount !== null && precision !== null ? formatUnits(amount, precision) : "";
    vm.amount = amountText;
    vm.claimLabel = "Withdraw " + amountText + " " + label;
    // A contract whose published list does not match the chain: the warning and its reason instead of the button.
    vm.claimBlocked = state === "blocked";
    vm.canClaim = !vm.claimBlocked;
    vm.blockedReason = vm.claimBlocked ? contract.listCheck.reason : "";
    vm.claimDisabled = (!!s.foreign && !s.confirmed) || vm.claimBlocked;

    var waiting = !!claim && claim.phase === "waiting";
    var unconfirmed = !!claim && claim.phase === "unconfirmed";
    vm.pendingTitle = unconfirmed ? "Not confirmed yet" : waiting ? "Waiting for the network" : "Approve it in Klever Wallet";
    vm.pendingLine = unconfirmed
      ? (claim.hash ? NOT_CONFIRMED : NO_HASH)
      : waiting ? "Sent. It usually takes a few seconds; keep this page open." : "Your wallet shows a call to claimFinal on the contract. Check it and approve.";
    vm.pendingAmount = amountText + " " + label + " → " + vm.addrShort;

    vm.doneTitle = amountText + " " + label + " is in your wallet";
    vm.txShort = claim && claim.hash ? shortHash(claim.hash) : "";
    vm.doneText = claim && claim.at ? formatUtc(claim.at) : "";
    vm.explorerHref = claim && claim.hash ? entry.explorer + "/transaction/" + claim.hash : null;
    // A claim sent but not confirmed within two minutes links its transaction and offers no Try again.
    vm.pendingLink = unconfirmed && !!vm.explorerHref;
    // A claim that finalOf decided without a hash has no transaction to show or link.
    vm.hasTx = !!vm.explorerHref;

    var ny = notYet(phase, status, s.now, freezeText, entry);
    Object.keys(ny).forEach(function (key) { vm[key] = ny[key]; });

    var words = NOT_WITHDRAWN[state] || NOT_WITHDRAWN.error;
    vm.errTitle = words[0];
    vm.errLine = words[1];
    vm.untouched = amountText + " " + label;
    // Why a claim did not go through, on the line under the plate's card. A note of the page itself comes first.
    if (!vm.note && (state === "failed" || state === "error") && claim && typeof claim.reason === "string") vm.note = claim.reason;

    var reason = "";
    if (contract.status && contract.status.error) reason = contract.status.error;
    else if (contract.status && phase === "unknown") reason = "The contract reports state " + String(contract.status.state) + ", which this page does not know.";
    else if (contract.final && contract.final.error) reason = contract.final.error;
    vm.badCap = "Not readable";
    vm.badTitle = "This page cannot read the contract";
    vm.badLine = reason ? "The public node gave no usable answer: " + reason : "";
    vm.badRetry = true;
    return vm;
  }

  // What the two panels of the right column show, for the selected contract.
  function panelModel(vm, contract, s) {
    var entry = contract.entry;
    var phase = phaseOf(contract.status);
    var precision = entry.precision;
    var label = entry.token.label;
    var copied = s.copied || {};
    vm.pName = entry.name;
    vm.contract = entry.contract;
    vm.contractShort = shortContract(entry.contract);
    vm.contractGrouped = groupedAddress(entry.contract);
    vm.pToken = label;
    vm.pTokenId = entry.token.id;
    vm.netLong = NETWORKS[entry.network].long;
    vm.copyAddrText = copied.contract ? "Copied" : "Copy";
    vm.copyHashText = copied.hash ? "Copied" : "Copy";

    var stateText = stateTextOf(contract);
    if (stateText) {
      vm.stateText = stateText[0];
      vm.stateColor = stateText[1];
    } else if (!contract.status) {
      vm.stateText = "Reading";
      vm.stateColor = "#8b97c9";
    } else {
      vm.stateText = "Not readable";
      vm.stateColor = "#ff6b8a";
    }

    var sealed = contract.sealed;
    var listPhase = phase === "veto" || phase === "sealed";
    vm.listNotYet = phase === "open" || phase === "closing" || phase === "frozen";
    vm.listShown = !!(listPhase && sealed && !sealed.error && precision !== null);
    vm.listNote = "";
    if (listPhase && sealed && sealed.error) vm.listNote = "The sealed list could not be read: " + sealed.error;
    else if (listPhase && !sealed) vm.listNote = "Reading the sealed list.";
    if (vm.listShown) {
      vm.sealCount = formatUnits(sealed.count, 0);
      vm.sealTotalText = formatUnits(sealed.total, precision) + " " + label;
      vm.sealOpenText = formatUnits(sealed.still, precision) + " " + label;
      vm.hash = sealed.hash;
      vm.hashShort = shortHash(sealed.hash);
    }
    vm.finalBalancesHref = entry.finalBalances || null;

    // The check of the published list against the sealed hash, under the list it checks. Never verified without it.
    var check = vm.listShown && contract.listCheck ? contract.listCheck : null;
    var verdict = check ? check.state : null;
    vm.listChecking = verdict === "checking";
    vm.listVerified = verdict === "verified";
    vm.listVerifiedHash = vm.listVerified ? shortHash(check.hash) : "";
    vm.listUnchecked = verdict === "unchecked" || verdict === "unpublished";
    vm.listRetry = verdict === "unchecked";
    vm.listUncheckedText = "";
    if (verdict === "unchecked") vm.listUncheckedText = "Not checked yet: " + check.reason + ".";
    if (verdict === "unpublished") {
      // A contract from a link never has a list on this page; one of contracts.json gets its own once it is published.
      vm.listUncheckedText = s.foreign ? "Not checked: this page has no published list for a contract outside its list." : "Not checked yet: no list is published for this contract yet.";
    }
    vm.listMismatch = verdict === "mismatch";
    vm.listMismatchReason = vm.listMismatch ? check.reason : "";
  }

  // One sentence per card for the screen reader's live region. It never carries the countdown, so the region speaks
  // when the card changes, not every second.
  function announceOf(vm) {
    switch (vm.card) {
      case "loading": return "Reading the contract";
      case "notyet": return vm.nyTitle;
      case "nowallet": return vm.noWalletTitle;
      case "unsupported": return "This wallet is not supported";
      case "connect": return "Withdraw your final balance";
      case "balance": return vm.claimBlocked ? "This page does not offer the withdrawal" : "Your final balance is " + vm.amount + " " + vm.token;
      case "pending": return vm.pendingTitle;
      case "done": return vm.doneTitle;
      case "none": return "This address has no final balance";
      case "error": return vm.errTitle;
      default: return vm.badTitle;
    }
  }

  // The page's model: { fatal, contracts: [{ entry, status, sealed, final, claim }], selected, foreign,
  // confirmed, wallet, note, copied, now, phone }. The wallet is { present, unsupported, asked, address }, and phone says which words the
  // wallet cards carry (isPhoneWidth). The big card shows the contract of cardIndex; the right column's
  // panels show the selected one; the selector and the other-contracts block need two contracts or more.
  function viewModel(s) {
    var list = Array.isArray(s.contracts) ? s.contracts : [];
    if (s.fatal || list.length === 0) {
      return {
        state: "fatal", card: "unreadable", hasEntry: false, netChip: false, showConnect: false, showAddr: false,
        badCap: "Cannot start", badTitle: "This page cannot open the contract", badLine: s.fatal || "No contract was chosen.", badRetry: false,
        note: "", showTabs: false, tabs: [], showOthers: false, others: [], announce: "This page cannot open the contract"
      };
    }
    var selected = Number.isInteger(s.selected) && s.selected >= 0 && s.selected < list.length ? s.selected : 0;
    var index = cardIndex({ contracts: list, selected: selected, wallet: s.wallet });
    var vm = cardModel(list[index], s);
    vm.cardIndex = index;
    vm.selected = selected;
    vm.cName = list[index].entry.name;
    panelModel(vm, list[selected], s);
    var several = list.length > 1;
    if (several) vm.badCap += " · " + vm.cName;
    vm.showTabs = several;
    vm.tabs = several ? list.map(function (contract, i) {
      return { index: i, name: contract.entry.name, sub: closeText(contract.status), on: i === selected };
    }) : [];
    vm.others = several ? list.map(otherRow).filter(function (row) { return row.index !== index; }) : [];
    // The block of the other contracts stands on #balance and, after a claim, on #done: each says what it holds.
    vm.showOthers = (vm.card === "balance" || vm.card === "done") && vm.others.length > 0;
    // "Nothing more is held for this address" only when every contract is known to hold nothing more (the card's own claim
    // went through, so it counts as one).
    // Through a link to a contract outside the list the page looks in that one alone, so it cannot say it.
    vm.nothingMore = vm.card === "done" && !s.foreign && list.every(settledEmpty);
    vm.announce = announceOf(vm);
    return vm;
  }

  return {
    CLAIM_FEE_KLV: CLAIM_FEE_KLV,
    FEE_MARGIN_PERCENT: FEE_MARGIN_PERCENT,
    CLAIM_DATA: CLAIM_DATA,
    VETO_WINDOW_SECONDS: VETO_WINDOW_SECONDS,
    FEE_SHORT: FEE_SHORT,
    FOREIGN: FOREIGN,
    MOVED: MOVED,
    NO_WALLET: NO_WALLET,
    UNSUPPORTED: UNSUPPORTED,
    PHONE_BELOW_PX: PHONE_BELOW_PX,
    isPhoneWidth: isPhoneWidth,
    walletKind: walletKind,
    lookAtWallet: lookAtWallet,
    listenForWallets: listenForWallets,
    NOT_CONFIRMED: NOT_CONFIRMED,
    NO_ANSWER: NO_ANSWER,
    lateClaim: lateClaim,
    FRAMED: FRAMED,
    NO_HASH: NO_HASH,
    timedFetch: timedFetch,
    politeFetch: politeFetch,
    followClaim: followClaim,
    readStillOwed: readStillOwed,
    keptStatus: keptStatus,
    afterReread: afterReread,
    isFramed: isFramed,
    onItsWay: onItsWay,
    groupedAddress: groupedAddress,
    encodeAddress: encodeAddress,
    decodeAddress: decodeAddress,
    isAddress: isAddress,
    hexOf: hexOf,
    isTokenId: isTokenId,
    validateConfig: validateConfig,
    selectEntry: selectEntry,
    selectContracts: selectContracts,
    klvNeeded: klvNeeded,
    playFeeUnits: playFeeUnits,
    claimFeeDecision: claimFeeDecision,
    walletFunds: walletFunds,
    readPool: readPool,
    claimCall: claimCall,
    connectWallet: connectWallet,
    runClaim: runClaim,
    vmQuery: vmQuery,
    readStatus: readStatus,
    readFinal: readFinal,
    readSealedList: readSealedList,
    readTransaction: readTransaction,
    readPrecision: readPrecision,
    readStatuses: readStatuses,
    readFinals: readFinals,
    parseFinalList: parseFinalList,
    listHash: listHash,
    checkPublishedList: checkPublishedList,
    listMismatch: listMismatch,
    formatUnits: formatUnits,
    formatUtc: formatUtc,
    formatLeft: formatLeft,
    shortPlayer: shortPlayer,
    shortContract: shortContract,
    shortHash: shortHash,
    closeText: closeText,
    phaseOf: phaseOf,
    chooseState: chooseState,
    holds: holds,
    pickContract: pickContract,
    cardIndex: cardIndex,
    viewModel: viewModel
  };
});
