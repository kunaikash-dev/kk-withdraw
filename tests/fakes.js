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

// The Klever Wallet extension as a stub that records what it is asked.
function fakeHost(options) {
  const o = Object.assign({ klv: 0, play: 0, address: null, sign: "ok", build: "ok", hash: TX_HASH }, options);
  const calls = [];
  const surface = {
    provider: null,
    initialize: async () => {
      calls.push(["initialize"]);
    },
    getWalletAddress: async () => o.address,
    getBalance: async () => o.klv,
    getAssetBalance: async (id) => {
      calls.push(["asset", id]);
      if (o.play === 0) throw new Error("Account stub does not have asset with id " + id);
      return o.play;
    },
    buildTransaction: async (...args) => {
      calls.push(["build", args]);
      if (o.build !== "ok") throw new Error(o.build);
      return { raw: true };
    },
    signTransaction: async (tx) => {
      calls.push(["sign", tx]);
      if (o.sign !== "ok") throw new Error(o.sign);
      return { signed: true };
    },
    broadcastTransactions: async (txs) => {
      calls.push(["broadcast", txs]);
      return { data: { txsHashes: o.hash === null ? [] : [o.hash] } };
    },
  };
  return { host: { kleverWeb: surface }, surface, calls };
}

module.exports = {
  core, ROOT, CONTRACT, NODE, API, MAINNET_NODE, MAINNET_API, SITE, TOKEN, TX_HASH, SEAL_HASH,
  realConfig, goodRaw, address, u64, flag, hex32, vmOk, json, fakeFetch, fakeHost,
};
