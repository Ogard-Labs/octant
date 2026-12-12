# Legacy documents

History only. Nothing in this folder is a rule, and nothing here constrains
current work. Current product and architecture decisions live in
[Architecture](../architecture.md) and the owning topic specifications indexed
in [docs/design/README.md](../design/README.md).

| Path                                                   | What it was                                                                                                                                                                                                     |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [decisions/](decisions/README.md)                      | The closed design decision archive (0001 to 0164), moved from `docs/decisions/` on 2026-10-31                                                                                                                   |
| [plans/](plans/)                                       | Approved delivery plans whose rules moved into the specifications, including archived plans from `docs/plans/` and completed working plans (`spec-split-plan.md`, `custom-grounds.md`, `subthread-progress.md`) |
| [fx-acp-compatibility.md](fx-acp-compatibility.md)     | A compatibility probe of one ACP agent; that agent is withheld today                                                                                                                                            |
| [release-boundary-holds.md](release-boundary-holds.md) | The start gates of two release holds, both lifted; the architecture owns the release scope                                                                                                                      |

Current documents do not link into this folder, and `bun run decisions:check`
refuses such a link. Each file kept its history across the move.
