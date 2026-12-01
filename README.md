# @blue-stellar/core

[![npm version](https://img.shields.io/npm/v/@blue-stellar/core.svg?style=flat-square&color=0052FF)](https://www.npmjs.com/package/@blue-stellar/core)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=flat-square)](https://opensource.org/licenses/MIT)

> **Live Demo**: [https://blue.izuaba.xyz/](https://blue.izuaba.xyz/)

Core primitives for the Blue Stellar SDK on Stellar & Soroban.

## Features

- **Unified Connector Interface**: Pluggable wallet interface (`BlueConnector`) with built-in adapter for `@creit.tech/stellar-wallets-kit`.
- **Automatic Trustline Pre-flight**: Checks asset trustlines and base reserves (`0.5 XLM`), auto-prepending `changeTrust` operations when missing.
- **Gasless Fee-Bumps**: Native Stellar fee-bump sponsorship support via sponsor endpoint or custom signer callback.
- **Human-Readable Simulation Parser**: Decodes Soroban diagnostic events and operations into structured balance diffs.
- **Typed Error Taxonomy**: Deterministic error classes for wallet rejection, simulation failure, missing reserves, and sponsorship errors.

## Installation

```bash
npm install @blue-stellar/core @stellar/stellar-sdk
```

## Quick Start

```typescript
import { BlueClient, MockConnector } from '@blue-stellar/core';

const client = new BlueClient({
  rpcUrl: 'https://soroban-testnet.stellar.org',
  connectors: [new MockConnector()],
});

await client.connect();
```

## Contributing and support

See [CONTRIBUTING.md](CONTRIBUTING.md) and [GITHUB_REPOSITORY_SETTINGS.md](GITHUB_REPOSITORY_SETTINGS.md) for local setup and checks, [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) for community expectations, and [SUPPORT.md](SUPPORT.md) for help. Security issues should be reported privately as described in [SECURITY.md](SECURITY.md).

## License

MIT. See [LICENSE](LICENSE).
