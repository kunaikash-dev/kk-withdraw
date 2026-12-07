# Delivery: the round during the close of Testnet 1 (7 Dec 2026)

This note is public with the page: it names no local path and no balance.

## Where it stands

- Published to `main` with the owner's approval of 7 Dec 2026, after the pre-push review below: `a191abc` (16 Nov, the
  Klever-only connect), the commits of items 1 to 4, the fixes the review asked for, and this note.
- Items 6 and 7 of the round (the page checks the published list itself; a wallet that never answers), built from the
  plates the owner accepted on 7 Dec 2026, followed in a second push before claims open, after their own pre-push
  review and the owner's approval (see "Items 6 and 7" below).

## What changed

1. **The close month.** `contracts.json`: Testnet 1 closes in December, so `"closed"` is `"2026-12"`. The page no
   longer shows that value. The line under a contract's name (the selector "Contracts" and the rows "In the other
   contracts", both only with two contracts or more) comes from the contract's own freeze time on chain, per phase:
   "closes 4 Mar 2027" while closing, "closed Mar 2027" once frozen, in its 24-hour check or sealed (paused or not), no
   line while open or while the status is not read or not readable (`closeText` in `core.js`). `"closed"` is optional
   (`null` or left out), so a contract can be listed from its launch; where it differs from the chain, the chain wins.
   The headings no longer say "closed", since the list may hold an open or closing contract: "Contracts" and "In the
   other contracts". The owner's decisions of 7 Dec 2026.
2. **The done screen with two contracts**, as the plate the owner accepted on 7 Dec 2026. The done card carries the
   block of the other contracts, so each contract says its own after a claim. "Nothing more is held for this address"
   stands only when every other contract has a sealed list that was read and holds nothing (or the page's claim there
   went through); a contract without a sealed list yet (open, closing, frozen, also paused), or one still being read
   or not readable, leaves it unsaid, and so does a claim through a link to a contract outside `contracts.json`. A
   contract whose claim went through says "Nothing to claim" in those rows, also before its balance is read again. No
   Withdraw button anywhere without an amount or with zero.
3. **N10, the button back after a refusal.** It already held; it is now pinned by tests: refused in the wallet, refused
   by the node at the broadcast, refused by the network after it, and a read that gives up before anything is sent all
   give Try again with the reason under the card; a claim being approved, waiting for the network, or not confirmed
   within two minutes ("timed out") never does. No code changed for it.
4. **Publishing the final balances between A8 and A9**, prepared, not done: the README section "Publishing the final
   balances (between A8 and A9)" and `scripts/final-balances.js`.
   - The page reads the entry's `finalBalances` in `validateConfig` (`core.js:282-284`: `null` or an https URL) and
     offers it as the download of the sealed list (`panelModel`, `core.js:1328`, the link at `index.html:187`).
   - `publish` checks A8's export as A8 does (its contract, count, total and hash against its own balances), then
     writes `final-balances/<contract>.json` (A8's balances, unchanged and in order) and sets `finalBalances`, both or
     neither; nothing is written when a check fails. `check` hashes the published list (or a file on disk) and
     compares it with `pendingHash` before the seal and `sealedHash` from it, reading only.
   - The hash (`listHash`, `core.js:846`) is the contract's: its `advance_pending_hash` (the contract repository,
     `contract/src/lib.rs:663-694` at the commit the play site's repository pins), and `sealHash` in the play site's
     repository (`src/chain/protocol6/hash.ts:42-55`). A8 writes its export as `finalbalances.json`
     (`launch/testnet/parts-close.ts:69`, shape at `752-755`), recomputes the hash (`734`) and requires `pendingHash`
     to equal it (`837-842`); A9 compares `sealedHash` with the export's hash (`884-892`). Nothing in A9 checks the
     published file: the owner's `check` is that step.
5. **The page run locally against the live testnet contract**, read only: Testnet 1 shows CLOSING with the countdown
   to its freeze and the link to the casino site, at 390 and 1440 px. The browser had no wallet, and its only requests
   were `contracts.json` and one `vm/query` of `status` at the testnet node.

## Items 6 and 7 (the second push)

6. **The page checks the published list against the chain**, from the seal on (the 24-hour check included): each read
   of a contract's sealed list is followed by a fetch of the entry's `finalBalances` (not from the browser's cache),
   hashed as the contract does and compared with `sealedHash` (`checkPublishedList` in `core.js`). The sealed list
   panel says "Checking the published list against the chain…", "Verified against the chain:" with the hash, "Not
   checked yet:" with why and Check again (missing, not fetched, not read; without a URL, no Check again), or "The
   published list does not match the chain" with the reason. Another hash, no JSON, or no list of final balances is a
   mismatch; a missing list blocks nothing. On a mismatch the contract's card keeps the balance and the seal and shows
   "This page does not offer the withdrawal" with the reason instead of the Withdraw button; every claim button is
   disabled, a failed or cancelled claim gets no Try again, and its row under another contract reads "List does not
   match" without a button. A claim already sent is still followed.
7. **A wallet that never answers.** From the press on Withdraw to the wallet's signature it has 90 seconds (`runClaim`,
   the wait set in `page.js`); a broadcast after a timely signature is never cut off. Without a signature by then the
   card says "Klever Wallet did not answer", nothing was sent, and Try again starts a new request. A late answer of the
   first request is taken only while the page still holds that claim, which it marks on its way in the same turn
   (`lateClaim`), and is dropped once Try again replaced it: a claim is never sent twice.

Tests: 237 in all, 19 new (`tests/list-check.test.js` 10, `tests/no-answer.test.js` 9), red before the change, the
one that pins a timely signature not being cut off under a mutation; 29 mutations of the guarded lines, all caught.
Every changed line and branch of `core.js` covered. Run in a browser with the node and the wallet faked: verified,
mismatch (no button, the warning, also at 390 px), not checked yet (404) with Check again, the row "List does not
match"; the wallet silent until 91 s and then "did not answer", a late approval sent once, and Try again followed by
the first approval coming in after all: one broadcast.

## The pre-push review

Local checks, a scanner sweep (semgrep with fixed rulesets, gitleaks, the check for deployment values; no finding),
coverage of every changed line, and three reviews of the frozen diff: a security audit, a code review, and an
independent review of the whole diff. No Critical and no High. What they found, all fixed in this push:

- The claim read `window.kleverWeb` again after the wallet rule had checked it, so a wallet that took its place while
  the page connected was asked to build, sign and broadcast unchecked. The claim now asks only the object it checked,
  and a wallet replaced during the connect is refused as not supported (`connectSurface` in `core.js`).
- After a claim through a link to a contract outside `contracts.json`, the done card said "Nothing more is held".
- `scripts/final-balances.js` could say nothing was written after it had written the list; it now writes both files
  or neither, and says what was written. `check` exited 1 (a mismatch) on an unreadable `contracts.json`; it exits 2.
  Its untested error roads and command line are now tested, every line and branch of it.
- The test that the close line uses UTC only failed for local-time getters east of UTC; it now holds in any zone.
- The README promised more about URLs in `contracts.json` than the code checks; it now says what the code does.
- "Done, try again" on the not-supported card looked at the same wallet object again, and what another wallet put on
  the page stays there until the page is loaded again; with that wallet still there it now loads the page again
  (checked in a browser with such a wallet: the card, the button, a fresh load).

## Tests

`npm test` (`node --test`): 218 tests, 218 pass, 0 fail. Before this round (at `a191abc`): 171.

| File | New tests | Seen red first |
|---|---|---|
| `tests/close-month.test.js` | 6 | Against the code before the change (the month, `closeText` missing, the config's month shown, `closed` required). |
| `tests/done.test.js` | 10 | Against the code before; the one that held already ("both empty") under a mutation. |
| `tests/retry.test.js` | 7 | Every one under a mutation of the line it guards, as the behaviour held already. |
| `tests/final-balances.test.js` | 22 | Against the code before (no script, no hash), or before the review's fix; then each guard under a mutation. |
| `tests/wallet.test.js` | 2 | The wallet replaced during the connect: against the code before the fix. After the connect: it pins that calls stay on the checked wallet, which held already. |

Mutation runs, each on its own copy of the repository: 22 for items 1 to 3, 24 for item 4 and 9 for the review's
fixes. All were caught but two: an https check in the script that the page's own `validateConfig` already makes (the
duplicate is gone), and reading `kleverWeb` again right after the connect, which the connect's own check makes the same
object in that turn. Six existing tests in two files pinned what the owner changed (`tests/multi.test.js`: the config's
month on screen, `closed` required; `tests/markup.test.js`: the headings with "closed"); they now pin the new behaviour.

Also run in a browser with the node and the wallet faked: two contracts, a claim in the first (the done card offers
the second's Withdraw button and does not say "Nothing more is held"), then the second (it says it, and the first
says "Nothing to claim"), at 1440 and 390 px, with no sideways scroll.

## Screenshots

Handed to the owner with the report, not in this repository: `closing-1440.png` and `closing-390.png` (the live
testnet contract, read only) and `live-closing-1440.png` (the published page after the first push);
`built-done-first-1440.png`, `built-done-both-1440.png` and `built-done-both-390.png` (faked answers);
`plate-done-two-contracts-1440.png` and `-390.png` (the plate). For items 6 and 7: `built-list-verified-1440.png`,
`built-list-mismatch-1440.png`, `built-list-mismatch-390.png`, `built-list-unchecked-1440.png`,
`built-list-mismatch-row-1440.png` and `built-noanswer-1440.png` (faked answers), and the plates
`plate-items-6-7-1440.png` and `-390.png`.

## Open

- After the first push the live page was checked, read only: GitHub Pages served the pushed files byte for byte,
  Testnet 1 showed CLOSING with its freeze date, and "not supported" stood in the served `core.js`.
- The play site's runbook writes the list with a one-line `node -e` (`docs/launch-runbook-mainnet.md:215`);
  it gives the same list without the checks. That repository was read only in this round.
- Two points from the review that change the design, so the owner's call, plates first: the wallet cards take their
  words from the window's width (the play site's rule), also when the page knows which wallet answered; and a contract
  in its 24-hour check that holds a balance gets a Withdraw button in the rows of the other contracts, which leads to
  "Claims open on" rather than to a claim (older behaviour, now on the done card too).
