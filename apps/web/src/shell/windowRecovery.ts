const reloadWindow = () => globalThis.location.reload();

/**
 * A preview can only reload through its native menu, which checks unsaved
 * work and replaces the renderer. This also runs outside the React shell,
 * including when the root error boundary is all that remains.
 */
export function windowRecovery(message: string, onReload = reloadWindow) {
  if (globalThis.window?.octantHost?.worktreeFrontendReady !== undefined) {
    return { message: "Choose View → Reload Worktree Frontend or Restore Bundled UI." };
  }
  return { message, action: { label: "Reload Octant", onClick: onReload } };
}
