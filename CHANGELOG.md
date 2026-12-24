# Changelog

All notable changes to `@blue-stellar/core` are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- Comprehensive Stellar & Soroban architecture guide (`docs/ARCHITECTURE.md`) and open-source `ROADMAP.md`.
- Production ecosystem reference for [SnowMotion](https://github.com/QreeGames/snowmotion).

## [0.2.0] - 2026-12-11

### Added
- Full Soroban transaction preparation (`prepareTransaction`) and hardened submission confirmation polling in `BlueClient`.
- Support for querying account reserves and trustlines directly via Soroban RPC `getLedgerEntries` (in addition to Horizon).
- Automatic bypass of classic trustline requirements for Soroban contract (`C...`) accounts.
- SEP-41 diagnostic `transfer` event decoding in `simulateAndParse` with `account`-scoped balance diff filtering and exact bigint stroop formatting.
- Open-source governance files (`LICENSE`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`, `SUPPORT.md`, issue & PR templates, Dependabot).

### Fixed
- Preserve memos, preconditions, and per-operation fees when prepending `Operation.changeTrust`.
- Prevent invalid multi-operation mutation on Soroban transactions when adding a trustline.
- Hardened fee-bump validation to verify returned outer `FeeBumpTransaction` envelopes against the configured network passphrase.

## [0.1.0] - 2026-11-30

### Added
- Initial release of `@blue-stellar/core` with `BlueClient`, `StellarWalletsKitAdapter`, `MockConnector`, `ensureTrustline`, `createFeeBumpTransaction`, `withFeeSponsorship`, `simulateAndParse`, and typed error taxonomy.
