## What

One or two sentences: what changes and why a user or contributor cares.

Delivers: Fixes OCT-___

Keep the line above when delivering a tracked Linear issue (use "Part of OCT-___"
for one layer of a stack). Omit the line for an ad-hoc fix or docs PR with no
Linear issue — never file an issue just to fill it in. The "One pull request per
issue" check reads only that line.

## User guide

Link the companion guide PR in [octant-site](https://github.com/Ogard-Labs/octant-site),
or explain why this change needs no user-guide update. Link this PR back from
the guide PR. The guide source lives in `octant-site/docs`, not this repository.

## How to verify

Map changed acceptance criteria to evidence: check/scenario, commit or build,
environment, result, and limitations. Existing evidence may be reused when its
relevant inputs are unchanged; label cached results. Name any exact remaining
closure action and its owner.

## Checklist

- [ ] Existing or new coverage and applicable acceptance checks prove the changed behavior; omissions are explained
- [ ] Applicable local checks pass under AGENTS.md; required exact-head CI must pass before merge
- [ ] Current specification and affected user docs describe the resulting behavior; conflicting summaries are reconciled
- [ ] No unrelated changes

Issue closure follows [AGENTS.md](../AGENTS.md#issue-closeout). A passing check
or ready PR alone does not imply that the issue's delivery target is met.
