import {
  Component,
  lazy,
  type ComponentType,
  type LazyExoticComponent,
  type ReactNode,
} from "react";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";

/** A part that loads on first use, and loads again when the person retries. */
export interface RetryableLazy<P extends object> {
  /** The latest load, shared by every mount, so a reopened slot keeps a retry that worked. */
  readonly current: () => LazyExoticComponent<ComponentType<P>>;
  /** Starts a fresh load. React keeps a failed lazy import's rejection for good. */
  readonly retry: () => void;
}

export function retryableLazy<P extends object>(
  load: () => Promise<{ readonly default: ComponentType<P> }>,
): RetryableLazy<P> {
  let latest = lazy(load);
  return {
    current: () => latest,
    retry: () => {
      latest = lazy(load);
    },
  };
}

/**
 * Keeps a lazily loaded part's failure inside its own slot: one line saying
 * what could not load, and Retry, which renders the part from a fresh load.
 */
export class RetryOnLoadFailure extends Component<
  { readonly what: string; readonly onRetry: () => void; readonly children: ReactNode },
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
          <OctantButton
            onClick={() => {
              this.props.onRetry();
              this.setState({ failed: false });
            }}
            size="sm"
            type="button"
            variant="secondary"
          >
            Retry
          </OctantButton>
        }
        layout="row"
        tone="danger"
      >
        {this.props.what} could not load.
      </OctantAlert>
    );
  }
}
