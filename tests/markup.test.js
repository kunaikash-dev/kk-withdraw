"use strict";
// The page's markup and styles against the design plate WithdrawDesktop v273: the words of its cards,
// the block of the other contracts, the selector of contracts, and the rules they need.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const html = () => fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const css = () => fs.readFileSync(path.join(ROOT, "style.css"), "utf8");

// The markup of one card: from its data-card attribute to the next card.
function card(name) {
  const page = html();
  const start = page.indexOf('data-card="' + name + '"');
  assert.ok(start >= 0, "the card " + name + " is on the page");
  const end = page.indexOf('<div class="dc" data-card="', start);
  return page.slice(start, end > start ? end : undefined);
}

function phoneRules() {
  const match = /@media \(max-width:900px\)\{([\s\S]*?)\n\}/.exec(css());
  assert.ok(match, "style.css has the phone rules");
  return match[1];
}

test("#connect: the plate's words, the page looks in every closed contract, and no freeze time", () => {
  const connect = card("connect");
  assert.ok(
    connect.includes(
      "The casino has closed. What you had in it at that moment is your final balance, sealed on chain. This page looks in every closed KunaiKash contract for your address. It stays yours, with no deadline. You claim it yourself, straight from the contract to your wallet: this page does not need our server."
    )
  );
  assert.ok(!connect.includes("freezeText"));
});

test("#none: the plate's title and words, for every closed contract", () => {
  const none = card("none");
  assert.ok(none.includes(">This address has no final balance</span>"));
  assert.ok(
    none.includes(
      "The page looked in every closed KunaiKash contract. Either this address had nothing in the casino when it closed, or its balance has already been withdrawn. Played with another address? Switch to it in Klever Wallet and connect again."
    )
  );
  assert.ok(!none.includes("freezeText"));
});

test("#balance names its contract and holds the block of the other contracts, with the plate's row", () => {
  const balance = card("balance");
  assert.ok(balance.includes('<span class="wd-cap" style="color: #5fd39c;">Your final balance · <span data-text="cName"></span></span>'));
  assert.ok(balance.includes('<div data-show="showOthers" hidden style="display: flex; flex-direction: column; gap: 8px; padding-top: 14px; border-top: 1px solid #2c3a7c;">'));
  // The heading reads right with an open or closing contract in the list too (owner, 7 Dec 2026): not "closed".
  assert.ok(balance.includes('<span class="wd-cap">In the other contracts</span>'));
  const row = /<template id="other-row">([\s\S]*?)<\/template>/.exec(html());
  assert.ok(row && balance.includes(row[0]), "the row template sits in the block");
  assert.ok(row[1].startsWith('<div class="wd-oc"><span style="display: flex; flex-direction: column; gap: 2px; min-width: 0;"><span data-o="name" style="font-size: 14px; font-weight: 700; color: #fff;"></span><span data-o="sub" style="font-size: 12.5px; color: #8b97c9;"></span></span>'));
  assert.ok(row[1].includes('<button type="button" class="wd-sec" data-o="pick" style="flex: none; border-color: rgba(95,211,156,.6); color: #5fd39c;"></button>'));
  assert.ok(row[1].includes('<span data-o="text" style="flex: none; font-size: 13px; color: #8b97c9;"></span>'));
});

test("the right column starts with the selector of contracts, and the contract panel names the selected one", () => {
  const page = html();
  const right = page.slice(page.indexOf("<!-- RIGHT"));
  const selector = right.indexOf('<div class="wd-p" data-show="showTabs" hidden>');
  const panel = right.indexOf('<span class="wd-cap">The contract · <span data-text="pName"></span></span>');
  assert.ok(selector > 0 && panel > selector, "the selector comes first, then the contract panel");
  assert.ok(right.includes('<span class="wd-cap">Contracts</span>'));
  assert.ok(right.includes('<div role="tablist" aria-label="Contracts" id="tabs" style="display: flex; flex-direction: column; gap: 6px;"></div>'));
  assert.ok(right.includes('<template id="tab-row"><button type="button" role="tab" class="wd-tab" aria-selected="false"><span data-t="name" style="font-weight: 700;"></span><span data-t="sub" style="font-size: 12.5px; opacity: .8;"></span></button></template>'));
});

test("style.css carries the plate's rules for the other contracts, the selector and the phone", () => {
  const sheet = css();
  assert.ok(sheet.includes(".wd-oc{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 12px;border-radius:14px;background:#0c1336;border:1px solid #1f2a63;min-height:48px}"));
  // The plate writes the tab's look inline; the page keeps it in two rules with the same values.
  assert.ok(sheet.includes(".wd-tab{display:flex;justify-content:space-between;align-items:center;gap:10px;min-height:44px;padding:0 12px;border-radius:10px;font-size:13.5px;cursor:pointer;text-align:left;border:1px solid #1f2a63;background:#0c1336;color:#b3bdff}"));
  assert.ok(sheet.includes('.wd-tab[aria-selected="true"]{border:1px solid #8ea2ff;background:#1a2563;color:#fff}'));
  const phone = phoneRules();
  for (const rule of [".wd-av{display:none!important}", ".wd-oc{flex-wrap:wrap}", ".wd-oc .wd-sec{flex:1 1 100%!important}"]) {
    assert.ok(phone.includes(rule), "phone rule " + rule);
  }
});

test("the card is no live region; one hidden status line says which card is shown", () => {
  const page = html();
  assert.ok(page.includes('<div class="wd-card">'));
  assert.ok(!/class="wd-card"[^>]*aria-live/.test(page), "the card carries no aria-live");
  assert.ok(page.includes('<output id="announce" class="wd-sr" aria-live="polite"></output>'));
  assert.ok(css().includes(".wd-sr{position:absolute;width:1px;height:1px;margin:-1px;padding:0;border:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}"));
});

test("the done card shows its transaction row and the KleverScan link only with a hash", () => {
  const done = card("done");
  assert.ok(done.includes('<div class="wd-row" data-show="hasTx"><span class="wd-k">Transaction</span>'));
  assert.ok(done.includes('<a class="wd-sec" data-show="hasTx" data-href="explorerHref" target="_blank" rel="noopener">View on KleverScan</a>'));
});

test("the refusal inside a frame keeps the page's colours: light text and a light link on the dark page", () => {
  const sheet = css();
  assert.ok(sheet.includes(".wd-framed{margin:0;padding:24px 16px;font-family:'IBM Plex Sans',system-ui,sans-serif;font-size:15px;line-height:1.6;color:#dcd9ed}"));
  assert.ok(sheet.includes(".wd-framed a{color:#b3bdff}"));
  assert.ok(sheet.includes("body{margin:0;background:#0a0f2e}"), "the page behind it stays dark");
});

test("a claim not confirmed yet links its transaction from the pending card, and the warning for a contract outside the list shows its whole address", () => {
  assert.ok(card("pending").includes('<a class="wd-sec" data-show="pendingLink" data-href="explorerHref" hidden target="_blank" rel="noopener">View on KleverScan</a>'));
  const page = html();
  const warning = page.slice(page.indexOf('data-show="foreign"'), page.indexOf('<div class="wd-card">'));
  assert.ok(warning.includes('data-text="contractGrouped"'));
});

test("the avatar in the header carries wd-av, so a phone hides it", () => {
  assert.match(html(), /<span data-show="showAddr" hidden [^>]*><span class="wd-av" data-text="avatar" /);
});

// The plate's phone is 390 px wide, and its bar needs all of it: logo, Withdraw label, network chip and the wallet
// button. Narrower, the label gives way, so the bar stays on one line and the page does not scroll sideways.
test("narrower than the plate's 390 px phone, the Withdraw label beside the logo gives way", () => {
  assert.match(html(), /<span class="wd-pill" style="display: inline-flex; [^"]*">Withdraw<\/span>/);
  const narrow = /@media \(max-width:389px\)\{([\s\S]*?)\n\}/.exec(css());
  assert.ok(narrow, "style.css has rules for a screen narrower than the plate's phone");
  assert.ok(narrow[1].includes(".wd-pill{display:none!important}"), "the label is hidden there");
});

// Narrower than the plate's phone, the balance's big amount shrinks with the screen so that seven digits and six
// decimals still fit inside the card, and a longer one wraps rather than leaving it.
test("narrower than the plate's 390 px phone, the big amount fits a seven-digit balance inside its card", () => {
  const narrow = /@media \(max-width:389px\)\{([\s\S]*?)\n\}/.exec(css());
  assert.ok(narrow, "style.css has rules for a screen narrower than the plate's phone");
  assert.ok(narrow[1].includes(".wd-big{font-size:min(34px,calc((100vw - 66px) / 9.7))!important;overflow-wrap:anywhere}"));
  assert.match(html(), /<span class="num wd-big" data-text="amount" /);
});

// In two columns the left card is narrowest just past the switch at 901 px; there the big amount shrinks too, and
// from about 974 px it keeps the plate's 44 px.
test("in two columns, the big amount fits a seven-digit balance inside its card just past the switch at 901 px", () => {
  const wide = /@media \(min-width:901px\)\{([\s\S]*?)\n\}/.exec(css());
  assert.ok(wide, "style.css has rules for two columns");
  assert.ok(wide[1].includes(".wd-big{font-size:min(44px,calc((100vw - 547px) / 9.7))!important;overflow-wrap:anywhere}"));
});
