# Code checkouts and worktrees

[Architecture](../architecture.md#modes-chat-work-and-code) states the system boundary.

## Code line attribution

- **Code line attribution.** A checkout-bound read reuses that thread's final
  review captures. A private bare Git repository under the host data directory
  links each changed baseline to the previous final tree and each final tree
  to its turn. Git alternates read the checkout's common object store, including
  for a linked worktree. Git writes synthetic objects and refs only in the
  private repository. Live attribution blames confined file bytes and captured
  review blames its exact final tree. The retained history is keyed by the
  checkout and its final captures and rechecks tree availability on every
  read. A missing tree breaks the chain at that turn and the reachable newer
  suffix can still identify lines it changed. Thread purge removes its private
  repository. [Workspace](workspace.md#file-editing) owns the controls
  and meaning of the readings.
