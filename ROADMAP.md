# Project Blue — Stellar & Soroban Roadmap

Project Blue aims to be the modular, open-source developer toolkit for consumer-grade applications on **Stellar** and **Soroban**.

Contributions are welcome across all five repositories under [`blue-stellar`](https://github.com/blue-stellar).

---

## Shipped (`v0.2.0`)

- [x] **Core SDK (`@blue-stellar/core`)**: `BlueClient`, Stellar Wallets Kit adapter, CAP-0015 fee-bump middleware, Horizon & Soroban RPC trustline/reserve pre-flight, SEP-41 simulation diff parser, typed error hierarchy.
- [x] **Soroban Passkey Smart Accounts (`@blue-stellar/passkey`)**: CAP-0051 `secp256r1_verify` Rust smart-account contract (`__constructor`, `__check_auth`, UV+UP flags, payload challenge binding, automatic 30/60d TTL extension), COSE/DER normalization, deterministic `createCustomContract` deployment.
- [x] **React Hooks (`@blue-stellar/react`)**: `BlueProvider`, `useAccount`, `useConnect`, `useDisconnect`, `useBalance` (classic `G...` & Soroban `C...` SAC balances), `useSendTransaction`.
- [x] **Themeable UI (`@blue-stellar/ui`)**: Passkey-first `BlueConnectButton`, `BlueConnectModal`, `BlueAccountModal`, `BlueTxPreviewModal`.
- [x] **Live Showcase & Relayer Reference (`blue-examples`)**: Deployed at [blue.izuaba.xyz](https://blue.izuaba.xyz/) with hardened `/api/sponsor` and `/api/deploy-account` routes; adopted in production by [SnowMotion](https://github.com/QreeGames/snowmotion).

---

## Next Milestones (`v0.3.x` — Open for Contributors)

### Stellar & Soroban Core (`blue-core`)
- [ ] **SEP-10 Web Authentication Helper**: Built-in challenge request/sign/verify flow supporting both classic `G...` and Soroban `C...` accounts.
- [ ] **Soroban Contract Event & Footprint Inspector**: Decode contract storage reads/writes, TTL restoration requirements (`restoreFootprint`), and custom `#[contractevent]` payloads in `simulateAndParse`.
- [ ] **Stellar Asset Contract (SAC) Helpers**: First-class helpers for querying SAC contract IDs, allowances, and wrapped classic asset transfers.
- [ ] **Network Switching & Multi-RPC Failover**: Runtime switching between Mainnet (`Networks.PUBLIC`), Testnet (`Networks.TESTNET`), and Futurenet with fallback RPC endpoints.

### Passkey Smart Accounts (`blue-passkey`)
- [ ] **Multi-Signer & Guardian Recovery Contract**: Support adding/removing backup WebAuthn passkeys and Ed25519 recovery guardians in `SmartAccount`.
- [ ] **Session Keys / Scoped Policy Signers**: Time-bounded, contract-scoped session keys so games and DeFi apps can authorize rapid Soroban calls without prompting biometrics on every action.
- [ ] **Contract Upgradeability & Protocol 23+ Verification**: Upgrade path via `env.deployer().update_current_contract_wasm` and automated `wasm32v1-none` optimization benchmarks.

### React & UI (`blue-react`, `blue-ui`)
- [ ] **`useContractRead` & `useContractWrite` Hooks**: Ergonomic Soroban contract invocation hooks with automatic simulation, caching, and TypeScript inference.
- [ ] **`useNetwork` & Network Switcher UI**: Reactive network state and Mainnet/Testnet badge + switcher component.
- [ ] **Rich `BlueTxPreviewModal` Soroban Auth-Tree View**: Render nested Soroban sub-invocations, CPU/memory resource estimates, and `0 XLM` fee-bump sponsorship breakdown.

### Ecosystem & Showcase (`blue-examples`)
- [ ] **Interactive Gasless Soroban Demo**: End-to-end live Testnet Soroban contract invocation signed with a passkey and sponsored via `/api/sponsor`.
- [ ] **Community Showcase Registry**: Expand the `Built with blue` showcase as more Stellar dApps integrate `@blue-stellar/*`.
