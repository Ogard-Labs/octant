import { Component, Suspense, lazy, useState, type ComponentProps, type ReactNode } from "react";
import type { EmbeddedBrowserSurface } from "./EmbeddedBrowserSurface";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";

type EmbeddedBrowserSurfaceProps = ComponentProps<typeof EmbeddedBrowserSurface>;

// React keeps a failed import's rejection inside its lazy component, so Retry
// replaces it with a new one. One lazy component is shared until then, so a
// remount after the chunk has loaded shows the page at once, with no empty
// frame while Suspense resolves it again.
const loadSurface = () =>
  lazy(() =>
    import("./EmbeddedBrowserSurface").then((module) => ({
      default: module.EmbeddedBrowserSurface,
    })),
  );
let Surface = loadSurface();

class SurfaceLoadBoundary extends Component<
  { readonly children: ReactNode; readonly onRetry: () => void; readonly retried: boolean },
  { readonly failed: boolean }
> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    if (!this.state.failed) return this.props.children;
    // Chromium may keep a failed module load and answer every later import of
    // it with the same failure (a browser that fetches it again follows the
    // HTML change whatwg/html#10327, which Chromium ships behind a flag), so a
    // Retry that failed too asks for a reload, as a workspace surface's
    // failed load does.
    if (this.props.retried)
      return (
        <OctantAlert
          action={
            <OctantButton
              onClick={() => window.location.reload()}
              type="button"
              variant="secondary"
            >
              Reload Octant
            </OctantButton>
          }
          tone="warning"
        >
          The Browser page could not load. Reload Octant to try again.
        </OctantAlert>
      );
    return (
      <OctantAlert
        action={
          <OctantButton onClick={this.props.onRetry} type="button" variant="secondary">
            Retry
          </OctantButton>
        }
        tone="warning"
      >
        The Browser page could not load.
      </OctantAlert>
    );
  }
}

/**
 * The embedded Browser page, its accessibility mirror and its text input load
 * when a page is first shown, not with the window; a failed load stays in this
 * slot with Retry, so the surrounding pane keeps working.
 */
export function EmbeddedBrowserSurfaceOnFirstUse(props: EmbeddedBrowserSurfaceProps) {
  const [attempt, setAttempt] = useState(0);
  return (
    <SurfaceLoadBoundary
      key={attempt}
      retried={attempt > 0}
      onRetry={() => {
        Surface = loadSurface();
        setAttempt((last) => last + 1);
      }}
    >
      <Suspense fallback={null}>
        <Surface {...props} />
      </Suspense>
    </SurfaceLoadBoundary>
  );
}
