# Contributing to @blue-stellar/core

Thank you for helping improve Project Blue. Contributions of code, tests, documentation, and issue triage are welcome.

## Before you start

- Search existing issues and pull requests before opening a new one.
- Open an issue before large changes, public API changes, contract changes, or work that spans multiple Blue repositories.
- Report vulnerabilities privately using [SECURITY.md](SECURITY.md), never in a public issue.

## Development setup

Use Node.js 22 and pnpm 11.18.0. Install dependencies from this repository with `pnpm install`.

Run the checks relevant to your change:

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm build
```

No sibling checkout is needed for normal work. If you are changing a dependency used by another Blue package, coordinate the version and integration test with that repository.

## Pull request workflow

1. Fork the repository and create a focused branch from `main` (for example, `fix/connector-error` or `docs/quick-start`).
2. Make the smallest coherent change and add or update tests for behavior changes.
3. Run the relevant checks above. Include the commands and results in your pull request.
4. Update the README or API documentation when behavior or public APIs change.
5. Open a pull request against `main`. Explain the motivation, implementation, compatibility impact, and any related issues.
6. Respond to review feedback and keep the pull request focused. Maintainers will merge after review and required CI checks pass.

## Style and compatibility

- Follow the conventions already used in the affected package.
- Keep public TypeScript APIs typed and document options and errors.
- Avoid breaking changes unless they are discussed and clearly documented.
- Do not commit build output, credentials, secrets, or local environment files.

For examples and project-wide guidance, see the organization repositories at https://github.com/blue-stellar.
