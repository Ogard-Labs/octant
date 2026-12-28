import { DEFAULT_PRODUCT_SURFACE_SETTINGS } from "@octant/contracts/thread-route";
import { Component, lazy, Suspense, StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { IconDefaults } from "./ui/IconDefaults";
import { OctantEmpty } from "./ui/base/OctantEmpty";
import { App } from "./App";
import { followInputModality } from "./lib/inputModality";
import { markInteraction, traceFirstThreadRows } from "./polling/interactionTrace";
import { getInjectedHostBridge } from "./shell/hostBridge";
import { applyRememberedThemeMode } from "./theme/firstPaintTheme";
import { followSystemIncreasedContrast } from "./theme/increasedContrastAttribute";

class AppErrorBoundary extends Component<
  { readonly children: ReactNode },
  { readonly failed: boolean }
> {
  override state = { failed: false };

  static getDerivedStateFromError(): { readonly failed: boolean } {
    return { failed: true };
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="shell-boundary">
        <OctantEmpty
          action={{ label: "Reload Octant", onClick: () => window.location.reload() }}
          eyebrow="Octant"
          layout="page"
          message="Reload Octant to recover the window."
          role="alert"
          state="warning"
          title="Something went wrong"
        />
      </main>
    );
  }
}

// Every module the entry imports has evaluated by now; the opt-in launch
// benchmark reads the gap between this and the window opening.
markInteraction("renderer", "entry-evaluated");
traceFirstThreadRows();

const root = document.getElementById("root");
if (!root) throw new Error("Octant root element is missing");
const hostBridge = getInjectedHostBridge();
const pairedClient = window.octantPairedClient;
const PairedDesktop = lazy(() => import("./host/PairedDesktop"));
// Before the first render: screens ahead of the settings provider still honour
// the system contrast preference.
followSystemIncreasedContrast();
applyRememberedThemeMode();
followInputModality();

const reactRoot = createRoot(root);
const show = (view: ReactNode) =>
  reactRoot.render(
    <StrictMode>
      <IconDefaults>
        <AppErrorBoundary>{view}</AppErrorBoundary>
      </IconDefaults>
    </StrictMode>,
  );
const app =
  pairedClient === undefined ? (
    <App
      settings={DEFAULT_PRODUCT_SURFACE_SETTINGS}
      {...(hostBridge === undefined ? {} : { hostBridge })}
    />
  ) : (
    <Suspense fallback={<OctantEmpty state="loading" title="Opening computers" />}>
      <PairedDesktop bridge={pairedClient} />
    </Suspense>
  );
// The desktop opens this window while its host still starts. Until the window
// is registered the page has no host address, so it shows that it is opening
// (its first paint, which shows the window) and draws the app only then.
const started = hostBridge?.windowStarted?.();
const boundary = (view: ReactNode) => show(<main className="shell-boundary">{view}</main>);
if (started === undefined) show(app);
else {
  boundary(<OctantEmpty state="loading" title="Opening Octant" />);
  started.then(
    () => show(app),
    () => boundary(<OctantEmpty layout="page" state="warning" title="Octant could not start" />),
  );
}
