# GitHub Repository Settings

This checklist complements the files in this repository. It records the setup maintainers should keep aligned with the contribution policy.

## Current public setup

- Repository visibility: public.
- Default branch: `main`.
- Issues: enabled.
- Private vulnerability reporting: enabled.
- Dependabot alerts and security updates: enabled.
- Dependabot version update schedule: defined in `.github/dependabot.yml`.
- Branch protection: this document recommends rules for `main`; a ruleset has not been applied.

## Protect `main`

Create a branch ruleset for `main` in the repository settings:

- Require pull requests before merging; do not use `main` for routine direct commits.
- Require the `CI / build-and-test` CI check to pass before merge. GitHub displays the exact check name after a workflow run; select the check produced by `.github/workflows/ci.yml`.
- Require conversation resolution and prevent branch deletion or force pushes.
- Require one approving review when another maintainer is available. For a one-maintainer project, do not require an approval that no one can provide; retain required CI and review each change before merging.
- Keep bypass access limited to maintainers for urgent fixes.

## Actions and release secrets

Keep the default `GITHUB_TOKEN` permissions read-only unless a workflow needs more. Grant extra permissions only in the workflow that needs them. CI and pull-request workflows must not receive publishing or deployment secrets.

The npm publish workflow runs on a published GitHub release, a `v*` tag, or manual dispatch. Store `NPM_TOKEN` as an Actions secret; never expose it to pull request workflows.

Review this checklist whenever repository ownership, publishing, or CI changes.
