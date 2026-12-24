# Ledger Vanity

A multithreaded Ethereum vanity address generator for Ledger hardware wallets.

Find a readable hexadecimal address prefix without generating, importing, or exporting a private key. The search derives ordinary externally owned accounts (EOAs) from a Ledger's existing hierarchical deterministic wallet using BIP32 public child-key derivation.

## Features

- Direct USB HID communication with the Ethereum app on a Ledger device (`node-hid`).
- Public-only BIP32 derivation over secp256k1; no recovery phrase is requested.
- Parallel search using Node.js worker threads.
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

Syntax: `node search.cjs [prefix] [threads]`.

- The prefix is hexadecimal, optionally preceded by `0x`, and case-insensitive.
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

A vanity prefix does not guarantee a particular EIP-55 checksum capitalization. A `b20000` prefix also does not make an address a Base B20 token or contract; the search explicitly excludes addresses starting with `b2000000000000000000`.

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

These are probabilistic estimates for ordinary, non-excluded prefixes, assuming approximately uniform addresses. Public BIP32 derivation is limited to 2^31 non-hardened child indices per parent; a complete scan of the current branch takes about 12 h 35 min at the reference rate. A match is not guaranteed. Searching longer prefixes may require exploring additional parent branches (not implemented).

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
| `search.cjs` | Parallel public-only prefix search |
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
