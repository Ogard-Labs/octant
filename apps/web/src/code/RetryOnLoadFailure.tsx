import {
  Component,
  lazy,
  type ComponentType,
  type LazyExoticComponent,
  type ReactNode,
} from "react";
import { OctantButton } from "../ui/base/OctantButton";

/**
 * A part that loads on first use, loaded again on each retry. React keeps a
 * failed lazy import's rejection for good, so a retry needs a fresh `lazy`.
 */
export function retryableLazy<P extends object>(
  load: () => Promise<{ readonly default: ComponentType<P> }>,
): (attempt: number) => LazyExoticComponent<ComponentType<P>> {
  const loaded = new Map<number, LazyExoticComponent<ComponentType<P>>>();
  return (attempt) => {
    const known = loaded.get(attempt);
    if (known !== undefined) return known;
    const next = lazy(load);
    loaded.set(attempt, next);
    return next;
  };
}

/**
 * Keeps a lazily loaded part's failure inside its own slot: one line saying
 * what could not load, and Retry, which renders the part from a fresh load.
 */
export class RetryOnLoadFailure extends Component<
  { readonly what: string; readonly children: (attempt: number) => ReactNode },
  { readonly failed: boolean; readonly attempt: number }
> {
  override state = { failed: false, attempt: 0 };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    if (!this.state.failed) return this.props.children(this.state.attempt);
    return (
      <p className="retry-on-load-failure" role="alert">
        {this.props.what} could not load.{" "}
        <OctantButton
          onClick={() => this.setState((state) => ({ failed: false, attempt: state.attempt + 1 }))}
          size="sm"
          type="button"
          variant="secondary"
        >
          Retry
        </OctantButton>
      </p>
    );
  }
}
