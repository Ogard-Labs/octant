import { OctantEmpty } from "../ui/base/OctantEmpty";
import { Component, type ReactNode } from "react";
import { windowRecovery } from "./windowRecovery";

export interface SettingsSurfaceErrorBoundaryProps {
  readonly children: ReactNode;
  readonly onReload: () => void;
}

interface SettingsSurfaceErrorBoundaryState {
  readonly failed: boolean;
}

export class SettingsSurfaceErrorBoundary extends Component<
  SettingsSurfaceErrorBoundaryProps,
  SettingsSurfaceErrorBoundaryState
> {
  override state = { failed: false };

  static getDerivedStateFromError(): SettingsSurfaceErrorBoundaryState {
    return { failed: true };
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="shell-boundary">
        <OctantEmpty
          {...windowRecovery(
            "Reload Octant to retry loading the Settings surface.",
            this.props.onReload,
          )}
          eyebrow="Settings"
          layout="page"
          role="alert"
          state="warning"
          title="Settings unavailable"
        />
      </main>
    );
  }
}
