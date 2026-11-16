"use strict";
// Fixtures and stubs for the tests. Nothing here reaches a network: the fetch and the wallet are fakes.
const fs = require("node:fs");
const path = require("node:path");
const core = require("../core.js");

const ROOT = path.join(__dirname, "..");
const CONTRACT = "klv1qqqqqqqqqqqqqpgqvrhhkpc96mpye67en23uffa3w8dxk64rhhnqmyacu7";
const NODE = "https://node.testnet.klever.org";
const API = "https://api.testnet.klever.org";
const MAINNET_NODE = "https://node.mainnet.klever.org";
const MAINNET_API = "https://api.mainnet.klever.org";
const SITE = "https://play.test.kunaikash.com";
const TOKEN = "TKUNAI-125X";
const TX_HASH = "7f3c9a" + "0".repeat(52) + "b21e04";
const SEAL_HASH = "9c41e0f2a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b9c8d7e6f5a4d7a352";

function realConfig() {
  return JSON.parse(fs.readFileSync(path.join(ROOT, "contracts.json"), "utf8"));
}

function goodRaw() {
  return {
    default: CONTRACT,
    networks: {
      testnet: { node: NODE, api: API, explorer: "https://testnet.kleverscan.org" },
      mainnet: { node: MAINNET_NODE, api: MAINNET_API, explorer: "https://kleverscan.org" },
    },
    contracts: {
      [CONTRACT]: {
        name: "Testnet 1",
        closed: "2030-11",
        network: "testnet",
        contract: CONTRACT,
        token: { id: TOKEN, label: "TKUNAI" },
        precision: 6,
        node: NODE,
        api: API,
        site: SITE,
        finalBalances: null,
      },
    },
  };
}

function address(fill) {
  return core.encodeAddress(new Array(32).fill(fill));
}

function u64(n) {
  const value = BigInt(n);
  if (value === 0n) return "";
  let hex = value.toString(16);
  if (hex.length % 2) hex = "0" + hex;
  return Buffer.from(hex, "hex").toString("base64");
}

function flag(on) {
  return on ? "AQ==" : "";
}

function hex32(hex) {
  return Buffer.from(hex, "hex").toString("base64");
}

function vmOk(returnData) {
  return { ok: true, status: 200, json: async () => ({ data: { data: { returnCode: "Ok", returnData } } }) };
}

function json(status, body) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

// Answers the node's vm/query per function name and GET requests per URL prefix, and records every request.
function fakeFetch(answers) {
  const calls = [];
  async function fetchFn(url, init) {
    const target = String(url);
    calls.push({ url: target, init: init || null, body: init && init.body ? JSON.parse(init.body) : null });
    if (target.endsWith("/vm/query")) {
      const body = JSON.parse(init.body);
      const answer = answers.vm && answers.vm[body.FuncName];
      if (answer === undefined) throw new Error("unexpected query " + body.FuncName);
      return typeof answer === "function" ? answer(body) : vmOk(answer);
    }
    for (const prefix of Object.keys(answers.get || {})) {
      if (target.startsWith(prefix)) {
        const answer = answers.get[prefix];
        return typeof answer === "function" ? answer(target) : answer;
      }
    }
    throw new Error("unexpected url " + target);
  }
  return { fetchFn, calls };
}

const ANNOUNCE = "eip6963:announceProvider";
const REQUEST = "eip6963:requestProvider";
// What the Klever Extension announces itself as (EIP-6963): the name, and the reverse domain.
const KLEVER_INFO = { name: "Klever Wallet", rdns: "io.klever" };
// Synthetic user agents of the three shapes that matter: a desktop browser, an ordinary phone browser (Android and iOS), and the
// browser of the Klever Wallet app, which names itself "Klever Browser" (Android and iOS).
const DESKTOP_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";
const PHONE_UA = "Mozilla/5.0 (Linux; Android 14; Phone) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36";
const PHONE_IOS_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari/605.1.15";
const APP_UA = "Mozilla/5.0 (Linux; Android 14; Phone) AppleWebKit/537.36 (KHTML, like Gecko) Klever Browser Chrome/130.0.0.0 Mobile Safari/537.36";
const APP_IOS_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Klever Browser Mobile/15E148 Safari/605.1.15";

// The detail of an EIP-6963 announcement: what a wallet says about itself.
function announcement(info) {
  return Object.freeze({
    info: Object.freeze(Object.assign({ uuid: "00000000-0000-4000-8000-000000000000", icon: "data:image/svg+xml," }, info)),
    provider: {},
  });
}

// A browser window: an event target, so the page's listener and its request are real events, carrying what the wallets set on it.
function fakeWindow(props) {
  return Object.assign(new EventTarget(), { Event }, props);
}

// A window on which a wallet announces itself the way EIP-6963 says: announce() sends the announcement, and the wallet also answers every
// eip6963:requestProvider with it unless `answers` is false (the Klever Extension answers). requests counts the page's requests.
function announcingWindow(props, info, answers) {
  const host = fakeWindow(props);
  const requests = [];
  const announce = () => host.dispatchEvent(Object.assign(new Event(ANNOUNCE), { detail: announcement(info) }));
  host.addEventListener(REQUEST, () => {
    requests.push("request");
    if (answers !== false) announce();
  });
  return { host, requests, announce };
}

// A wallet on a window, as a stub that records what it is asked. By default the Klever Extension, the way it sets itself on a page:
// kleverWeb.isKlever is true, and a buyProvider says isKlever too. `marks` picks the marks it sets beside kleverWeb ("buyProvider", "hub", and
// "announce", which answers every request with `announces`); `isKlever` and `userAgent` are the other two things the page reads of it. `calls`
// keeps the older record of the claim path; `touched` names EVERY member of the wallet that was called, so a refused wallet can be shown
// to have been asked nothing.
function fakeHost(options) {
  const o = Object.assign(
    { klv: 0, play: 0, address: null, sign: "ok", build: "ok", hash: TX_HASH, isKlever: true, marks: ["buyProvider"], userAgent: DESKTOP_UA, announces: KLEVER_INFO },
    options
  );
  const calls = [];
  const touched = [];
  const surface = {
    provider: null,
    isKlever: o.isKlever,
    initialize: async () => {
      calls.push(["initialize"]);
      touched.push(["initialize"]);
    },
    getWalletAddress: async () => {
      touched.push(["getWalletAddress"]);
      return o.address;
    },
    getBalance: async () => {
      touched.push(["getBalance"]);
      return o.klv;
    },
    getAssetBalance: async (id) => {
      calls.push(["asset", id]);
      touched.push(["getAssetBalance", id]);
      if (o.play === 0) throw new Error("Account stub does not have asset with id " + id);
      return o.play;
    },
    signMessage: async (message) => {
      touched.push(["signMessage", message]);
      return "00";
    },
    buildTransaction: async (...args) => {
      calls.push(["build", args]);
      touched.push(["buildTransaction"]);
      if (o.build !== "ok") throw new Error(o.build);
      return { raw: true };
    },
    signTransaction: async (tx) => {
      calls.push(["sign", tx]);
      touched.push(["signTransaction"]);
      if (o.sign !== "ok") throw new Error(o.sign);
      return { signed: true };
    },
    broadcastTransactions: async (txs) => {
      calls.push(["broadcast", txs]);
      touched.push(["broadcastTransactions"]);
      return { data: { txsHashes: o.hash === null ? [] : [o.hash] } };
    },
  };
  const props = { kleverWeb: surface, navigator: { userAgent: o.userAgent } };
  if (o.marks.includes("buyProvider")) props.buyProvider = { isKlever: true };
  if (o.marks.includes("hub")) {
    props.kleverHub = {
      initialize: async () => {
        calls.push(["initialize"]);
        touched.push(["kleverHub.initialize"]);
      },
      onAccountChanged: () => touched.push(["kleverHub.onAccountChanged"]),
    };
  }
  const window = announcingWindow(props, o.announces, o.marks.includes("announce"));
  return { host: window.host, surface, calls, touched, requests: window.requests, announce: window.announce };
}

module.exports = {
  core, ROOT, CONTRACT, NODE, API, MAINNET_NODE, MAINNET_API, SITE, TOKEN, TX_HASH, SEAL_HASH,
  KLEVER_INFO, DESKTOP_UA, PHONE_UA, PHONE_IOS_UA, APP_UA, APP_IOS_UA,
  realConfig, goodRaw, address, u64, flag, hex32, vmOk, json, fakeFetch, fakeWindow, announcingWindow, fakeHost,
};
