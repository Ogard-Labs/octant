import { lazy } from "react";

const UsageWorkspace = lazy(() =>
  import("../usage/UsageWorkspace").then((module) => ({ default: module.UsageWorkspace })),
);
// Surfaces most sessions never open stay out of the first bundle: pairing a
// remote device and Zen.
const RemotePairingView = lazy(() =>
  import("../remote/RemotePairingView").then((module) => ({ default: module.RemotePairingView })),
);
// Host notices load after the window first renders.
const LazyHostNoticeToasts = lazy(() =>
  import("../host/HostNoticeToasts").then((module) => ({ default: module.HostNoticeToasts })),
);
// A sidebar change's Undo notice loads after the window first renders.
const LazyThreadRestUndoHost = lazy(() =>
  import("../app/ThreadRestUndoToast").then((module) => ({
    default: module.ThreadRestUndoHost,
  })),
);
const ZenSurface = lazy(() =>
  import("../zen/ZenSurface").then((module) => ({ default: module.ZenSurface })),
);
const ZenCanvasCard = lazy(() =>
  import("../zen/ZenCanvasCard").then((module) => ({ default: module.ZenCanvasCard })),
);
const ZenResearchDock = lazy(() =>
  import("../zen/ZenResearchDock").then((module) => ({ default: module.ZenResearchDock })),
);
const ZenTerminalCard = lazy(() =>
  import("../zen/ZenTerminalCard").then((module) => ({ default: module.ZenTerminalCard })),
);
const ZenProjectResearchDock = lazy(() =>
  import("../zen/ZenProjectResearchDock").then((module) => ({
    default: module.ZenProjectResearchDock,
  })),
);
const ZenProjectTerminalCard = lazy(() =>
  import("../zen/ZenProjectTerminalCard").then((module) => ({
    default: module.ZenProjectTerminalCard,
  })),
);

// Opened only from a coordinator's Change… action, in a draft or a running thread.
const CoordinatorBoundsDialog = lazy(() =>
  import("../projects/CoordinatorBoundsDialog").then((module) => ({
    default: module.CoordinatorBoundsDialog,
  })),
);

// Opened only from Projects & folders, in a draft or on a thread.
const CoordinatorPlacesDialog = lazy(() =>
  import("../projects/CoordinatorPlacesDialog").then((module) => ({
    default: module.CoordinatorPlacesDialog,
  })),
);

// Opened only from Coordinate, on threads a person puts under a coordinator.
const ThreadDirectionDialog = lazy(() =>
  import("../projects/ThreadDirectionDialog").then((module) => ({
    default: module.ThreadDirectionDialog,
  })),
);

// Opening another computer's to-do carries that computer's whole remote
// workspace (Canvas, math, Markdown), so it loads only when a to-do opens there.
const RemoteTodoDraft = lazy(() =>
  import("../todos/RemoteTodoDraft").then((module) => ({ default: module.RemoteTodoDraft })),
);

const ProjectCreateDialog = lazy(() =>
  import("../projects/ProjectCreateDialog").then((module) => ({
    default: module.ProjectCreateDialog,
  })),
);

// A release's announcement and notes open once after an update, or when the
// person asks for the notes, so they load only then.
const WhatsNewAfterUpdate = lazy(() =>
  import("../settings/WhatsNewAfterUpdate").then((module) => ({
    default: module.WhatsNewAfterUpdate,
  })),
);

export {
  CoordinatorBoundsDialog,
  CoordinatorPlacesDialog,
  ThreadDirectionDialog,
  ProjectCreateDialog,
  LazyHostNoticeToasts,
  LazyThreadRestUndoHost,
  RemotePairingView,
  RemoteTodoDraft,
  UsageWorkspace,
  WhatsNewAfterUpdate,
  ZenCanvasCard,
  ZenProjectResearchDock,
  ZenProjectTerminalCard,
  ZenResearchDock,
  ZenSurface,
  ZenTerminalCard,
};
