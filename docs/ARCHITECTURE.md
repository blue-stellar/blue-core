# Architecture — `@blue-stellar/core`

This document describes the internal architecture of `@blue-stellar/core` and how each subsystem integrates directly with Stellar and Soroban protocol primitives.

---

## 1. Layering Across Project Blue

```mermaid
flowchart TB
    UI["@blue-stellar/ui (ConnectButton, ConnectModal, AccountModal, TxPreviewModal)"]
    React["@blue-stellar/react (BlueProvider, useAccount, useBalance, useSendTransaction)"]
    Passkey["@blue-stellar/passkey (PasskeyConnector + Rust Soroban SmartAccount)"]
    Core["@blue-stellar/core (BlueClient, Trustlines, CAP-0015 Fee-Bump, SEP-41 Simulation)"]
    SDK["@stellar/stellar-sdk + @creit.tech/stellar-wallets-kit"]

    UI --> React --> Core --> SDK
    Passkey --> Core
```

`@blue-stellar/core` has zero React or browser-UI framework coupling so it can run in browsers, Next.js route handlers, Node.js relayers, and automated test harnesses.

---

## 2. Transaction Pipeline (`BlueClient.sendTransaction`)

Every transaction submitted through `BlueClient` flows through a deterministic 6-stage Stellar/Soroban pipeline:

1. **Trustline & Reserve Pre-Flight (`src/trustline.ts`)**
   - When `autoPrependTrustline` is provided and the account is a classic `G...` Ed25519 account:
     - Loads live reserve metadata from **Horizon** (`loadAccount`) or **Soroban RPC** (`getLedgerEntries` on `LedgerKeyAccount` + `LedgerKeyTrustLine`).
     - Computes exact required balance in stroops:
       $$\text{required} = (2 + \text{numSubEntries} + \text{numSponsoring} - \text{numSponsored} + 1) \times \text{baseReserve}$$
       and compares against $\text{balance} - \text{sellingLiabilities}$.
     - If missing and affordable on a classic transaction, clones the transaction (preserving memo, preconditions, and per-op fee) and prepends `Operation.changeTrust`.
     - If underfunded, throws `InsufficientReserveError` with exact `balance`, `required`, and `deficit` in XLM.
     - If the account is a Soroban contract (`C...`), trustlines are skipped because `C...` accounts hold Stellar Asset Contract (SAC) balances directly.
     - If the transaction contains a Soroban operation, refuses to mutate operation count (Stellar restricts Soroban transactions to a single operation) and throws `TRUSTLINE_REQUIRES_SEPARATE_TX`.

2. **Simulation & SEP-41 Event Parsing (`src/simulate.ts`)**
   - Classic operations (`payment`, `changeTrust`) are decoded locally into `BalanceDiff[]`.
   - Soroban operations (`invokeHostFunction`, `extendFootprintTtl`, `restoreFootprint`) are simulated against Soroban RPC via `simulateTransaction`.
   - Diagnostic events are decoded with `scValToNative`: **SEP-41** `transfer` events (`topics: ["transfer", from, to, asset?]`, `data: i128 | { amount }`) are converted into exact 7-decimal stroop balance diffs.

3. **Soroban Preparation (`src/client.ts`)**
   - Soroban transactions are assembled with simulated footprint, auth entries, and resource fees via `rpc.Server.prepareTransaction`.

4. **Connector Signing (`src/connectors/`)**
   - Classic wallets (`StellarWalletsKitAdapter`) sign the transaction envelope via Freighter, Albedo, xBull, LOBSTR, or Rabet.
   - Smart-account connectors (`@blue-stellar/passkey`) sign matching Soroban authorization entries (`SorobanAuthorizationEntry`) using WebAuthn `secp256r1` assertions bound to the authorization payload hash, after which the transaction is re-simulated so resource fees include `__check_auth`.

5. **CAP-0015 Fee-Bump Sponsorship (`src/fee-bump.ts`)**
   - When `sponsor: true` is enabled, `withFeeSponsorship` sends the signed inner XDR to `sponsorUrl` (or invokes `sponsorSigner`).
   - Validates that the returned envelope parses as a valid `FeeBumpTransaction` for the configured `networkPassphrase` before submission, preventing malformed or spoofed responses.

6. **Submission & Ledger Confirmation Polling (`src/client.ts`)**
   - Submits to Soroban RPC (for Soroban txs) or Horizon/RPC, handling `TRY_AGAIN_LATER` congestion responses and polling `getTransaction` until `SUCCESS`, `FAILED`, or timeout.

---

## 3. Error Taxonomy (`src/errors.ts`)

| Error Class | Code | Trigger |
| --- | --- | --- |
| `ConnectorNotFoundError` | `CONNECTOR_NOT_FOUND` | Requested connector ID is not registered |
| `WalletRejectedError` | `WALLET_REJECTED` | User declined connection or signing prompt |
| `AccountNotFoundError` | `ACCOUNT_NOT_FOUND` | Classic `G...` account is unfunded / missing on ledger |
| `TrustlineMissingError` | `TRUSTLINE_MISSING` | Required asset trustline is absent |
| `InsufficientReserveError` | `INSUFFICIENT_RESERVE` | Account lacks `0.5 XLM` available reserve (exposes `deficit`) |
| `SimulationFailedError` | `SIMULATION_FAILED` | Soroban RPC simulation reverted or errored |
| `SponsorRejectedError` | `SPONSOR_REJECTED` | Fee-bump relayer rejected or returned invalid XDR |
| `NetworkError` | `NETWORK_ERROR` | Horizon / Soroban RPC transport or submission failure |

---

## 4. Security Boundaries

- `@blue-stellar/core` never stores user secret keys in browser code.
- `createFeeBumpTransaction` is intended for **server-side relayers** where `STELLAR_SPONSOR_SECRET_KEY` is protected by rate limits, origin checks, and strict `MAX_TOTAL_FEE` caps (see [`blue-examples/src/app/api/sponsor/route.ts`](https://github.com/blue-stellar/blue-examples/blob/dev/src/app/api/sponsor/route.ts)).
