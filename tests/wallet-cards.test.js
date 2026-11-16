"use strict";
// The connect, no-wallet and not-supported cards: the state that picks each, the words they carry, and the markup that shows them.
// The words are the play site's connect plates of canvas v274 (LoginDesktop.dc.html and LoginMobile.dc.html, the values of kkBaseVals,
// copied as they are; the plates write the apostrophe as ’). The phone's words are for a window under 900 px, the desktop's otherwise.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const f = require("./fakes.js");
const { core } = f;

const html = () => fs.readFileSync(path.join(f.ROOT, "index.html"), "utf8");
const NOW = Date.UTC(2030, 10, 27, 9, 0);
const seconds = (ms) => BigInt(ms / 1000);
const SEALED = { state: 4n, freezeAt: seconds(Date.UTC(2030, 10, 23, 16, 0)), vetoEnds: seconds(Date.UTC(2030, 10, 24, 18, 30) + 86400000), paused: false, protocol: 6n };
const CLOSING = { state: 2n, freezeAt: seconds(Date.UTC(2030, 10, 23, 16, 0)), vetoEnds: 0n, paused: false, protocol: 6n };

const CONNECT = { present: true, unsupported: false, asked: false, address: null };
const NOWALLET = { present: false, unsupported: false, asked: false, address: null };
const UNSUPPORTED = { present: true, unsupported: true, asked: false, address: null };

function stateOf(wallet, status) {
  return core.chooseState({ status: status || SEALED, wallet });
}

function vmOf(wallet, phone, status) {
  const entry = core.validateConfig(f.goodRaw()).contracts[f.CONTRACT];
  return core.viewModel({
    contracts: [{ entry, status: status || SEALED, sealed: null, final: null, claim: null }],
    selected: 0,
    foreign: false,
    confirmed: false,
    note: "",
    copied: {},
    now: NOW,
    wallet,
    phone: !!phone,
  });
}

// The markup of one card: from its data-card attribute to the next card.
function card(name) {
  const page = html();
  const start = page.indexOf('data-card="' + name + '"');
  assert.ok(start >= 0, "the card " + name + " is on the page");
  const end = page.indexOf('<div class="dc" data-card="', start);
  return page.slice(start, end > start ? end : undefined);
}

const PLATE = {
  phone: {
    walletName: "Klever Wallet app",
    connectLabel: "Connect Klever Wallet app",
    bestTitle: "Works best in the Klever Wallet app",
    bestLine: "Open KunaiKash in the app’s Browser tab. Other wallets are not supported.",
    noWalletTitle: "Open KunaiKash in the Klever Wallet app",
    getText: "Get the Klever Wallet app",
    otherLine:
      "This browser has a wallet, but it is not the Klever Wallet app. KunaiKash connects only with Klever, so signing, deposits and withdrawals work as they should. Nothing was signed.",
    otherStep1: "Open the Klever Wallet app and go to its Browser tab.",
    otherStep2: "Open this site there and tap Connect wallet.",
  },
  desktop: {
    walletName: "Klever Extension",
    connectLabel: "Connect Klever Extension",
    bestTitle: "Works best with the Klever Extension",
    bestLine: "KunaiKash connects only with the Klever Extension. Other wallet extensions are not supported.",
    noWalletTitle: "We can’t find the Klever Extension",
    getText: "Get the Klever Extension",
    otherLine:
      "Another wallet extension answered in this browser, not the Klever Extension. KunaiKash connects only with the Klever Extension, so signing, deposits and withdrawals work as they should. Nothing was signed.",
    otherStep1: "Switch the other wallet extension off for this site, or use a browser profile without it.",
    otherStep2: "Install or unlock the Klever Extension, then try again.",
  },
};

test("#unsupported: sealed with a wallet the page does not support, or a connect asked for with one, in any phase", () => {
  assert.equal(stateOf(UNSUPPORTED), "unsupported");
  assert.equal(stateOf(Object.assign({}, UNSUPPORTED, { asked: true })), "unsupported");
  assert.equal(stateOf(UNSUPPORTED, CLOSING), "closing", "not asked yet, a closing contract shows its own state");
  assert.equal(stateOf(Object.assign({}, UNSUPPORTED, { asked: true }), CLOSING), "unsupported", "asked, it says the wallet is not supported");
  assert.equal(stateOf(CONNECT), "connect");
  assert.equal(stateOf(NOWALLET), "nowallet", "no wallet is still the no-wallet state");
});

test("next to #unsupported the header offers no Connect and no address, as next to #nowallet", () => {
  const withAddress = Object.assign({}, UNSUPPORTED, { asked: true, address: f.address(7) });
  const vm = vmOf(withAddress);
  assert.equal(vm.card, "unsupported");
  assert.equal(vm.showConnect, false);
  assert.equal(vm.showAddr, false);
  assert.equal(vmOf(CONNECT).showConnect, true);
});

test("the words of the connect, no-wallet and not-supported cards are the plates', on a phone and on a desktop", () => {
  for (const kind of ["phone", "desktop"]) {
    for (const wallet of [CONNECT, NOWALLET, UNSUPPORTED]) {
      const vm = vmOf(wallet, kind === "phone");
      for (const key of Object.keys(PLATE[kind])) assert.equal(vm[key], PLATE[kind][key], kind + " " + key);
    }
  }
});

test("the card each state shows, and the one sentence the live region says for it", () => {
  for (const kind of ["phone", "desktop"]) {
    const phone = kind === "phone";
    assert.equal(vmOf(NOWALLET, phone).card, "nowallet");
    assert.equal(vmOf(NOWALLET, phone).announce, PLATE[kind].noWalletTitle);
    assert.equal(vmOf(UNSUPPORTED, phone).card, "unsupported");
    assert.equal(vmOf(UNSUPPORTED, phone).announce, "This wallet is not supported");
    assert.equal(vmOf(CONNECT, phone).announce, "Withdraw your final balance");
  }
});

test("the connect card holds the plate's notice above a button named for the wallet, and the old button's words are gone", () => {
  const connect = card("connect");
  assert.ok(connect.includes('<span data-text="bestTitle" style="font-size: 14px; font-weight: 700; color: #fff;"></span>'));
  assert.ok(connect.includes('<span data-text="bestLine" style="font-size: 12.5px; line-height: 1.45; color: #c3c9ea;"></span>'));
  assert.ok(connect.includes("background: rgba(123,60,255,.14); border: 1px solid rgba(160,120,255,.55);"), "the plate's box");
  assert.ok(connect.includes('<button type="button" class="wd-main" id="connect-main" data-text="connectLabel"'));
  const intro = connect.indexOf("this page does not need our server.");
  const notice = connect.indexOf('data-text="bestTitle"');
  const button = connect.indexOf('id="connect-main"');
  assert.ok(intro > 0 && intro < notice && notice < button, "the notice sits between the introduction and the button");
  assert.ok(!connect.includes("Connect Klever Wallet"));
});

test("the no-wallet card has the plate's title and its get button, which links to the Klever site, and keeps its own check-again button", () => {
  const nowallet = card("nowallet");
  assert.ok(nowallet.includes('data-text="noWalletTitle"'));
  assert.match(nowallet, /<a class="wd-main" href="https:\/\/klever\.io" target="_blank" rel="noopener" data-text="getText" style="[^"]*"><\/a>/);
  assert.ok(nowallet.includes('id="check-wallet">I installed it: check again</button>'));
  assert.ok(!nowallet.includes("Open this page in a browser with Klever Wallet"), "the old title is gone");
  assert.ok(!nowallet.includes("Get Klever Wallet"), "the old button is gone");
});

test("the not-supported card: NOT CONNECTED, its title, the reason, WHAT TO DO in two steps, the get button and Done, try again", () => {
  const other = card("unsupported");
  assert.ok(other.startsWith('data-card="unsupported" hidden>'), "it is hidden until the page shows it");
  assert.ok(other.includes('<span class="wd-cap" style="color: #fbbf24;">NOT CONNECTED</span>'));
  assert.ok(other.includes(">This wallet is not supported</span>"));
  assert.ok(other.includes('data-text="otherLine"'));
  assert.ok(other.includes('<span style="font-size: 11px; letter-spacing: .14em; color: #9aa9d6;">WHAT TO DO</span>'));
  assert.match(other, />1<\/span><span data-text="otherStep1" style="[^"]*"><\/span>/);
  assert.match(other, />2<\/span><span data-text="otherStep2" style="[^"]*"><\/span>/);
  assert.ok(other.indexOf("WHAT TO DO") < other.indexOf('data-text="otherStep1"'));
  assert.match(other, /<a class="wd-main" href="https:\/\/klever\.io" target="_blank" rel="noopener" data-text="getText" style="[^"]*"><\/a>/);
  assert.ok(other.includes('<button type="button" class="wd-sec" id="check-unsupported">Done, try again</button>'));
  assert.ok(other.indexOf('data-text="getText"') < other.indexOf("Done, try again"), "the get button comes first");
});

test("every binding of these three cards is filled by the view model of its state, so no text stays empty", () => {
  const states = { connect: vmOf(CONNECT), nowallet: vmOf(NOWALLET), unsupported: vmOf(UNSUPPORTED) };
  for (const name of Object.keys(states)) {
    const keys = [...card(name).matchAll(/data-(?:text|show|href)="([^"]+)"/g)].map((match) => match[1]);
    assert.ok(keys.length > 0, name + " has bindings");
    for (const key of keys) assert.ok(states[name][key] !== undefined && states[name][key] !== null, name + ": " + key + " is filled");
  }
});
