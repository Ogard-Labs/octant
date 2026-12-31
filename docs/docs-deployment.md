# User guide ownership and publication

The VitePress guide lives in [Ogard-Labs/octant-site/docs](https://github.com/Ogard-Labs/octant-site/tree/main/docs).
Its source, dependencies, checks, theme projection and static build belong there;
there is no guide workspace or deployment workflow in this monorepo. Internal
architecture and design specifications remain here.

## Keeping application changes and the guide together

For a change that affects setup, security or user-visible behavior, edit the
owning internal specification here and update the relevant guide pages in a
companion PR in `octant-site`. Link both PRs in their descriptions. The PR
checklist requires that link or a reason the guide needs no update. Keep
unmerged behavior paired with its product PR rather than claiming it shipped.
Existing in-flight guide edits must be transferred to that repository before
their product PR lands; do not recreate `apps/docs`.
CI refuses tracked files under that old path so an older branch cannot
silently restore a second guide source.

For semantic theme changes, commit the theme package changes first, then generate
the guide's checked-in data projection. The exporter refuses uncommitted theme
sources so its immutable source URL always describes the exported values:

```sh
bun run docs:theme > /path/to/octant-site/docs/.vitepress/theme/theme-tokens.json
```

Use the executable directly (`bun scripts/export-docs-theme.ts`) if a runner
adds output to stdout. The JSON records an immutable source revision. Commit
it in the companion guide PR and run the site's theme tests and build. The
guide consumes this data without a workspace dependency or network fetch.

## Build and publication

The site repository's Docs workflow checks pull requests, merge-queue commits,
and main pushes, and can be run manually. It tests metadata, anchors, links,
sidebar coverage and types, checks formatting, and builds with:

- `OCTANT_DOCS_BASE=/docs/`
- `OCTANT_DOCS_URL=https://octant.sh/docs/`

Missing pages use the supported VitePress layout slot, and every link keeps the
`/docs/` base.

Each successful run uploads `docs/dist/` as `octant-docs-<commit SHA>`, retained
seven days, for review.

**A merge to the site's `main` publishes.** The server builds the site
repository's `Dockerfile` from the new commit by itself, and serves the landing
page at `/` and the guide at `/docs/`, with clean URLs and the supplied `404.html`
with HTTP status 404 for missing pages. Neither repository's workflow deploys or
needs server keys.

So merge a guide PR when its text is true for readers, or mark what no release has
yet. Merging stays Henrik's decision. After a merge, check the home page, a nested
page, assets, canonical URLs and the sitemap.
