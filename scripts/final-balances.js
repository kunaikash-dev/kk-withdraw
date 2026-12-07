#!/usr/bin/env node
"use strict";
/*
 * The published list of final balances, between A8 (the final balances are uploaded) and A9 (they are sealed).
 *
 *   node scripts/final-balances.js publish <A8's finalbalances.json> <URL of the published list>
 *     Checks A8's export (its count, total and hash against its own balances), then writes its balances, unchanged and
 *     in order, to final-balances/<contract>.json and sets that entry's finalBalances in contracts.json to the URL.
 *     Nothing is written when a check fails.
 *
 *   node scripts/final-balances.js check <contract address> [--file <list on disk>]
 *     Hashes the published list (fetched from the entry's finalBalances, or the file given) as the contract does, and
 *     compares it with the hash on chain: sealedHash from the seal on, pendingHash before it. Read only.
 *     Exit 0: it matches. Exit 1: it does not, or the list is not a list of final balances. Exit 2: not compared
 *     (contracts.json, the list or the node could not be read, or there is no list on chain yet).
 *
 * No dependency. Every host comes from contracts.json; the URL from the command line.
 */
const fs = require("node:fs");
const path = require("node:path");
const core = require("../core.js");

const FETCH_TIMEOUT_MS = 15000;
const RATE_WAITS_MS = [5000, 10000, 20000];

function readJson(file, what) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (error) {
    throw new Error(what + " could not be read: " + error.message);
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(what + " is not JSON: " + error.message);
  }
}

// Writes every [file, text] or none: each goes to a temporary file beside it first, and only when all are written are they
// renamed into place. A failure removes the temporary files and says what, if anything, was written. io is node:fs, or a
// stand-in in the tests.
function writeBoth(files, io = fs) {
  const temporary = files.map(([file]) => file + ".tmp-" + process.pid);
  const created = [];
  const renamed = [];
  try {
    files.forEach(([file, text], i) => {
      io.mkdirSync(path.dirname(file), { recursive: true });
      io.writeFileSync(temporary[i], text);
      created.push(temporary[i]);
    });
    files.forEach(([file], i) => {
      io.renameSync(temporary[i], file);
      renamed.push(path.basename(file));
    });
  } catch (error) {
    // Only the temporary files this wrote are removed; a renamed one is already gone.
    created.forEach((file) => io.rmSync(file, { force: true }));
    throw new Error("writing the files failed: " + error.message + "; " + (renamed.length ? "written: " + renamed.join(", ") : "nothing was written"));
  }
}

// The entry of a contract in contracts.json, or null: only the file's own keys, never an inherited name such as "constructor".
function entryOf(config, contract) {
  return Object.prototype.hasOwnProperty.call(config.contracts, contract) ? config.contracts[contract] : null;
}

function sumOf(entries) {
  return entries.reduce((sum, entry) => sum + entry.amount, 0n);
}

// The list as it is published: one entry per line, each { address, amount } as in A8's export, in its order.
function listText(balances) {
  if (balances.length === 0) return "[]\n";
  return "[\n" + balances.map((item) => "  " + JSON.stringify({ address: item.address, amount: item.amount })).join(",\n") + "\n]\n";
}

// Where the object that starts at text[open] ends: the index of its closing brace, braces inside strings not counted.
function objectEnd(text, open) {
  let depth = 0;
  let quoted = false;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === "\\") i++;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return i;
  }
  return -1;
}

// contracts.json with one entry's finalBalances set to url, the rest of the text as it was. Only that entry's own
// object is searched, so another entry's value is never touched.
function withFinalBalances(text, contract, url) {
  const key = new RegExp('"' + contract + '"\\s*:\\s*\\{').exec(text);
  if (!key) throw new Error("contracts.json has no entry " + contract);
  const open = key.index + key[0].length - 1;
  const body = text.slice(open, objectEnd(text, open) + 1);
  const found = /"finalBalances"\s*:\s*(null|"[^"\n]*")/.exec(body);
  if (!found) throw new Error("contracts.json: the entry " + contract + ' has no finalBalances to set; add "finalBalances": null to it first');
  const at = open + found.index;
  return text.slice(0, at) + '"finalBalances": ' + JSON.stringify(url) + text.slice(at + found[0].length);
}

async function publish(o) {
  const log = o.log;
  const configPath = path.join(o.root, "contracts.json");
  const configText = fs.readFileSync(configPath, "utf8");
  const config = core.validateConfig(JSON.parse(configText));
  const exported = readJson(o.exportPath, "the export " + o.exportPath);
  if (!exported || typeof exported !== "object" || Array.isArray(exported)) throw new Error("the export is not A8's object with a balances array");
  const contract = String(exported.contract ?? "");
  const entry = entryOf(config, contract);
  if (!entry) throw new Error("the export's contract " + contract + " is not a contract in contracts.json");
  const entries = core.parseFinalList(exported.balances);
  if (exported.count !== entries.length) throw new Error("the export names " + exported.count + " balances, and holds " + entries.length);
  const total = sumOf(entries);
  if (String(exported.total) !== String(total)) throw new Error("the export names a total of " + exported.total + ", and its balances add up to " + total);
  const hash = await core.listHash(entries);
  if (exported.hash !== hash) throw new Error("the export's hash " + exported.hash + " is not the hash of its balances, " + hash);

  let url;
  try {
    url = new URL(o.url);
  } catch (error) {
    throw new Error(o.url + " is not a URL");
  }
  // https only, as the page's own check of contracts.json (validateConfig, below) demands.
  const tail = "/final-balances/" + contract + ".json";
  if (!url.pathname.endsWith(tail) || url.search || url.hash) throw new Error("the URL must end in " + tail + ", the file this writes");

  const nextText = withFinalBalances(configText, contract, url.href);
  // The page's own check of the file as it will be (https only, among the rest).
  core.validateConfig(JSON.parse(nextText));
  const listPath = path.join(o.root, "final-balances", contract + ".json");
  const text = listText(exported.balances);

  writeBoth([[listPath, text], [configPath, nextText]]);
  log("Wrote final-balances/" + contract + ".json: " + entries.length + " balances, total " + total + " minor units, hash " + hash + " (the export's).");
  log("contracts.json: finalBalances of " + entry.name + " is " + url.href + ".");
  log("Next: node scripts/final-balances.js check " + contract + " --file final-balances/" + contract + ".json, then commit both and push.");
}

async function chainHash(fetchFn, entry, name) {
  const rows = await core.vmQuery(fetchFn, entry.node, entry.contract, name, []);
  const hash = core.hexOf(rows[0] ?? []);
  if (hash.length !== 64) throw new Error(name + ": the node returned " + hash.length / 2 + " bytes, not 32");
  return hash;
}

// The list to check, from the file given or fetched from the entry's finalBalances: { list }, or { code, line } when it
// cannot be compared (2) or is no list at all (1).
async function listToCheck(o, entry) {
  if (o.file) {
    try {
      return { list: readJson(o.file, o.file) };
    } catch (error) {
      // A file that is not there cannot be compared; one that is there and is not JSON is no list.
      const unread = /could not be read/.test(error.message);
      return { code: unread ? 2 : 1, line: (unread ? "" : "MISMATCH: ") + error.message };
    }
  }
  if (!entry.finalBalances) return { code: 2, line: "contracts.json has no finalBalances for " + entry.name + ": nothing is published to compare." };
  let response;
  try {
    response = await o.fetchFn(entry.finalBalances);
  } catch (error) {
    return { code: 2, line: "The published list could not be fetched: " + error.message };
  }
  if (!response.ok) return { code: 2, line: "The published list could not be fetched: " + entry.finalBalances + " answered " + response.status + "." };
  try {
    return { list: await response.json() };
  } catch (error) {
    // A body that is no JSON is a wrong file; one that stalled or broke off could not be read, as the page says too.
    if (error && error.name === "SyntaxError") return { code: 1, line: "MISMATCH: the published list is not JSON: " + error.message };
    return { code: 2, line: "The published list could not be read: " + error.message };
  }
}

// The view that holds the list's hash on chain: sealedHash from the seal on, pendingHash before it; none before the freeze.
function hashViewOf(phase) {
  if (phase === "veto" || phase === "sealed") return "sealedHash";
  if (phase === "frozen") return "pendingHash";
  return null;
}

// Returns the exit code: 0 the list matches the chain, 1 it does not (or is no list of final balances), 2 not compared.
async function check(o) {
  const log = o.log;
  let config;
  try {
    config = core.validateConfig(readJson(path.join(o.root, "contracts.json"), "contracts.json"));
  } catch (error) {
    // No config, no comparison: that is exit 2, never the mismatch of exit 1.
    log("Not compared: " + error.message);
    return 2;
  }
  const entry = entryOf(config, o.contract);
  if (!entry) {
    log(o.contract + " is not a contract in contracts.json.");
    return 2;
  }
  const got = await listToCheck(o, entry);
  if (got.code !== undefined) {
    log(got.line);
    return got.code;
  }
  let entries;
  try {
    entries = core.parseFinalList(got.list);
  } catch (error) {
    log("MISMATCH: the published list is not a list of final balances: " + error.message);
    return 1;
  }
  const hash = await core.listHash(entries);
  let name;
  let onChain;
  try {
    const phase = core.phaseOf(await core.readStatus(o.fetchFn, entry));
    name = hashViewOf(phase);
    if (!name) {
      log("The contract is " + phase + ": there is no list on chain yet to compare with. The published list hashes to " + hash + ".");
      return 2;
    }
    onChain = await chainHash(o.fetchFn, entry, name);
  } catch (error) {
    log((name ?? "The contract's status") + " could not be read: " + error.message + ". The published list hashes to " + hash + ".");
    return 2;
  }
  if (onChain === hash) {
    log("The published list (" + entries.length + " balances) matches " + name + " on chain: " + hash + ".");
    return 0;
  }
  log("MISMATCH: the published list hashes to " + hash + ", and " + name + " on chain is " + onChain + ".");
  return 1;
}

// The command line. io carries root, fetchFn and log; run directly, they are this repository, the network and the console.
async function main(argv, io) {
  if (argv[0] === "publish" && argv.length === 3) {
    await publish({ root: io.root, exportPath: path.resolve(argv[1]), url: argv[2], log: io.log });
    return 0;
  }
  if (argv[0] === "check" && (argv.length === 2 || (argv.length === 4 && argv[2] === "--file"))) {
    return check({ root: io.root, contract: argv[1].toLowerCase(), file: argv[3] ? path.resolve(argv[3]) : null, fetchFn: io.fetchFn, log: io.log });
  }
  io.log("Usage:\n  node scripts/final-balances.js publish <A8's finalbalances.json> <URL of the published list>\n  node scripts/final-balances.js check <contract address> [--file <list on disk>]");
  return 2;
}

if (require.main === module) {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const fetchFn = core.politeFetch(core.timedFetch((url, init) => fetch(url, init), FETCH_TIMEOUT_MS), RATE_WAITS_MS, sleep);
  main(process.argv.slice(2), { root: path.join(__dirname, ".."), fetchFn, log: console.log }).then(
    (code) => process.exit(code),
    (error) => {
      // A check that fails stops before anything is written; a failed write says itself what was written.
      console.error("Stopped: " + error.message);
      process.exit(1);
    }
  );
}

module.exports = { publish, check, main, listText, withFinalBalances, writeBoth };
