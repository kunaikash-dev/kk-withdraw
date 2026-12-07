# Withdraw your final balance (KunaiKash)

A static page for a player of a closed KunaiKash casino contract. It looks for the player's address in every closed
contract of its config and claims a final balance with the contract's `claimFinal` endpoint, straight from the
contract to the player's wallet. It talks to two things only: the player's Klever wallet (the Klever Extension in a
desktop browser, or the browser inside the Klever Wallet app on a phone, and no other wallet, see "Which wallets work"),
and the public Klever node and API of each contract's network. Besides them it reads its own files and the published
list of final balances at the URL `contracts.json` names for a contract (this page's own site, where the procedure below
publishes it), which it checks against the chain. There is no casino server behind it, no library, no build step and no
dependency.

## Files

| File | What it is |
|---|---|
| `index.html` | The page. It loads `style.css`, `core.js` and `page.js` from its own folder and nothing else. |
| `core.js` | The logic without the page: the config and the link, the contract's views, which wallet it is talking to, the `claimFinal` call and its fee, and what the page shows in each state. |
| `page.js` | The page in the browser: it reads `contracts.json`, the wallet and the contract, and fills `index.html`. |
| `style.css` | The look, from the design plate, and the fonts. Narrower than the plate's phone (390 px), the Withdraw label beside the logo gives way, so the bar fits the screen down to 300 px. Below 390 px, and in two columns up to about 974 px, the balance's big amount shrinks with the window, so a seven-digit balance with six decimals fits its card; a longer one wraps. |
| `contracts.json` | The config per contract. |
| `fonts/` | Archivo Black, IBM Plex Mono and IBM Plex Sans (latin), each with its licence (`OFL.txt`). |
| `scripts/final-balances.js` | For the owner, between A8 and A9: writes the published list from A8's export and compares a published list with the hash on chain (see "Publishing the final balances"). The page does not load it. |
| `tests/` | The tests: `npm test`, which is `node --test`. They run offline. |
| `.nojekyll` | So GitHub Pages serves the files as they are. |

## What the page shows

The page reads the contract's `status` first. Until the final balances are sealed, it says so and sends the player to
the casino site; once they are sealed, it connects the wallet and offers the claim.

| The contract | The page |
|---|---|
| open or closing | Withdraw on the casino site (its withdraw screen), with a countdown to the freeze when one is set. |
| open or closing, and paused | Withdrawals are paused: the contract refuses the casino site's withdrawals during a pause, so the page does not send the player there. A closing contract keeps its countdown to the freeze. |
| frozen, no seal yet | The site stopped at the freeze; the final balances are being sealed. |
| a seal in its 24-hour veto window | Claims open at the end of the window, with a countdown. The sealed list is already shown. |
| sealed | Connect the Klever Extension (on a phone, the Klever Wallet app); then the final balance of that address and one button to withdraw it in full, unless the published list does not match the chain (see "The page checks it too"). |

After the button: approve it in the wallet, wait for the network, done (with the transaction when the page has its
hash, and the time the network confirmed it; when the contract's own record is what showed it, the time the page saw
that). The done card says "Nothing more is held for this address" only when the page knows it: see "Every contract"
below. Cancelled in the wallet,
or refused by the network: the button comes back ("Try again"; not for a contract whose published list does not match
the chain, see "The page checks it too"), the balance is untouched, and the line under the card
says why (for example that the wallet holds too little for the fee). Sent but not confirmed within two minutes, or sent
by a wallet that gave no transaction hash back: the page says so, links the transaction on KleverScan when it has its
hash, offers no Try again, and keeps checking until the network or the contract decides. A wallet that has not signed
within 90 seconds of the press on Withdraw (it never answered the approval, or hung before it): the page says "Klever
Wallet did not answer" and offers Try again (with the same exception), as nothing was sent; if the wallet still answers
later, the page goes on with that answer, unless Try again was pressed in the meantime or the page found since that the
contract's published list does not match the chain, so a claim is never sent twice. An address with no final
balance, or one that already withdrew it, sees "Nothing to claim". A browser without a Klever wallet sees how to get one,
and a browser whose wallet is neither the Klever Extension nor the Klever Wallet app's browser sees "This wallet is not
supported" and what to do (see "Which wallets work").

All dates are in UTC. All amounts are written in full, at the token's precision. A screen reader hears one sentence
when the card changes; the countdown is not read out.

### Every contract

The page reads the `status` of every contract in `contracts.json`: closed ones, and one that is open or closing. After connecting, it reads the address's final
balance (`finalOf`) in every contract that has a sealed list (in its 24-hour check, or sealed).

- The big card shows the selected contract, named in its caption ("Your final balance · Testnet 1"). After
  connecting, the selected contract is the first one, in the order of `contracts.json`, with a balance to claim; a
  contract chosen by the link stays selected when it has one. With no balance to claim anywhere, a balance still in
  its 24-hour check is selected, and that contract's state is shown.
- Under the Withdraw button, "In the other contracts" lists every other contract: a Withdraw button with the
  amount where the address holds a balance (it selects that contract), "Nothing to claim" where it holds none or the
  page's claim there went through, the contract's state (Open, Closing or Frozen; Paused or Closing, paused during a
  pause) where there is no sealed list yet, "Reading" while its status or the balance is still being read, and "Not
  readable" when either could not be read.
- After a claim, the done card shows the same block, so each contract says its own. It says "Nothing more is held for
  this address" only when every other contract has a sealed list that was read and holds nothing for the address (or
  the page's claim there went through). A contract without a sealed list yet (open, closing, frozen, also paused), or
  one still being read or not readable, may still hold something, and then the sentence is left out. It is never said
  after a claim through a link to a contract outside `contracts.json`, as the page then looks in that contract alone. Nowhere is there a
  Withdraw button without an amount, or with an amount of zero.
- Under each contract's name, in the selector and in those rows, a line says when it closes or closed, from the
  contract's own freeze time on chain (`freezeAt` of `status`, in UTC): "closes 4 Mar 2027" while it is closing,
  "closed Mar 2027" once it is frozen, in its 24-hour check or sealed, paused or not. While it is open, or its status is
  not read yet or not readable, there is no line. `closed` in `contracts.json` is never shown.
- "Nothing to claim" is shown only when no contract holds a balance for the address, and only once every contract
  was read.
- In the right column, "Contracts" selects the contract the two panels below describe: its state, address,
  token, network and sealed list. The big card follows the selection, with one exception: while another contract holds
  a balance, a sealed contract that holds nothing for the address changes only the panels, and the card stays on the
  balance. A contract that is not sealed yet shows its closing, frozen or 24-hour state when selected.
- With one contract in `contracts.json`, neither the other-contracts block nor the selector is shown.

## Which wallets work

The page connects to two wallets only: the Klever Extension in a desktop browser, and the browser inside the Klever Wallet
app on a phone. Any other wallet that answers as a Klever wallet (it sets `window.kleverWeb` too) is refused. The page does
not connect it and asks it nothing: not to initialize, not for its address or a balance, not to sign, not to broadcast, and
nothing is written on it (not even the provider). It shows "NOT CONNECTED / This wallet is not supported" and what to do.
The rule and the words are the casino site's, from its connect plates of canvas v274 (`LoginDesktop` and `LoginMobile`).

| Wallet | What the page reads (`walletKind` in `core.js`) |
|---|---|
| The Klever Extension | `window.kleverWeb.isKlever` is `true`, and at least one mark the extension sets beside it in the same injection: an EIP-6963 announcement (named `Klever Wallet`, or with the rdns `io.klever`), a `window.kleverHub` with `initialize` and `onAccountChanged`, or a `window.buyProvider` whose `isKlever` is `true`. |
| The Klever Wallet app's browser | A user agent that contains `Klever Browser`, and a `kleverWeb` with `signMessage` and `initialize` or `getWalletAddress`. Nothing else of the app's object is asked. |
| Anything else with `window.kleverWeb` | Not supported. An ordinary phone browser with a `kleverWeb`, or a `kleverWeb` with `isKlever` and no other mark, is refused. |
| No `window.kleverWeb` | No wallet: "We can't find the Klever Extension" (on a phone "Open KunaiKash in the Klever Wallet app"), with a link to the Klever site. |

The page listens for the EIP-6963 announcements from load, and asks every wallet to announce itself (`eip6963:requestProvider`)
when it checks. It checks when it loads, when the player presses Connect or Withdraw, and when he presses "check again" or
"Done, try again". What another wallet put on the page stays there until the page is loaded again, so "Done, try again"
with that wallet still there loads the page again. `connectWallet` checks again before it touches the wallet, and the claim
asks only the object it checked (a wallet that takes its place while the page connects is refused), so the claim path is
covered whatever the page did before.

**This is not a security measure.** A page cannot prove which software made these objects: any extension can set the same
fields and announce the same name, and any browser can send any user agent. The rule keeps the page from talking to wallets
it was never built or tested against, and nothing more. What protects a claim is the wallet's own screen, which shows the
transaction before it is approved, and the contract, which pays a sealed balance only to its own address.

The notice above the Connect button, the button's name ("Connect Klever Extension", on a phone "Connect Klever Wallet app"),
and the no-wallet and not-supported cards carry the plates' words as they are. A window under 900 px gets the phone's words
(the casino site's own rule for its phone screens), a wider one the desktop's. Connecting here reads an address and signs
nothing, so the plates' "Nothing was signed" is true on this page as well.

Connecting still needs `initialize` and `getWalletAddress` on the wallet, as it did before this rule: the app's check
admits a `kleverWeb` that has only one of them (nothing else of the app's object was ever measured), and a connect on such
an object then fails with its own message.

## contracts.json

```json
{
  "default": "<the contract used without a link parameter>",
  "networks": {
    "testnet": { "node": "https://node.testnet.klever.org", "api": "https://api.testnet.klever.org", "explorer": "https://testnet.kleverscan.org" },
    "mainnet": { "node": "https://node.mainnet.klever.org", "api": "https://api.mainnet.klever.org", "explorer": "https://kleverscan.org" }
  },
  "contracts": {
    "<contract address>": {
      "name": "Testnet 1",
      "closed": "2026-12",
      "network": "testnet",
      "contract": "<contract address>",
      "token": { "id": "TKUNAI-125X", "label": "TKUNAI" },
      "precision": 6,
      "node": "https://node.testnet.klever.org",
      "api": "https://api.testnet.klever.org",
      "site": "https://play.test.kunaikash.com",
      "finalBalances": null
    }
  }
}
```

- `networks` holds the public node, API and explorer of each network. Only `testnet` and `mainnet` exist.
- `contracts` lists every contract, closed or still to close, in the order the page shows them and looks for a
  balance in.
- An entry is keyed by its contract address, in lowercase, and `contract` repeats it.
- `name` is the contract's name on the page, 1 to 40 characters, different for every entry.
- `closed` is optional: the year and month it closed, `YYYY-MM`, for whoever reads the file, or `null` (or left out)
  for a contract that has not closed yet. The page does not show it: it writes "closes 4 Mar 2027" or "closed Mar
  2027" from the contract's freeze time on chain, so where the two differ the chain wins.
- `token.id` is the play token's id, `token.label` the name shown next to amounts, `precision` its decimals.
- `node` and `api` must be the node and the API of the entry's network.
- `site` is the casino site. The page links to its withdraw screen (`<site>/withdraw`) while the contract is not sealed.
- `finalBalances` is the URL of the published `final-balances.json` of the closing procedure, or `null` while there
  is none. With a URL, the sealed list offers it for download. The closing procedure publishes it in this repository
  as `final-balances/<contract address>.json`: the `balances` array of its export, unchanged and in its order (the
  sealed hash follows that order), so the URL is
  `https://kunaikash-dev.github.io/kk-withdraw/final-balances/<contract address>.json` (see "What this repository
  publishes" below).
- `default` names the entry selected before a wallet is connected, when the link names no contract. While a contract
  is closing, make it the default, so a visitor sees its closing state and the link to the casino site first.

The page checks the file before it does anything else: a Klever address with a valid checksum, a name, a close month
in `YYYY-MM` when there is one, a token id, a whole precision from 0 to 18, and https URLs only, without a user (`node`, `api`,
`explorer` and `site` also without a query or fragment). A bad entry stops the page
with the reason on screen.

### Adding a contract

Only a contract with `claimFinal` belongs in the list (protocol 6 and later). It may be added as soon as it is launched:
while it is open the page sends a visitor to the casino site, and it follows the contract through its close by itself.
Add one entry inside `contracts`, after the last one (with a comma between the two), replace both `<new contract
address>` with the deployed address in lowercase, and set its name. `closed` stays `null` until it closes; setting the
month then is optional, as the page reads it from the chain:

```json
    "<new contract address>": {
      "name": "Testnet 2",
      "closed": null,
      "network": "testnet",
      "contract": "<new contract address>",
      "token": { "id": "TKUNAI-125X", "label": "TKUNAI" },
      "precision": 6,
      "node": "https://node.testnet.klever.org",
      "api": "https://api.testnet.klever.org",
      "site": "https://play.test.kunaikash.com",
      "finalBalances": null
    }
```

If that contract uses another play token, set `token` and `precision` to it. If it runs on mainnet, set `network` to
`mainnet` and `node` and `api` to the mainnet ones above. Set `default` to the contract a visitor should see first
before connecting. `npm test` checks the file.

Before that entry exists, the page already works for the new contract through the link (below):
`?contract=<new contract address>&token=TKUNAI-125X&network=testnet`.

## The link

- No parameter: every entry, the `default` one selected.
- `?contract=<address>` of an entry in `contracts.json`: every entry, that one selected. A `token=` or `network=` next to
  it changes nothing.
- `?contract=<address>` of a contract that is not in `contracts.json`: only together with `token=<token id>` and a
  `network=` that one of the listed contracts uses (today only `testnet`; `mainnet` once a mainnet contract is listed).
  The page then looks in that contract alone, shows a warning with the contract's whole address in groups of four, and
  builds no claim until the player ticks that he compared it with the one the casino published. The token's precision
  is read from the network's API.
- The node and the API always come from the config's network. `node=` or `api=` in a link is ignored.

## The claim

`claimFinal` takes no arguments and no tokens. It pays the caller's sealed final balance, in full, to the caller, and
marks it claimed. A second call is refused, and so is an address that is not in the sealed list. It works only once the
contract is `SEALED` (the veto window has passed). A pause of the contract does not block it.

The page builds the call the Klever extension expects: transaction type 63, payload `{ address: <contract>, scType: 0 }`,
and data the base64 of the text `claimFinal` (`Y2xhaW1GaW5hbA==`). Before it connects, it sets the extension's
provider to `{ api, node }` of the contract's network. Right before the claim it reads the wallet's address again; if
it changed, the page shows that address's balance and builds nothing.

From the press on Withdraw to the wallet's signature the wallet has 90 seconds (`runClaim` in `core.js`, the wait set
in `page.js`). Without a signature by then the claim is `noanswer`: nothing was broadcast, and Try again starts a new
request. The first request still runs in the wallet: when it answers after all, `lateClaim` hands the answer to the page,
which takes it only while it still holds that unanswered claim, marking it on its way in the same turn, and drops it
once Try again replaced it. A late signature is broadcast once and followed like any other; a broadcast after a timely
signature is never cut off. Right before any broadcast, in time or late, the page has the last word (`mayBroadcast`):
when it found since the press that the contract's published list does not match the chain, the approved claim is
withheld and nothing is sent (the owner's decision of 7 Dec 2026: the block wins).

### Who pays the fee

The player pays the fee. The estimate is 12 368 148 KLV minor units (`CLAIM_FEE_KLV` in `core.js`, the `claimFinal`
row of the contract repository's fees table). The page adds a fifth and rounds up to a whole minor unit (14 841 778).
A wallet that holds that much KLV pays in KLV: the extension builds the transaction with no fee argument.

A wallet with less KLV pays in the play token through the KDA fee pool, as the casino does when KLV is short. The page
reads the pool at `GET <api>/v1.0/assets/pool/<token id>` and uses `data.pool`: `active`, `fRatioKDA`, `fRatioKLV` and
`klvBalance`. The token amount is the KLV figure above times `fRatioKDA`, divided by `fRatioKLV`, with the remainder
dropped (the division of klever-go `kdaFeesPool` `compute`). The pool must be active, both ratios positive, and
`klvBalance` must cover the KLV figure. The page then passes `{ kdaFee: <token id> }` as the third argument of
`buildTransaction`.

The KLV balance comes from the extension's `getBalance`, the token balance from `getAssetBalance`; an extension error
saying the account does not have that asset counts as zero. With neither enough KLV nor enough of the token, nothing is
built, and the line under the card says:

> The wallet does not hold enough KLV for the fee, and not enough of the play token to pay it through the fee pool. Nothing was sent.

After the broadcast the page asks the API for the transaction (`GET <api>/v1.0/transaction/<hash>?withResults=true`)
every 6 seconds until it says `success` or `fail`, for two minutes by the clock. If neither has come by then and
`finalOf` does not read claimed either, the claim is not confirmed yet: the page links the transaction on KleverScan,
offers no Try again, and asks the API and `finalOf` again every 30 seconds until one of them decides. A broadcast the
node refuses (an answer with an error and no hash) sent nothing: the claim failed, the line under the card gives the
node's reason, and Try again is safe. A wallet that gives neither a usable hash nor a refusal back may still have sent
the claim: it is not confirmed yet from the start, and `finalOf` alone decides it. After a claim the page reads the balance again, and of the sealed list only `stillOwed`.

## The contract's views the page reads

All through `POST <node>/vm/query`, at the node of each contract's network: `status` in every contract, `finalOf`
after connecting in every contract with a sealed list, and the four views of the sealed list for the contract the
panels show. Every request, to `contracts.json`, the node, the API or the published list, gives up after 15 seconds, the reading of its
answer included; a contract that could not be read shows why, with Try again. The public node and API allow about ten
requests a minute per address, so an answer of 429 (too many requests) is asked again after 5, 10 and 20 seconds, and
when a countdown runs out the page reads only the contract's status again (every 30 seconds until it changes, keeping
the countdown when a read fails), plus `finalOf` when there is a list it was not read for. A seal sealed again since
(its veto end changed) has its list and the balance read anew; a seal cancelled since drops both and shows the frozen
state, which the page reads again only when it is reloaded.

| View | For |
|---|---|
| `status` | State, freeze time, veto end, paused, protocol: one read decides what the page shows. |
| `finalOf(address)` | Whether the address is in the list, its amount, and whether it was claimed. |
| `pendingCount` | The number of players in the sealed list. |
| `pendingTotal` | The sealed total. The contract keeps no separate view of it: a seal must equal the pending total, and no upload is accepted once a seal is pending, so the two are the same from the seal on. |
| `stillOwed` | What is still to claim. It starts at the sealed total and goes down with every claim. |
| `sealedHash` | The hash of the sealed list. |

## Check your balance against the published list

The signers publish `final-balances.json` next to the sealed hash. It is a JSON array of objects:

```json
[{ "address": "klv1...", "amount": "15" }]
```

`address` is the bech32 text (hrp `klv`, 62 characters). `amount` is a decimal string of minor units, not a display
amount. Find the object whose address is yours: that amount is what `claimFinal` pays you once the contract is
`SEALED`.

The sealed hash follows the array order, so do not sort the file. An empty list hashes to SHA-256 of zero bytes,
`e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855`. A list that is not empty is split into pages of 16
entries; the last page may be shorter. Each entry is the 32 address bytes followed by the amount as 8 bytes,
big-endian, with nothing between them. A page hash is SHA-256 of that page. The running hash starts as 32 zero bytes,
and after each page it is SHA-256 of the previous running hash followed by the page hash. The last running hash must
equal `sealedHash` of the contract; it does only when the file is the list the signers sealed. `listHash` in `core.js`
computes it this way, and `scripts/final-balances.js check` uses it (see "Publishing the final balances" below).

### The page checks it too

From the seal on (the 24-hour check included), each time the page reads a contract's sealed list it also fetches the
published list (the entry's `finalBalances`, not from the browser's cache), hashes it as above, and compares it with
`sealedHash` (`checkPublishedList` in `core.js`). The sealed list panel then says one of:

- "Checking the published list against the chain…" while it does.
- "Verified against the chain:" and the hash, when the list hashes to the sealed hash. Nothing else is ever "verified".
- "Not checked yet:" and why, with Check again, when the list is missing or could not be fetched or read (a list
  pushed a minute ago may not be served yet). Without a `finalBalances` URL: "Not checked yet: no list is published for
  this contract yet.", without Check again; for a contract from a link, which never has a list here: "Not checked:
  this page has no published list for a contract outside its list."
- "The published list does not match the chain" and why, when it hashes to another hash, or is not JSON, or is not a
  list of final balances (the format above: an array, every address a Klever address, every amount a decimal string
  that fits 8 bytes, no address twice). Then the card of that contract shows the balance and the seal, and instead of
  the Withdraw button (and of Try again after a claim that did not go through or got no answer): "This page does not
  offer the withdrawal", why, and that the balance stays in the contract with no deadline. In the rows of the other
  contracts it reads "List does not match", without a button. A claim that was already sent is still followed; an
  approval that comes in after the mismatch was found, in time or late, is not sent.
  The contract itself does not depend on the file: "Without this page" below still
  works.

## Without this page

In Klever Wallet or on KleverScan, call the contract's endpoint `claimFinal` with no arguments and no tokens, signed
by the address you played with. Your full final balance comes back to that address. There is no address argument, so
nobody can claim for someone else.

## Fonts

The page serves its own fonts from `fonts/` and loads nothing from a font service: Archivo Black, IBM Plex Mono
(regular and bold) and IBM Plex Sans, latin only. All three are under the SIL Open Font License 1.1; the licence is in
`OFL.txt` beside each font.

## Tests

```sh
npm test
```

Plain `node --test`, no dependency, no network: the node, the API and the wallet are fakes. The tests cover the
config and the link rules, the claim call and both fee routes, the claim's failures (a wallet that cannot connect, a
balance that cannot be read, a broadcast that fails, a transaction the network refused) with the reason the page shows
for each, following a sent claim to its verdict on a fake clock (`followClaim`: confirmed, refused, not confirmed in
time, decided by `finalOf`, replaced, without a hash), which wallet the page talks to (the Klever Extension by each of its
marks, the Klever Wallet app's browser, and every other wallet that answers as Klever refused with nothing called or
written on it, a missing wallet, an ordinary phone browser with a `kleverWeb`), the connect, no-wallet and not-supported
cards with their words on a phone and on a desktop, requests that give up (a stalled answer included) or meet a 429,
a paused contract, the frame check, the reads of the
views, the state the page shows for every case, every contract (the reads in each, the selection, the other-contracts block, the selector, and
"Nothing to claim" only with no balance anywhere), the line under each contract's name per phase from its freeze time
on chain (`tests/close-month.test.js`), the done screen with two contracts (both empty, one or both with a balance, one
paused: `tests/done.test.js`), the button back after a refusal and never while a claim may be on its way
(`tests/retry.test.js`), the list hash against the play site's pinned vector and `scripts/final-balances.js` (publish and
check, on fakes: `tests/final-balances.test.js`), the page's own check of the published list (verified, mismatch, missing,
wrong format, and no claim button on a mismatch: `tests/list-check.test.js`), a wallet that never answers (90 seconds,
a late answer taken once or dropped: `tests/no-answer.test.js`), the amounts and the dates, the markup
against the design plate
(and the rules below its 390 px phone and just past the switch to two columns),
and the files themselves (nothing loaded from another host, no inline script or event handler, every loaded file
present, a licence beside every font).

## What this repository publishes

Besides the page, this repository publishes the final balances of each closed contract, as
`final-balances/<contract address>.json`. That puts every address's final balance of a closed contract on GitHub: a
deliberate exception, decided on 14 November, to the rule that keeps a running deployment's balances off GitHub. The
list is the public proof players check against the sealed hash, and every amount in it can already be read on chain
through `finalOf`.

### Publishing the final balances (between A8 and A9)

The owner publishes the list between A8 of the closing procedure (the final balances are uploaded) and A9 (they are
sealed), from A8's export `runs/launch-<run>/finalbalances.json` in the casino repository. The page reads the list
through the entry's `finalBalances` in `contracts.json`: `validateConfig` in `core.js` accepts `null` or an https URL,
and `panelModel` makes it the link "Download final-balances.json" of the sealed list. From this repository:

1. Write the list and set its URL:

   ```sh
   node scripts/final-balances.js publish <casino repository>/runs/launch-<run>/finalbalances.json https://kunaikash-dev.github.io/kk-withdraw/final-balances/<contract address>.json
   ```

   It checks A8's export first, as A8 did: its contract is in `contracts.json`, every balance is an address and a
   whole amount that fits 8 bytes, no address twice, and its `count`, `total` and `hash` agree with its own balances.
   Then it writes `final-balances/<contract address>.json` (A8's `balances`, unchanged and in their order, one per
   line) and sets that entry's `finalBalances` to the URL, which must end in `/final-balances/<contract address>.json`.
   When any check fails it writes nothing.
2. Compare it with the chain before it is pushed:
   `node scripts/final-balances.js check <contract address> --file final-balances/<contract address>.json`. Before the
   seal it compares with `pendingHash`, the hash of the list A8 uploaded. It must say "matches pendingHash" (exit 0).
   On a mismatch (exit 1) do not push and do not seal: the export is not the list on chain.
3. `npm test`, then commit `final-balances/<contract address>.json` and `contracts.json` together, and push. GitHub
   Pages serves them a minute or so later.
4. `node scripts/final-balances.js check <contract address>` compares the published file at the URL: "matches
   pendingHash" again. Then A9 may seal.
5. After A9 the same command compares with `sealedHash`, in the 24-hour check and after it: run it once more. The page
   itself now shows "Verified against the chain" under the sealed list; on a mismatch it offers no withdrawal from that
   contract (see "The page checks it too").

`check` only reads: the contract's `status`, `pendingHash` or `sealedHash` at the node of `contracts.json`, and the
list. Exit 0: it matches. Exit 1: it does not, or the file is not a list of final balances. Exit 2: it could not
compare (`contracts.json`, the list or the node could not be read, the pending hash is not finished, or the contract has
not frozen).

## Hosting

GitHub Pages, from the branch `main`, folder `/` (root). Every path in the page is relative, so it works under
`https://<owner>.github.io/<repository>/` as well as on its own domain.

The page does not run inside a frame of another page, where a page laid over it could steer the clicks: it says so and
links to itself, to be opened in a tab of its own. GitHub Pages cannot send a header that forbids framing, so the page
checks it itself.
