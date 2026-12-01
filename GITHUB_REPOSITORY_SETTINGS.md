# GitHub Repository Settings

This checklist complements the files in this repository. It records the setup maintainers should keep aligned with the contribution policy.

## Current public setup

- Repository visibility: public.
- Default branch: `dev`.
- Issues: enabled.
- Private vulnerability reporting: enabled.
- Dependabot alerts and security updates: enabled.
- Dependabot version update schedule: defined in `.github/dependabot.yml`.
- Branch policy: CI rejects pull requests not based on `dev`; GitHub branch protection blocks merges into `main`.

## Branch policy

The `dev` branch is the contribution and integration branch. Pull requests must target `dev`, and CI rejects other base branches. Protect `dev` by requiring the repository CI check before merge and disallowing force pushes and deletion.

The `main` branch is protected by a required pull request and the `validate-target-branch` CI check. That check fails unless the pull request base is `dev`, so regular pull requests cannot merge into `main`. Maintainers may bypass the rule for release promotion or emergency fixes.

## Actions and release secrets

Keep the default `GITHUB_TOKEN` permissions read-only unless a workflow needs more. Grant extra permissions only in the workflow that needs them. CI and pull-request workflows must not receive publishing or deployment secrets.

The npm publish workflow runs on a published GitHub release, a `v*` tag, or manual dispatch. Store `NPM_TOKEN` as an Actions secret; never expose it to pull request workflows.

Review this checklist whenever repository ownership, publishing, or CI changes.
