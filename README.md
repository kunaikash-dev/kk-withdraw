# Withdraw your final balance (KunaiKash)

A static page for a player of a closed KunaiKash casino contract. It claims the player's final balance with the
contract's `claimFinal` endpoint, straight from the contract to the player's wallet. It talks to two things only: the
Klever Wallet extension in the player's browser, and the public Klever node and API of the contract's network. There
is no casino server behind it, no library, no build step and no dependency.

## Files

| File | What it is |
|---|---|
| `index.html` | The page. It loads `style.css`, `core.js` and `page.js` from its own folder and nothing else. |
| `core.js` | The logic without the page: the config and the link, the contract's views, the `claimFinal` call and its fee, and what the page shows in each state. |
| `page.js` | The page in the browser: it reads `contracts.json`, the wallet and the contract, and fills `index.html`. |
| `style.css` | The look, from the design plate, and the fonts. |
| `contracts.json` | The config per contract. |
| `fonts/` | Archivo Black, IBM Plex Mono and IBM Plex Sans (latin), each with its licence (`OFL.txt`). |
| `tests/` | The tests: `npm test`, which is `node --test`. They run offline. |
| `.nojekyll` | So GitHub Pages serves the files as they are. |

## What the page shows

The page reads the contract's `status` first. Until the final balances are sealed, it says so and sends the player to
the casino site; once they are sealed, it connects the wallet and offers the claim.

| The contract | The page |
|---|---|
| open or closing | Withdraw on the casino site (its withdraw screen), with a countdown to the freeze when one is set. |
| frozen, no seal yet | The site stopped at the freeze; the final balances are being sealed. |
| a seal in its 24-hour veto window | Claims open at the end of the window, with a countdown. The sealed list is already shown. |
| sealed | Connect Klever Wallet; then the final balance of that address and one button to withdraw it in full. |

After the button: approve it in the wallet, wait for the network, done (with the transaction and the time it was
confirmed). Cancelled in the wallet, or refused by the network: the button comes back ("Try again") and the balance is
untouched. An address with no final balance, or one that already withdrew it, sees "Nothing to claim". A browser without
the extension sees how to get it.

All dates are in UTC. All amounts are written in full, at the token's precision.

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
- An entry is keyed by its contract address, in lowercase, and `contract` repeats it.
- `token.id` is the play token's id, `token.label` the name shown next to amounts, `precision` its decimals.
- `node` and `api` must be the node and the API of the entry's network.
- `site` is the casino site. The page links to its withdraw screen (`<site>/withdraw`) while the contract is not sealed.
- `finalBalances` is the URL of the published `final-balances.json` of the closing procedure, or `null` while there
  is none. With a URL, the sealed list offers it for download.
- `default` names the entry the page uses when the link names no contract.

The page checks the file before it does anything else: a Klever address with a valid checksum, a token id, a whole
precision from 0 to 18, and https URLs only (no user, query or fragment). A bad entry stops the page with the reason on
screen.

### Adding the new contract

The contract of the coming launch has no address yet. Once it is deployed, add this one entry inside `contracts`,
after the entry that is there (with a comma between the two), and replace both `<new contract address>` with the
deployed address in lowercase:

```json
    "<new contract address>": {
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
`mainnet` and `node` and `api` to the mainnet ones above. Leave `default` on the current contract until the new one is
the contract players claim from. `npm test` checks the file.

Before that entry exists, the page already works for the new contract through the link (below):
`?contract=<new contract address>&token=TKUNAI-125X&network=testnet`.

## The link

- No parameter: the `default` entry.
- `?contract=<address>` of an entry in `contracts.json`: that entry. A `token=` or `network=` next to it changes nothing.
- `?contract=<address>` of a contract that is not in `contracts.json`: only together with `token=<token id>` and
  `network=testnet` or `network=mainnet`. The page then shows a warning and builds no claim until the player ticks that
  he compared the address with the one the casino published. The token's precision is read from the network's API.
- The node and the API always come from the config's network. `node=` or `api=` in a link is ignored.

## The claim

`claimFinal` takes no arguments and no tokens. It pays the caller's sealed final balance, in full, to the caller, and
marks it claimed. A second call is refused, and so is an address that is not in the sealed list. It works only once the
contract is `SEALED` (the veto window has passed). A pause of the contract does not block it.

The page builds the call the Klever extension expects: transaction type 63, payload `{ address: <contract>, scType: 0 }`,
and data the base64 of the text `claimFinal` (`Y2xhaW1GaW5hbA==`). Before it connects, it sets the extension's
provider to `{ api, node }` of the contract's network. Right before the claim it reads the wallet's address again; if
it changed, the page shows that address's balance and builds nothing.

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
built and the page says:

> The wallet does not hold enough KLV for the fee, and not enough of the play token to pay it through the fee pool. Nothing was sent.

After the broadcast the page asks the API for the transaction (`GET <api>/v1.0/transaction/<hash>?withResults=true`)
until it says `success` or `fail`, for at most two minutes; then the contract's `finalOf` decides.

## The contract's views the page reads

All through `POST <node>/vm/query`.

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
equal `sealedHash` of the contract; it does only when the file is the list the signers sealed.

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
config and the link rules, the claim call and both fee routes, the reads of the views, the state the page shows for
every case, the amounts and the dates, and the files themselves (nothing loaded from another host, no inline script or
event handler, every loaded file present, a licence beside every font).

## Hosting

GitHub Pages, from the branch `main`, folder `/` (root). Every path in the page is relative, so it works under
`https://<owner>.github.io/<repository>/` as well as on its own domain.
