# Delivery: the round during the close of Testnet 1 (7 Dec 2026)

This note is public with the page: it names no local path and no balance.

## Where it stands

- Committed on `main`, not pushed: `a191abc` (16 Nov, the Klever-only connect), the commits of items 1 to 4 below, and
  this note. GitHub publishes the page from `main`, so nothing here is live until the owner writes "approved".
- Items 6 and 7 of the round (the page checks the published list itself; a wallet that never answers) come after
  this, as plates first. If they are not ready well before the freeze, items 1 to 5 go out first and 6 and 7 in a
  second push before claims open.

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
   or not readable, leaves it unsaid. A contract whose claim went through says "Nothing to claim" in those rows, also
   before its balance is read again. No Withdraw button anywhere without an amount or with zero.
3. **N10, the button back after a refusal.** It already held; it is now pinned by tests: refused in the wallet, refused
   by the node at the broadcast, refused by the network after it, and a read that gives up before anything is sent all
   give Try again with the reason under the card; a claim being approved, waiting for the network, or not confirmed
   within two minutes ("timed out") never does. No code changed for it.
4. **Publishing the final balances between A8 and A9**, prepared, not done: the README section "Publishing the final
   balances (between A8 and A9)" and `scripts/final-balances.js`.
   - The page reads the entry's `finalBalances` in `validateConfig` (`core.js:282-284`: `null` or an https URL) and
     offers it as the download of the sealed list (`panelModel`, `core.js:1316`, the link at `index.html:187`).
   - `publish` checks A8's export as A8 does (its contract, count, total and hash against its own balances), then
     writes `final-balances/<contract>.json` (A8's balances, unchanged and in order) and sets `finalBalances`;
     nothing is written when a check fails. `check` hashes the published list (or a file on disk) and compares it
     with `pendingHash` before the seal and `sealedHash` from it, reading only.
   - The hash (`listHash`, `core.js:834`) is the contract's: its `advance_pending_hash` (the contract repository,
     `contract/src/lib.rs:663-694` at the commit the play site's repository pins), and `sealHash` in the play site's
     repository (`src/chain/protocol6/hash.ts:42-55`). A8 writes its export as `finalbalances.json`
     (`launch/testnet/parts-close.ts:69`, shape at `752-755`), recomputes the hash (`734`) and requires `pendingHash`
     to equal it (`837-842`); A9 compares `sealedHash` with the export's hash (`884-892`). Nothing in A9 checks the
     published file: the owner's `check` is that step.
5. **The page run locally against the live testnet contract**, read only: Testnet 1 shows CLOSING with the countdown
   to its freeze and the link to the casino site, at 390 and 1440 px. The browser had no wallet, and its only requests
   were `contracts.json` and one `vm/query` of `status` at the testnet node.

## Tests

`npm test` (`node --test`): 203 tests, 203 pass, 0 fail. Before this round: 171.

| File | New tests | Seen red first |
|---|---|---|
| `tests/close-month.test.js` | 6 | Against the code before the change (the month, `closeText` missing, the config's month shown, `closed` required). |
| `tests/done.test.js` | 9 | Eight against the code before; the one that held already ("both empty") under a mutation. |
| `tests/retry.test.js` | 7 | Every one under a mutation of the line it guards, as the behaviour held already. |
| `tests/final-balances.test.js` | 10 | Against the code before (no script, no hash); then each guard under a mutation. |

Mutation runs, each on its own copy of the repository: 22 for items 1 to 3 and 23 for item 4, every one caught after
one redundant https check in the script (the page's own `validateConfig` makes it) was removed. Two existing tests
pinned what the owner changed (the config's month on screen, `closed` required, and the headings with "closed"); they
now pin the new behaviour.

Also run in a browser with the node and the wallet faked: two contracts, a claim in the first (the done card offers
the second's Withdraw button and does not say "Nothing more is held"), then the second (it says it, and the first
says "Nothing to claim"), at 1440 and 390 px, with no sideways scroll.

## Screenshots

Handed to the owner with the report, not in this repository: `closing-1440.png` and `closing-390.png` (the live
testnet contract, read only); `built-done-first-1440.png`, `built-done-both-1440.png` and `built-done-both-390.png`
(faked answers); `plate-done-two-contracts-1440.png` and `-390.png` (the plate).

## Open

- Push after "approved", with the pre-push review first; then check the live page: the new commit served, Testnet 1
  CLOSING with its freeze date, and the Klever-only connect live ("not supported" in the served `core.js`).
- The play site's runbook writes the list with a one-line `node -e` (`docs/launch-runbook-mainnet.md:215`);
  it gives the same list without the checks. That repository was read only in this round.
- Items 6 and 7.
