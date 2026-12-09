import { Component, Suspense, lazy, useState, type ComponentProps, type ReactNode } from "react";
import type { EmbeddedBrowserSurface } from "./EmbeddedBrowserSurface";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";

type EmbeddedBrowserSurfaceProps = ComponentProps<typeof EmbeddedBrowserSurface>;

// A fresh lazy component per attempt: React keeps a failed import's rejection,
// so Retry needs a new one to fetch the chunk again.
const loadSurface = () =>
  lazy(() =>
    import("./EmbeddedBrowserSurface").then((module) => ({
      default: module.EmbeddedBrowserSurface,
    })),
  );

class SurfaceLoadBoundary extends Component<
  { readonly children: ReactNode; readonly onRetry: () => void },
  { readonly failed: boolean }
> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    if (!this.state.failed) return this.props.children;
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
  const [attempt, setAttempt] = useState(() => ({ count: 0, Surface: loadSurface() }));
  const { Surface } = attempt;
  return (
    <SurfaceLoadBoundary
      key={attempt.count}
      onRetry={() => setAttempt((last) => ({ count: last.count + 1, Surface: loadSurface() }))}
    >
      <Suspense fallback={null}>
        <Surface {...props} />
      </Suspense>
    </SurfaceLoadBoundary>
  );
}
