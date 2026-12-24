# @blue-stellar/core

[![CI](https://github.com/blue-stellar/blue-core/actions/workflows/ci.yml/badge.svg?branch=dev)](https://github.com/blue-stellar/blue-core/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/@blue-stellar/core.svg?style=flat-square&color=0052FF)](https://www.npmjs.com/package/@blue-stellar/core)
[![Stellar & Soroban](https://img.shields.io/badge/Stellar-Soroban%20SDK-0052FF?style=flat-square)](https://stellar.org)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=flat-square)](LICENSE)
[![Open Issues](https://img.shields.io/github/issues/blue-stellar/blue-core?style=flat-square)](https://github.com/blue-stellar/blue-core/issues)

Framework-agnostic TypeScript SDK core for **Stellar** and **Soroban**: unified wallet & passkey connectors, protocol-native **CAP-0015** fee-bump sponsorship, automated Stellar trustline & `0.5 XLM` reserve pre-flight checks, and **SEP-41** Soroban simulation balance-diff parsing.

| Resource | Link |
| --- | --- |
| Live Showcase & Docs | [https://blue.izuaba.xyz/](https://blue.izuaba.xyz/) |
| npm Package | [`@blue-stellar/core`](https://www.npmjs.com/package/@blue-stellar/core) |
| Architecture Guide | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) |
| Roadmap | [ROADMAP.md](ROADMAP.md) |
| Production Adoption | [QreeGames/snowmotion](https://github.com/QreeGames/snowmotion) ([Play Live](https://snowmotion.vercel.app)) |
| Changelog | [CHANGELOG.md](CHANGELOG.md) |
| Contributing & Security | [CONTRIBUTING.md](CONTRIBUTING.md) · [SECURITY.md](SECURITY.md) |

---

## Stellar & Soroban Alignment

`@blue-stellar/core` maps directly onto Stellar's protocol primitives instead of wrapping EVM abstractions:

- **CAP-0015 Fee-Bump Sponsorship (`src/fee-bump.ts`)**: Protocol-native gasless transactions via `FeeBumpTransaction` envelopes — relayers cover network & Soroban resource fees with zero paymaster contract overhead.
- **Automated Trustline & Base Reserve Pre-Flight (`src/trustline.ts`)**: Queries Horizon or Soroban RPC `getLedgerEntries` to compute exact `0.5 XLM` subentry reserves (including selling liabilities, `numSponsoring`, and `numSponsored`), prepends `Operation.changeTrust` to classic payments, or throws `InsufficientReserveError` with the exact XLM deficit. Contract (`C...`) accounts bypass classic trustlines cleanly.
- **Soroban Transaction Preparation & SEP-41 Simulation Parser (`src/simulate.ts`, `src/client.ts`)**: Automatically detects Soroban operations (`invokeHostFunction`, `extendFootprintTtl`, `restoreFootprint`), runs `prepareTransaction`, decodes classic `payment`/`changeTrust` operations and SEP-41 token `transfer` diagnostic events into structured balance diffs, and retries network congestion with ledger confirmation polling.
- **Unified Classic (`G...`) & Smart Account (`C...`) Connector Interface (`src/connectors/`)**: Built-in adapter for `@creit.tech/stellar-wallets-kit` (Freighter, Albedo, xBull, LOBSTR, Rabet) alongside seamless plug-in support for `@blue-stellar/passkey` WebAuthn smart accounts.
- **Typed Error Taxonomy (`src/errors.ts`)**: Deterministic error classes (`WalletRejectedError`, `SimulationFailedError`, `InsufficientReserveError`, `AccountNotFoundError`, `SponsorRejectedError`, `NetworkError`, `ConnectorNotFoundError`).

---

## Architecture Overview

```mermaid
flowchart LR
    App["dApp / @blue-stellar/react"] --> Client["BlueClient"]
    Client -->|"1. Simulate & Parse"| Sim["Soroban RPC + SEP-41 Diffs"]
    Client -->|"2. Pre-flight Reserve Check"| TL["Horizon / RPC Trustlines (0.5 XLM)"]
    Client -->|"3. Sign Auth or Envelope"| Conn["PasskeyConnector (C...) / Wallets Kit (G...)"]
    Client -->|"4. Optional CAP-0015 Fee-Bump"| Relayer["Sponsor Relayer / sponsorSigner"]
    Relayer -->|"5. Submit & Poll Ledger"| Net["Stellar Testnet / Mainnet / Futurenet"]
```

Read the full technical breakdown in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

---

## Installation

```bash
pnpm add @blue-stellar/core @stellar/stellar-sdk
```

## Quick Start

```typescript
import { BlueClient, StellarWalletsKitAdapter } from '@blue-stellar/core';
import { Networks } from '@stellar/stellar-sdk';

const client = new BlueClient({
  rpcUrl: 'https://soroban-testnet.stellar.org',
  horizonUrl: 'https://horizon-testnet.stellar.org',
  networkPassphrase: Networks.TESTNET,
  sponsorUrl: '/api/sponsor',
  connectors: [
    new StellarWalletsKitAdapter({
      id: 'stellar-kit',
      name: 'Freighter / Stellar Wallets',
    }),
  ],
});

const account = await client.connect();
const result = await client.sendTransaction({
  xdr: unsignedTxXdr,
  sponsor: true,
  autoPrependTrustline: {
    assetCode: 'USDC',
    assetIssuer: 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5',
  },
});

console.log(result.status, result.hash);
```

---

## Used in Production

- **[SnowMotion](https://github.com/QreeGames/snowmotion)** ([Live on Stellar Testnet](https://snowmotion.vercel.app)) — An open-source, 60 FPS Web3 arcade game on Stellar & Soroban using `@blue-stellar/core`, `@blue-stellar/passkey`, `@blue-stellar/react`, and `@blue-stellar/ui` for biometric passkey smart accounts and multi-wallet onboarding.

---

## Project Blue Ecosystem

| Repository | npm Package | Role |
| --- | --- | --- |
| [`blue-core`](https://github.com/blue-stellar/blue-core) | `@blue-stellar/core` | Client, connectors, CAP-0015 fee bumps, trustlines, SEP-41 simulation |
| [`blue-passkey`](https://github.com/blue-stellar/blue-passkey) | `@blue-stellar/passkey` | WebAuthn secp256r1 connector + Rust Soroban smart-account contract |
| [`blue-react`](https://github.com/blue-stellar/blue-react) | `@blue-stellar/react` | React context & TanStack Query ledger-reactive hooks |
| [`blue-ui`](https://github.com/blue-stellar/blue-ui) | `@blue-stellar/ui` | Accessible, themeable Connect, Account & TxPreview modals |
| [`blue-examples`](https://github.com/blue-stellar/blue-examples) | Showcase App | Live demo, interactive button studio, docs & hardened relayer routes |

---

## Development & Verification

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm build
```

## Contributing & Support

All pull requests target the **`dev`** branch. Browse open issues in [GitHub Issues](https://github.com/blue-stellar/blue-core/issues), read [CONTRIBUTING.md](CONTRIBUTING.md) and [GITHUB_REPOSITORY_SETTINGS.md](GITHUB_REPOSITORY_SETTINGS.md) for workflow guidelines, [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) for community expectations, and [SUPPORT.md](SUPPORT.md) for help. Report vulnerabilities privately via [SECURITY.md](SECURITY.md).

## License

Open-source under the [MIT License](LICENSE).
