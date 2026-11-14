"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const f = require("./fakes.js");
const { core } = f;

const FREEZE = Date.UTC(2030, 10, 23, 16, 0);
const SEAL = Date.UTC(2030, 10, 24, 18, 30);
const VETO_END = SEAL + 86400000;
const seconds = (ms) => BigInt(ms / 1000);
const status = (state, vetoEnds) => ({ state, freezeAt: seconds(FREEZE), vetoEnds, paused: false, protocol: 6n });
const SEALED = status(4n, seconds(VETO_END));
const OPEN = { state: 1n, freezeAt: 0n, vetoEnds: 0n, paused: false, protocol: 6n };
const CLOSING = status(2n, 0n);
const FROZEN = status(3n, 0n);
const VETO = status(3n, seconds(VETO_END));
const OWED = { known: true, amount: 120000000n, claimed: false };
const LIST = { count: 214n, total: 18402551200n, still: 10002551200n, hash: f.SEAL_HASH };

function base(over) {
  const config = core.validateConfig(f.goodRaw());
  return Object.assign(
    {
      entry: config.contracts[f.CONTRACT],
      foreign: false,
      confirmed: false,
      status: SEALED,
      sealed: LIST,
      wallet: { present: true, asked: false, address: null },
      final: null,
      claim: null,
      note: "",
      copied: { contract: false, hash: false },
      now: Date.UTC(2030, 10, 27, 9, 0),
    },
    over
  );
}
const player = () => f.address(7);
const connected = (final, claim) => base({ wallet: { present: true, asked: true, address: player() }, final, claim: claim || null });
const state = (input) => core.chooseState(input);

// The page's model holds a list of contracts; these cases have one, the selected one.
function vmOf(input) {
  const { entry, status, sealed, final, claim, ...rest } = input;
  return core.viewModel(Object.assign({}, rest, { contracts: entry ? [{ entry, status, sealed, final, claim }] : [], selected: 0 }));
}

test("before the status is read: loading", () => {
  assert.equal(state(base({ status: null })), "loading");
});

test("a status that could not be read, or a state the page does not know: unreadable", () => {
  assert.equal(state(base({ status: { error: "status: the node answered 502" } })), "unreadable");
  assert.equal(state(base({ status: status(5n, 0n) })), "unreadable");
  const vm = vmOf(base({ status: { error: "status: the node answered 502" }, sealed: null }));
  assert.equal(vm.stateText, "Not readable");
  assert.equal(vm.stateColor, "#ff6b8a");
});

test("#closing, #frozen and #veto come from the contract's state and veto end, whatever the wallet", () => {
  const wallets = [
    { present: true, asked: false, address: null },
    { present: false, asked: false, address: null },
    { present: true, asked: true, address: player() },
  ];
  for (const wallet of wallets) {
    assert.equal(state(base({ wallet, status: CLOSING })), "closing");
    assert.equal(state(base({ wallet, status: FROZEN })), "frozen");
    assert.equal(state(base({ wallet, status: VETO })), "veto");
    assert.equal(state(base({ wallet, status: OPEN })), "open");
  }
});

test("#nowallet: sealed and no Klever Wallet, or a connect asked for without one", () => {
  assert.equal(state(base({ wallet: { present: false, asked: false, address: null } })), "nowallet");
  assert.equal(state(base({ wallet: { present: false, asked: true, address: null }, status: CLOSING })), "nowallet");
});

test("#connect: sealed, Klever Wallet present or still being looked for, no address yet", () => {
  assert.equal(state(base()), "connect");
  assert.equal(state(base({ wallet: { present: null, asked: false, address: null } })), "connect");
});

test("connected while the balance is read: loading; a balance that could not be read: unreadable", () => {
  assert.equal(state(connected(null)), "loading");
  assert.equal(state(connected({ error: "finalOf: the node answered 500" })), "unreadable");
});

test("#balance: connected with a sealed balance that was not claimed", () => {
  assert.equal(state(connected(OWED)), "balance");
});

test("#none: no balance, a balance of zero, or already claimed", () => {
  assert.equal(state(connected({ known: false, amount: 0n, claimed: false })), "none");
  assert.equal(state(connected({ known: true, amount: 0n, claimed: false })), "none");
  assert.equal(state(connected({ known: true, amount: 120000000n, claimed: true })), "none");
});

test("#pending: approving in the wallet, then waiting for the network", () => {
  assert.equal(state(connected(OWED, { phase: "approve", amount: 120000000n })), "pending");
  assert.equal(state(connected(OWED, { phase: "waiting", amount: 120000000n, hash: f.TX_HASH })), "pending");
});

test("#done: the claim went through", () => {
  assert.equal(state(connected({ known: true, amount: 120000000n, claimed: true }, { phase: "done", amount: 120000000n, hash: f.TX_HASH, at: 1 })), "done");
});

test("#error: cancelled in the wallet; #failed: refused by the network", () => {
  assert.equal(state(connected(OWED, { phase: "cancelled", amount: 120000000n })), "error");
  assert.equal(state(connected(OWED, { phase: "failed", amount: 120000000n, reason: core.FEE_SHORT })), "failed");
});

test("a failed claim whose balance shows claimed afterwards is none", () => {
  assert.equal(state(connected({ known: true, amount: 120000000n, claimed: true }, { phase: "failed", amount: 120000000n })), "none");
});

test("the header: a chip on testnet, none on mainnet; Connect until an address is known, none next to #nowallet", () => {
  let vm = vmOf(base());
  assert.equal(vm.netChip, true);
  assert.equal(vm.netChipLong, "Klever testnet");
  assert.equal(vm.netChipShort, "Testnet");
  assert.equal(vm.netLong, "KleverChain testnet");
  assert.equal(vm.showConnect, true);
  assert.equal(vm.showAddr, false);
  vm = vmOf(base({ entry: Object.assign({}, base().entry, { network: "mainnet" }) }));
  assert.equal(vm.netChip, false);
  assert.equal(vm.netLong, "KleverChain mainnet");
  vm = vmOf(connected(OWED));
  assert.equal(vm.showConnect, false);
  assert.equal(vm.showAddr, true);
  assert.equal(vm.avatar, player().slice(-2));
  vm = vmOf(base({ wallet: { present: false, asked: false, address: null } }));
  assert.equal(vm.card, "nowallet");
  assert.equal(vm.showConnect, false);
});

test("#balance: the amount in full, the seal time, and the button with the amount and the token", () => {
  const vm = vmOf(connected(OWED));
  assert.equal(vm.card, "balance");
  assert.equal(vm.amount, "120.000000");
  assert.equal(vm.token, "TKUNAI");
  assert.equal(vm.sealText, "24 Nov 2030, 18:30 UTC");
  assert.equal(vm.claimLabel, "Withdraw 120.000000 TKUNAI");
  assert.equal(vm.addrShort, player().slice(0, 7) + "…" + player().slice(-4));
  assert.equal(vm.claimDisabled, false);
});

test("#pending: approve first, then wait for the network", () => {
  let vm = vmOf(connected(OWED, { phase: "approve", amount: 120000000n }));
  assert.equal(vm.card, "pending");
  assert.equal(vm.pendingTitle, "Approve it in Klever Wallet");
  assert.equal(vm.pendingLine, "Your wallet shows a call to claimFinal on the contract. Check it and approve.");
  assert.equal(vm.pendingAmount, "120.000000 TKUNAI → " + vm.addrShort);
  vm = vmOf(connected(OWED, { phase: "waiting", amount: 120000000n, hash: f.TX_HASH }));
  assert.equal(vm.pendingTitle, "Waiting for the network");
  assert.equal(vm.pendingLine, "Sent. It usually takes a few seconds; keep this page open.");
});

test("#done: the amount, the transaction and its time, and the KleverScan link", () => {
  const vm = vmOf(connected({ known: true, amount: 120000000n, claimed: true }, { phase: "done", amount: 120000000n, hash: f.TX_HASH, at: Date.UTC(2030, 10, 27, 9, 14) }));
  assert.equal(vm.card, "done");
  assert.equal(vm.doneTitle, "120.000000 TKUNAI is in your wallet");
  assert.equal(vm.txShort, "7f3c9a…b21e04");
  assert.equal(vm.doneText, "27 Nov 2030, 09:14 UTC");
  assert.equal(vm.explorerHref, "https://testnet.kleverscan.org/transaction/" + f.TX_HASH);
});

test("#open: the casino is still open, so the page sends the player to the casino site's withdraw screen, with no clock", () => {
  const vm = vmOf(base({ status: OPEN, sealed: null }));
  assert.equal(vm.card, "notyet");
  assert.equal(vm.nyCap, "KunaiKash is open");
  assert.equal(vm.nyTitle, "Withdraw on the casino site");
  assert.equal(vm.nyLine, "The casino is open, so its site pays out as usual. This page is for after a close: once the final balances are sealed on chain, you claim yours here.");
  assert.equal(vm.nyHasClock, false);
  assert.equal(vm.nyHasSite, true);
  assert.equal(vm.siteHref, "https://play.test.kunaikash.com/withdraw");
  assert.equal(vm.stateText, "Open");
  assert.equal(vm.stateColor, "#fbbf24");
  assert.equal(vm.listNotYet, true);
  assert.equal(vm.listShown, false);
});

test("#closing: until the freeze, a countdown, and the link to the casino site's withdraw screen", () => {
  const vm = vmOf(base({ status: CLOSING, sealed: null, now: Date.UTC(2030, 10, 21, 8, 47) }));
  assert.equal(vm.card, "notyet");
  assert.equal(vm.nyCap, "KunaiKash is closing");
  assert.equal(vm.nyTitle, "Withdraw on the casino site until 23 Nov 2030, 16:00 UTC");
  assert.equal(vm.nyClockLabel, "Site withdrawals stop in");
  assert.equal(vm.nyClock, "2 d 07:13:00");
  assert.equal(vm.nyHasSite, true);
  assert.equal(vm.siteHref, "https://play.test.kunaikash.com/withdraw");
  assert.equal(vm.stateText, "Closing");
  assert.equal(vm.listNotYet, true);
  assert.equal(vm.listShown, false);
});

test("#frozen: when the site stopped, and no link", () => {
  const vm = vmOf(base({ status: FROZEN, sealed: null, now: Date.UTC(2030, 10, 23, 17, 40) }));
  assert.equal(vm.nyCap, "KunaiKash is closed");
  assert.equal(vm.nyTitle, "Final balances are being sealed");
  assert.match(vm.nyLine, /^Withdrawals through the site stopped on 23 Nov 2030, 16:00 UTC\./);
  assert.equal(vm.nyClockLabel, "Stopped");
  assert.equal(vm.nyClock, "23 Nov 2030, 16:00 UTC");
  assert.equal(vm.nyHasSite, false);
  assert.equal(vm.stateText, "Frozen");
  assert.equal(vm.listNotYet, true);
});

test("#veto: claims open at the veto end, a countdown, and the sealed list already shown", () => {
  const vm = vmOf(base({ status: VETO, sealed: Object.assign({}, LIST, { still: LIST.total }), now: Date.UTC(2030, 10, 24, 19, 12) }));
  assert.equal(vm.nyCap, "Final balances sealed");
  assert.equal(vm.nyTitle, "Claims open on 25 Nov 2030, 18:30 UTC");
  assert.equal(vm.nyClockLabel, "Claims open in");
  assert.equal(vm.nyClock, "23:18:00");
  assert.equal(vm.nyHasSite, false);
  assert.equal(vm.stateText, "Sealed, 24-hour check");
  assert.equal(vm.listShown, true);
  assert.equal(vm.sealOpenText, "18,402.551200 TKUNAI");
});

test("#error and #failed: the plate's words, the untouched balance, and the button back", () => {
  let vm = vmOf(connected(OWED, { phase: "cancelled", amount: 120000000n, reason: "User rejected" }));
  assert.equal(vm.card, "error");
  assert.equal(vm.errTitle, "You did not approve it");
  assert.equal(vm.errLine, "The withdrawal was cancelled in Klever Wallet. Nothing was sent.");
  assert.equal(vm.untouched, "120.000000 TKUNAI");
  // The card is the plate's: no line of its own under the plate's words.
  assert.equal(vm.errDetail, undefined);
  vm = vmOf(connected(OWED, { phase: "failed", amount: 120000000n, reason: core.FEE_SHORT }));
  assert.equal(vm.card, "error");
  assert.equal(vm.errTitle, "The network did not take it");
  assert.equal(vm.errLine, "The transaction did not go through, for example because the wallet had too little KLV for the fee. Add a little KLV and try again.");
  assert.equal(vm.errDetail, undefined);
});

test("a re-read that fails keeps the status read before it; a first read that fails stays an error", () => {
  const failed = { error: "status: the node answered 502" };
  assert.equal(core.keptStatus(VETO, failed), VETO);
  assert.equal(core.keptStatus(VETO, SEALED), SEALED);
  assert.equal(core.keptStatus(null, failed), failed);
  assert.equal(core.keptStatus({ error: "status: an earlier read" }, failed), failed);
});

test("a re-read at a deadline: the same seal keeps its list and balance, a cancelled or new seal makes both stale", () => {
  const OTHER_SEAL = status(3n, seconds(VETO_END + 3600000));
  const CANCELLED = status(3n, 0n);
  assert.deepEqual(core.afterReread(VETO, SEALED, OWED), { status: SEALED, stale: false, readFinal: false });
  assert.deepEqual(core.afterReread(VETO, SEALED, null), { status: SEALED, stale: false, readFinal: true });
  assert.deepEqual(core.afterReread(VETO, SEALED, { error: "finalOf: the node answered 502" }), { status: SEALED, stale: false, readFinal: true });
  assert.deepEqual(core.afterReread(VETO, OTHER_SEAL, OWED), { status: OTHER_SEAL, stale: true, readFinal: true }, "sealed again");
  assert.deepEqual(core.afterReread(VETO, CANCELLED, OWED), { status: CANCELLED, stale: true, readFinal: false }, "cancelled");
  assert.deepEqual(core.afterReread(CLOSING, FROZEN, null), { status: FROZEN, stale: false, readFinal: false }, "the freeze");
  assert.deepEqual(core.afterReread(CLOSING, VETO, null), { status: VETO, stale: false, readFinal: true }, "a first seal: nothing before it to drop");
  const failed = { error: "status: no answer within 15 seconds" };
  assert.deepEqual(core.afterReread(VETO, failed, OWED), { status: VETO, stale: false, readFinal: false }, "a failed read");
});

test("#done shows the transaction and its KleverScan link only when the page has its hash", () => {
  const paid = { known: true, amount: 120000000n, claimed: true };
  assert.equal(vmOf(connected(paid, { phase: "done", amount: 120000000n, hash: f.TX_HASH, at: 1 })).hasTx, true);
  const untracked = vmOf(connected(paid, { phase: "done", amount: 120000000n, hash: null, at: 1 }));
  assert.equal(untracked.card, "done");
  assert.equal(untracked.hasTx, false);
  assert.equal(untracked.explorerHref, null);
});

test("a claim that did not go through says why on the line under the plate's card", () => {
  let vm = vmOf(connected(OWED, { phase: "cancelled", amount: 120000000n, reason: "User rejected" }));
  assert.equal(vm.errTitle, "You did not approve it");
  assert.equal(vm.note, "User rejected");
  vm = vmOf(connected(OWED, { phase: "failed", amount: 120000000n, reason: core.FEE_SHORT }));
  assert.equal(vm.errTitle, "The network did not take it");
  assert.equal(vm.note, core.FEE_SHORT);
  vm = vmOf(connected(OWED, { phase: "failed", amount: 120000000n, reason: "Klever Wallet is locked" }));
  assert.equal(vm.note, "Klever Wallet is locked");
  assert.equal(vm.errDetail, undefined);
});

test("a note of the page itself comes before a claim's reason", () => {
  const vm = vmOf(Object.assign(connected(OWED, { phase: "failed", amount: 120000000n, reason: core.FEE_SHORT }), { note: core.MOVED }));
  assert.equal(vm.note, core.MOVED);
});

test("#pending after two minutes: not confirmed yet, the transaction on KleverScan, and no second claim", () => {
  const input = connected(OWED, { phase: "unconfirmed", amount: 120000000n, hash: f.TX_HASH });
  assert.equal(state(input), "pending");
  const vm = vmOf(input);
  assert.equal(vm.card, "pending");
  assert.equal(vm.pendingTitle, "Not confirmed yet");
  assert.equal(vm.pendingLine, core.NOT_CONFIRMED);
  assert.equal(vm.pendingLink, true);
  assert.equal(vm.explorerHref, "https://testnet.kleverscan.org/transaction/" + f.TX_HASH);
  assert.equal(vmOf(connected(OWED, { phase: "waiting", amount: 120000000n, hash: f.TX_HASH })).pendingLink, false);
  const untracked = vmOf(connected(OWED, { phase: "unconfirmed", amount: 120000000n, hash: null }));
  assert.equal(untracked.pendingTitle, "Not confirmed yet");
  assert.equal(untracked.pendingLine, core.NO_HASH, "without a hash the page says it follows the contract instead");
  assert.equal(untracked.pendingLink, false);
  for (const phase of ["approve", "waiting", "unconfirmed"]) assert.equal(core.onItsWay({ phase }), true, phase);
  for (const claim of [null, { phase: "failed" }, { phase: "cancelled" }, { phase: "done" }]) assert.equal(core.onItsWay(claim), false);
});

test("#open and #closing while the contract is paused: withdrawals are paused, and no link to the casino site", () => {
  let vm = vmOf(base({ status: Object.assign({}, OPEN, { paused: true }), sealed: null }));
  assert.equal(vm.card, "notyet");
  assert.equal(vm.nyTitle, "Withdrawals are paused");
  assert.equal(vm.nyHasSite, false);
  assert.equal(vm.siteHref, null);
  assert.equal(vm.stateText, "Paused");
  vm = vmOf(base({ status: Object.assign({}, CLOSING, { paused: true }), sealed: null, now: Date.UTC(2030, 10, 21, 8, 47) }));
  assert.equal(vm.nyTitle, "Withdrawals are paused");
  assert.equal(vm.nyHasSite, false);
  assert.equal(vm.nyHasClock, true);
  assert.equal(vm.nyClock, "2 d 07:13:00");
  assert.equal(vm.stateText, "Closing, paused");
  vm = vmOf(Object.assign(connected(OWED), { status: Object.assign({}, SEALED, { paused: true }) }));
  assert.equal(vm.card, "balance", "a pause does not stop a claim on a sealed contract");
});

test("a contract outside the list: the warning shows its whole address in groups of four", () => {
  const vm = vmOf(Object.assign(connected(OWED), { foreign: true }));
  assert.equal(vm.contractGrouped, "klv1 qqqq qqqq qqqq qpgq vrhh kpc9 6mpy e67e n23u ffa3 w8dx k64r hhnq myac u7");
  assert.equal(vm.contractGrouped.replace(/ /g, ""), f.CONTRACT);
});

test("the live region says one sentence per card, and never the countdown", () => {
  const early = vmOf(base({ status: VETO, sealed: LIST, now: Date.UTC(2030, 10, 24, 19, 12) }));
  const later = vmOf(base({ status: VETO, sealed: LIST, now: Date.UTC(2030, 10, 24, 19, 13) }));
  assert.notEqual(early.nyClock, later.nyClock);
  assert.equal(early.announce, "Claims open on 25 Nov 2030, 18:30 UTC");
  assert.equal(later.announce, early.announce);
  assert.equal(vmOf(connected(OWED)).announce, "Your final balance is 120.000000 TKUNAI");
  assert.equal(vmOf(base()).announce, "Withdraw your final balance");
  assert.equal(vmOf({ fatal: "contracts.json: the file is not an object", entry: null }).announce, "This page cannot open the contract");
});

test("the sealed list: players, total, still to claim and the hash, from the contract's views", () => {
  const vm = vmOf(base());
  assert.equal(vm.listShown, true);
  assert.equal(vm.listNotYet, false);
  assert.equal(vm.sealCount, "214");
  assert.equal(vm.sealTotalText, "18,402.551200 TKUNAI");
  assert.equal(vm.sealOpenText, "10,002.551200 TKUNAI");
  assert.equal(vm.hash, f.SEAL_HASH);
  assert.equal(vm.hashShort, "9c41e0…d7a352");
  assert.equal(vm.stateText, "Sealed · claims open");
  assert.equal(vm.stateColor, "#5fd39c");
  assert.equal(vm.finalBalancesHref, null);
});

test("the contract panel: the address in short, the token label and id, the network", () => {
  const vm = vmOf(base());
  assert.equal(vm.contractShort, "klv1qqqq…acu7");
  assert.equal(vm.contract, f.CONTRACT);
  assert.equal(vm.token, "TKUNAI");
  assert.equal(vm.tokenId, "TKUNAI-125X");
});

test("a contract outside the list: the claim stays off until the box is ticked", () => {
  assert.equal(vmOf(Object.assign(connected(OWED), { foreign: true, confirmed: false })).claimDisabled, true);
  assert.equal(vmOf(Object.assign(connected(OWED), { foreign: true, confirmed: true })).claimDisabled, false);
});

test("a page that cannot start says why, and shows nothing else", () => {
  const vm = vmOf({ fatal: "contracts.json: default does not name an entry of contracts", entry: null });
  assert.equal(vm.card, "unreadable");
  assert.equal(vm.badLine, "contracts.json: default does not name an entry of contracts");
  assert.equal(vm.badRetry, false);
  assert.equal(vm.hasEntry, false);
  assert.equal(vm.showConnect, false);
  assert.equal(vm.netChip, false);
});
