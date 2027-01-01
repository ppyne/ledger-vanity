# Ledger Vanity

A multithreaded Ethereum vanity address generator for Ledger hardware wallets.

Find a readable hexadecimal address prefix or regular-expression pattern without generating, importing, or exporting a private key. The search derives ordinary externally owned accounts (EOAs) from a Ledger's existing hierarchical deterministic wallet using BIP32 public child-key derivation.

## Features

- Direct USB HID communication with the Ethereum app on a Ledger device (`node-hid`).
- Public-only BIP32 derivation over secp256k1; no recovery phrase is requested.
- Parallel prefix and regular-expression search using Node.js worker threads, with optional exact EIP-55 capitalization.
- Local Keccak-256 address calculation and EIP-55 checksum formatting.
- Independent hardware address verification and EIP-191 personal-message signature verification.
- No RPC provider, API key, or network connection is required by the search scripts themselves.
- Tested on an Apple Silicon Mac Studio (M2 Max), Ledger Nano X, and Rabby Wallet, including an incoming and outgoing ETH transfer on Base.

## Requirements

- Node.js 22 (tested on native ARM64 macOS) and npm.
- A Ledger hardware wallet with the Ethereum application installed.
- A USB connection; unlock the device and open the Ethereum app.
- A compatible wallet interface that can select a custom BIP44 address index (tested with Rabby).

Other devices and operating systems have not been independently validated.

### macOS with MacPorts

```sh
sudo port install nodejs22 npm10
export PATH="/opt/local/bin:/opt/local/sbin:$PATH"
node --version
node -p "process.arch"
```

On Apple Silicon, the last command should return `arm64`. Close other wallet applications if they compete for the USB HID connection.

## Installation

```sh
git clone git@github.com:ppyne/ledger-vanity.git
cd ledger-vanity
npm ci
npm audit
```

Alternatively, public users can clone via `https://github.com/ppyne/ledger-vanity.git`. SSH is the recommended method for contributors pushing changes.

## Usage

### 1. Find a vanity address

```sh
node search.cjs c0ffee 8
```

Syntax: `node search.cjs [prefix|pattern] [threads] [--case-sensitive] [--regex]`.

- The prefix is hexadecimal, optionally preceded by `0x` or `0X`, and case-insensitive by default.
- `--case-sensitive` matches the exact capitalization of the EIP-55 checksummed address (excluding `0x`).
- Defaults: `b20000` and the number of available CPU threads (1–128 supported).
- Connect the Ledger and open its Ethereum app before starting.
- Once the application reports `You can now disconnect your Ledger`, the search runs entirely on the host.
- On a match, the program prints the checksummed address, its full derivation path, and elapsed time.
- Press Ctrl+C to cancel. A cancelled search currently cannot resume from a checkpoint.

Other examples:

```sh
node search.cjs def1 8
node search.cjs ac1d303 8
caffeinate -i node search.cjs deadbeef 8  # macOS
```

For an exact EIP-55 capitalization, use:

```sh
node search.cjs C0FFEE 8 --case-sensitive
node search.cjs 0xDeAdBeEf 8 --case-sensitive
```

Without `--case-sensitive`, a vanity prefix does not guarantee a particular EIP-55 checksum capitalization. With the option enabled, every candidate is first filtered using its lowercase hexadecimal prefix; the checksum is computed only for hexadecimal matches. The resulting address is always printed in EIP-55 format. A `b20000` prefix also does not make an address a Base B20 token or contract; the search explicitly excludes addresses starting with `b2000000000000000000`.

#### Regular-expression search

Use `--regex` to interpret the first argument as a JavaScript regular expression rather than a literal prefix. Quote patterns in the shell; do not include enclosing regex delimiters such as `/pattern/` or flags. The pattern is applied to the 40 hexadecimal characters of the address, **without** its `0x` prefix. It is case-insensitive by default; with `--case-sensitive` it is evaluated against the EIP-55 checksum capitalization.

```sh
node search.cjs '^dead.*beef$' 8 --regex
node search.cjs '^DeAd.*BeEf$' 8 --regex --case-sensitive
node search.cjs 'cafe$' 8 --regex
node search.cjs '^(dead|beef)' 8 --regex
node search.cjs '(.)\1{7}' 8 --regex
node search.cjs '^([0-9a-f]{4})\1' 8 --regex
```

Here, `^` anchors the beginning, `$` the end, and `.*` matches any number of intervening characters. Unanchored patterns can match anywhere in an address. The last two examples search for eight identical consecutive characters and a repeated four-character prefix, respectively.

Patterns are compiled once per worker. In case-insensitive mode, the checksum is computed only for matches. For exact-case regexes using only hexadecimal literals, dot, anchors and simple quantifiers, a safe case-insensitive prefilter avoids most checksum calculations for selective patterns. More complex case-sensitive expressions (including character classes, escapes or lookarounds) are evaluated directly against the checksummed address and may run slower. Avoid pathological regular expressions with excessive backtracking. The reserved address range is excluded in both modes.

The pattern `^dead.*beef$` fixes eight hexadecimal positions: its approximate probability per address is 1/16^8, the same as an eight-character literal prefix. Within the fixed BIP32 branch, the chance of at least one match is about 39.35%. The exact-case variant `^DeAd.*BeEf$` fixes eight additional letter-case bits, making the approximate chance of a match in that branch only 0.195%.

### 2. Verify the address on the Ledger

Take the final decimal index from the reported derivation path. For example, for `m/44'/60'/0'/0/12345`:

```sh
node test.cjs 12345
```

Confirm the address on the hardware display and compare the entire address with the search result. Both the local and device-derived addresses must agree (`MATCH: OK`).

### 3. Verify ownership with a local signature

```sh
node sign-test.cjs 12345
```

This script repeats the address comparison, then requests approval of a short random EIP-191 personal message of the form `Vanity local test ...`. It recovers the signer address from the ECDSA signature and checks it against the locally derived address.

Only approve the exact expected local test message. The script does not sign a blockchain transaction or broadcast anything. A successful test prints `SIGNATURE: VALID` and returns exit status zero. Both verification scripts accept a decimal index from 0 to 2,147,483,647; if omitted, index 0 is used.

### 4. Use the address with Rabby Wallet

Connect the same Ledger, select the BIP44 derivation mode, and open the custom HD path/address selection. In the tested Rabby interface, the starting address serial is one-based, whereas the BIP32 index is zero-based. For index `12345`, try serial `12346`.

Always verify the complete displayed address before adding the account: wallet interface conventions and limits can change. Some wallet applications cannot select arbitrary high address indices.

Start with a testnet transaction if practical. Before depositing significant funds, confirm an incoming transfer and a small outgoing transfer signed by the Ledger on the intended network. The same EOA can be used on Ethereum and EVM-compatible networks, but balances and transaction fees are network-specific.

## Vanity identicons (experimental)

The separate `search-identicon.cjs` script searches the same public BIP32 branch for addresses whose **Ethereum Blockies** identicon resembles a predefined pixel-art motif. It uses a headless implementation of the [reference Blockies renderer](https://github.com/ethereum/blockies), with its original seeded pseudorandom algorithm, default 8×8 grid and generated palette. The display is derived from the actual address; the script does not recolor the resulting identicon. No additional npm dependencies are required.

```sh
node search-identicon.cjs --list
node search-identicon.cjs heart 8
node search-identicon.cjs face 8 --foreground blue
node search-identicon.cjs cross 8 --background white --foreground '#970000'
node search-identicon.cjs invader 8 --background black --foreground green
```

Available English pattern keywords:

| Keyword | Motif |
| --- | --- |
| `face` | Smiling face |
| `heart` | Heart |
| `cross` | Cross |
| `invader` | Retro pixel alien |
| `diamond` | Diamond |
| `star` | Star |
| `skull` | Skull |
| `flower` | Flower |
| `hourglass` | Hourglass |
| `shield` | Shield |
| `robot` | Robot |
| `stripes` | Stripes |

| Option | Meaning | Default |
| --- | --- | --- |
| `--background COLOR` | Target background color | `white` |
| `--foreground COLOR` | Target motif color | `red` for `heart`, `any` otherwise |
| `--max-errors N` | Maximum mismatched mirrored pixel pairs (0–32) | `2` |
| `--color-tolerance N` | Maximum mean RGB distance in either target region (0–255) | `40` |
| `--min-contrast N` | Minimum target-color contrast (mean absolute channel difference; 1–255) | `90` |
| `--start N` | Starting derivation index (inclusive) | `0` |
| `--end N` | Ending derivation index (exclusive) | `2147483648` |
| `--seed-case lower\|checksum` | Address representation used as the deterministic seed | `lower` |
| `--no-color` | Print numeric palette indices rather than ANSI truecolor blocks | Off |

Colors accept `white`, `black`, `red`, `blue`, `green`, `yellow`, `purple`, `orange`, `pink`, RGB hex (`#RRGGBB` or `RRGGBB`), or `any`. `any` allows the search to choose a target color from the generated palette. Shape comparisons use the nearest of the two target colors; color error is computed independently for foreground and background regions. Two mismatched mirrored pairs correspond to four pixels in the final 8×8 icon. A tolerance of zero asks for exact target colors and may make a match extremely unlikely.

The search prints increasingly good candidates (their actual ANSI-rendered icon, address, path, shape and color errors). Each reported best candidate and the final match is also saved automatically as a 48×48 RGB PNG. It stops on the first candidate satisfying both thresholds. If the range is exhausted or interrupted, the best observed candidate is printed; this is not necessarily a qualifying match. More permissive settings can make a first experiment faster:

```sh
node search-identicon.cjs heart 8 --max-errors 4 --color-tolerance 65
```

Use Ctrl+C to stop. Index bounds select a specific half-open interval for manual partitioning; they do not implement automatic checkpoints. Run with fewer workers if another search is already consuming CPU resources.

To reproduce the identicon of any known address without connecting the Ledger (replace the example address with the one to inspect):

```sh
node search-identicon.cjs --inspect 0x0000000000000000000000000000000000000000
node --test identicon-test.cjs
```

### PNG gallery

Every new global best candidate and the final matching address is exported locally as a lossless, unscaled-color PNG. The 8×8 Blockies pixels are rendered as 6×6 solid squares, without interpolation or recoloring. No additional npm package is required.

Files are stored in `results-identicons/<pattern>/<seed-case>/` relative to the current directory. For example, a candidate at index `12345` has a filename of the form `<address>__m-44h-60h-0h-0-12345.png` (`h` denotes a hardened path component; slashes are replaced with hyphens). The existing `results*` rule in `.gitignore` excludes these galleries from Git. Keep them private if you do not want to associate your addresses and derivation paths publicly.

On macOS, open the gallery in Finder:

```sh
open results-identicons/heart/lower
```

You can also regenerate the exact PNG of a previously found address without a Ledger by supplying its index:

```sh
node search-identicon.cjs --inspect 0x0000000000000000000000000000000000000000 --index 12345
open results-identicons/inspect/lower
```

Replace both values with those from your search result. This offline mode does not verify the relationship between the address and the supplied derivation index; use `test.cjs` or `sign-test.cjs` for hardware verification. To match a checksum-seeded search, also pass `--seed-case checksum`.

### Generate an ordinary address and its identicon

No vanity search is required to derive an ordinary Ethereum address. With the Ledger connected and its Ethereum application open, run:

```sh
node test.cjs 0
```

This retrieves and verifies the address at `m/44'/60'/0'/0/0`. Use `node test.cjs 1`, `node test.cjs 2`, etc. for subsequent indices on the same BIP44 branch. The addresses are deterministic; check that a chosen index is not already in use.

To generate its 48×48 PNG, copy the verified address from the output, then run:

```sh
node search-identicon.cjs --inspect <address> --index 0
open results-identicons/inspect/lower  # macOS
```

Replace `<address>` with the full `0x` address (without angle brackets), and `0` with the actual BIP32 index if different. If the address is already known, the PNG can be generated entirely offline without a connected Ledger. The supplied index is recorded in the filename, not independently verified in inspect mode.

The first address uses the same path in BIP44 and Ledger Live modes; subsequent Ledger Live accounts typically increment the hardened account component instead of the final index. This tool currently uses the fixed parent `m/44'/60'/0'/0`.

Repeated exports of the same address/index/seed-case to the same folder replace the identical image. No xpub, chain code, or private key is written to the gallery.

The address is seeded in lowercase by default. Some renderers use a checksummed address, a different identicon algorithm, icon size, or palette, so **a Blockies match is not guaranteed to appear the same in Rabby, MetaMask, BaseScan, or other interfaces**. Use `--seed-case checksum` only when the intended renderer uses that representation. Confirm the appearance in the desired interface. Never rely on an identicon alone to authenticate a recipient; always verify the full address on the hardware display.

The headless renderer was compared against the reference implementation for 500 deterministic sample addresses; nine offline unit tests cover patterns, a reference fixture, CSS HSL conversion, scoring, input validation, and PNG output. An identicon search has also been tested successfully with a Ledger Flex. PNG encoding and offline export have been tested locally; PNG export during a Ledger-connected search has not yet been independently verified.

Run the offline prefix and regular-expression tests (no Ledger required):

```sh
node --test prefix-test.cjs
```

## How it works

The fixed parent path is `m/44'/60'/0'/0`. The Ethereum application returns the parent public key and 32-byte chain code through the `GET ETH PUBLIC KEY` APDU (`E0 02`) over USB HID.

Each worker reconstructs a public BIP32 node and explores a disjoint sequence of non-hardened child indices. The address is the last 20 bytes of Keccak-256 of the uncompressed secp256k1 public key without its leading format byte. The matching address is formatted using the EIP-55 checksum.

The optional signature test uses the `SIGN PERSONAL MESSAGE` APDU (`E0 08`), with device confirmation. No transaction-signing APDU is implemented in the repository.

## Search performance and limitations

A reference run with eight worker threads on an Apple M2 Max achieved about 47,400 addresses per second. One six-character match was found in 332 seconds. Actual throughput and time to match vary.

| Prefix length | Expected trials (unbounded) | Approximate mean time at 47,412 addresses/s | Chance of at least one match in this branch |
| --- | ---: | ---: | ---: |
| 4 | 65,536 | 1.4 seconds | ~100% |
| 6 | 16,777,216 | 5 min 54 s | ~100% |
| 7 | 268,435,456 | 1 h 34 min | 99.97% |
| 8 | 4,294,967,296 | 25 h 10 min | 39.35% |

These are probabilistic estimates for ordinary, non-excluded, case-insensitive prefixes, assuming approximately uniform addresses. With `--case-sensitive`, each specified hexadecimal letter (a–f or A–F) adds approximately a factor of two to the expected trials, while digits do not change the probability. For a prefix of length n containing k letters, the expected trials are approximately 16^n × 2^k. For example, `C0FFEE` requires about 537 million trials on average, with about a 98.2% chance of at least one match in the existing branch. Public BIP32 derivation is limited to 2^31 non-hardened child indices per parent; a complete scan of the current branch takes about 12 h 35 min at the reference rate. A match is not guaranteed. Searching longer prefixes may require exploring additional parent branches (not implemented).

## Security and recovery

- The private keys remain on the device; the scripts never ask for your recovery phrase. The search itself requests public key material only.
- Treat the parent public key and chain code together as sensitive extended public key material. They can reveal all non-hardened descendants under that parent. In BIP32, disclosure of a non-hardened child private key together with the parent extended public key can also compromise the parent private key.
- Public derivation data is held in host and worker memory, not deliberately written to disk by the scripts. This is not a guarantee of memory erasure, protection from malware, crash dumps, or compromised dependencies.
- Never publish or paste your seed phrase, private keys, extended public keys, or chain codes. Do not enter a Ledger recovery phrase into software to import a vanity account.
- Save the full derivation path, the checksummed address, and the wallet configuration separately from your offline recovery phrase. If you use an optional BIP39 passphrase, it is also required for recovery. A wallet's standard account discovery may not find very high indices.
- Inspect the source and verify the full address on your hardware wallet. Use a trusted host and review all device prompts. `npm audit` is not a comprehensive security review.
- This project is experimental, has not undergone an independent security audit, and is not affiliated with Ledger or Rabby. The only device/network interoperability tests reported here were the author's local tests.

## Project layout

| File | Purpose |
| --- | --- |
| `search.cjs` | Parallel public-only prefix and regex search |
| `prefix.cjs` | Prefix and regex argument parsing and EIP-55 matching |
| `prefix-test.cjs` | Offline tests for prefix and regex matching in both case modes |
| `search-identicon.cjs` | Parallel public-only Blockies motif and color search |
| `identicon-test.cjs` | Offline tests for identicon rendering and scoring |
| `test.cjs` | Ledger HID/APDU helpers and local/device address comparison |
| `sign-test.cjs` | Hardware address and personal-message signature verification |
| `package.json` / `package-lock.json` | Dependencies and reproducible installation |
| `LICENSE` | BSD 3-Clause license |

## References

- [BIP32 — Hierarchical Deterministic Wallets](https://github.com/bitcoin/bips/blob/master/bip-0032.mediawiki)
- [BIP44 — Multi-Account Hierarchy](https://github.com/bitcoin/bips/blob/master/bip-0044.mediawiki)
- [EIP-55 — Mixed-case checksum address encoding](https://eips.ethereum.org/EIPS/eip-55)
- [EIP-191 — Signed data standard](https://eips.ethereum.org/EIPS/eip-191)

## License

[BSD 3-Clause](LICENSE). Copyright (c) 2026, Alexandre Vialle.
