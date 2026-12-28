import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { FolderlessThreadClient } from "@octant/client-runtime/folderless-thread-client";
import { autoReviewFor } from "../checkout/autoReview";
import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import type { WorkMutationClient } from "@octant/client-runtime/work-mutation-client";
import type { WorkRequestClient } from "@octant/client-runtime/work-request-client";
import type { FolderThreadClient } from "@octant/client-runtime/folder-thread-client";
import type { FolderTurnClient } from "@octant/client-runtime/folder-turn-client";
import { decodeThreadId, type ThreadId } from "@octant/contracts/thread-id";
import type { HostId } from "@octant/contracts/host";
import type { ZenSourceContext, ZenThreadCatalogEntry } from "@octant/contracts/zen";
import { buildModelPickerGroups } from "@octant/domain";
import type { ZenLiveCardActivity } from "@octant/domain";
import { lazy, Suspense, useCallback, useMemo, type ReactNode } from "react";
const FolderlessWorkspace = lazy(() =>
  import("../folderless/FolderlessWorkspace").then((module) => ({
    default: module.FolderlessWorkspace,
  })),
);
import {
  useFolderlessThreadController,
  type FolderlessThreadReadCursorStore,
} from "../folderless/useFolderlessThreadController";
import {
  useCheckoutThreadController,
  type CheckoutThreadReadCursorStore,
} from "../checkout/useCheckoutThreadController";
import { useThreadActivityRevision } from "../polling/ThreadActivityRevisions";
import type { ProviderController } from "../providers/useProviderController";
import { OctantButton } from "../ui/base/OctantButton";
const FolderWorkspace = lazy(() =>
  import("../folder/FolderWorkspace").then((module) => ({
    default: module.FolderWorkspace,
  })),
);
import type { ZenLiveThreadCard } from "./ZenThreadElement";
import { OctantAlert } from "../ui/base/OctantAlert";

const ZenCheckoutWorkspace = lazy(() =>
  import("../checkout/CheckoutWorkspace").then(({ CheckoutWorkspace }) => ({
    default: CheckoutWorkspace,
  })),
);

/**
 * The provider facts a card reads. Narrowed on purpose: a card presents the
 * provider and model of its own thread honestly and has no business with the
 * rest of the provider controller's mutations.
 */
export type ZenCardProviderView = Pick<
  ProviderController,
  "defaults" | "instances" | "observedByInstance" | "snapshot"
>;

/**
 * The thread surfaces this window can lend to a card.
 *
 * A missing client is not an error: it means this window cannot host that mode
 * live, and the card stays its metadata reading rather than presenting an empty
 * conversation as the thread.
 */
export interface ZenLiveThreadClients {
  readonly folderlessThreadClient?: FolderlessThreadClient;
  readonly folderlessThreadReadCursorStore?: FolderlessThreadReadCursorStore;
  readonly checkoutThreadClient?: CheckoutThreadClient;
  readonly checkoutThreadReadCursorStore?: CheckoutThreadReadCursorStore;
  readonly providerController?: ZenCardProviderView;
  readonly serverUrl?: string;
  readonly windowCapability?: string;
  readonly folderThreadClient?: FolderThreadClient;
  readonly folderTurnClient?: FolderTurnClient;
  readonly workRequestClient?: WorkRequestClient;
  readonly workMutationClient?: WorkMutationClient;
}

export interface ZenLiveThreadCardInput {
  readonly sourceContext: ZenSourceContext;
  readonly entry: ZenThreadCatalogEntry;
  readonly activity: ZenLiveCardActivity;
  readonly clients: ZenLiveThreadClients;
}

/**
 * Decide what one pinned card shows.
 *
 * The card's source context is the only thing consulted: it names the mode and
 * the exact thread, and the surface built from it holds its own controller and
 * its own stream. Two cards in the same space share nothing but the clients
 * they each opened a connection with, so neither can read, steer, or approve
 * for the other, and the focus zone itself grants no authority at all.
 */
export function resolveZenLiveThreadCard(
  input: ZenLiveThreadCardInput,
): ZenLiveThreadCard | undefined {
  const surface = buildCardSurface(input.sourceContext, input.entry, input.clients);
  if (surface === undefined) return undefined;
  if (input.activity.activity === "frozen") {
    return { status: "paused", reason: input.activity.reason };
  }
  return { status: "streaming", surface };
}

function buildCardSurface(
  sourceContext: ZenSourceContext,
  entry: ZenThreadCatalogEntry,
  clients: ZenLiveThreadClients,
): ReactNode | undefined {
  if (sourceContext.threadKind === THREAD_ROUTE.text) {
    const { folderlessThreadClient, folderlessThreadReadCursorStore } = clients;
    if (folderlessThreadClient === undefined || folderlessThreadReadCursorStore === undefined)
      return undefined;
    return (
      <ZenFolderlessCardSurface
        folderlessThreadClient={folderlessThreadClient}
        folderlessThreadReadCursorStore={folderlessThreadReadCursorStore}
        {...(clients.providerController === undefined
          ? {}
          : { providerController: clients.providerController })}
        threadId={decodeThreadId(String(sourceContext.threadId))}
      />
    );
  }
  if (sourceContext.threadKind === THREAD_ROUTE.folder) {
    const { folderThreadClient } = clients;
    if (folderThreadClient === undefined) return undefined;
    return (
      <ZenWorkCardSurface
        hostId={sourceContext.hostId}
        {...(clients.providerController === undefined
          ? {}
          : { providerController: clients.providerController })}
        threadClient={folderThreadClient}
        threadId={decodeThreadId(String(sourceContext.threadId))}
        title={entry.title}
        {...(clients.folderTurnClient === undefined
          ? {}
          : { turnClient: clients.folderTurnClient })}
        {...(clients.workRequestClient === undefined
          ? {}
          : { requestClient: clients.workRequestClient })}
        {...(clients.workMutationClient === undefined
          ? {}
          : { mutationClient: clients.workMutationClient })}
        {...(clients.serverUrl === undefined ? {} : { serverUrl: clients.serverUrl })}
        {...(clients.windowCapability === undefined
          ? {}
          : { windowCapability: clients.windowCapability })}
      />
    );
  }
  const { checkoutThreadClient } = clients;
  if (checkoutThreadClient === undefined) return undefined;
  return (
    <ZenCodeCardSurface
      checkoutThreadClient={checkoutThreadClient}
      {...(clients.checkoutThreadReadCursorStore === undefined
        ? {}
        : { readCursorStore: clients.checkoutThreadReadCursorStore })}
      threadId={decodeThreadId(String(sourceContext.threadId))}
      {...(clients.providerController === undefined
        ? {}
        : { providerController: clients.providerController })}
      {...(clients.serverUrl === undefined ? {} : { serverUrl: clients.serverUrl })}
      {...(clients.windowCapability === undefined
        ? {}
        : { windowCapability: clients.windowCapability })}
    />
  );
}

/**
 * One text thread, live inside its card.
 *
 * The controller is built from this card's thread id, so the card streams its
 * own conversation regardless of what the workspace behind Zen has open.
 */
function ZenFolderlessCardSurface(props: {
  readonly folderlessThreadClient: FolderlessThreadClient;
  readonly folderlessThreadReadCursorStore: FolderlessThreadReadCursorStore;
  readonly providerController?: ZenCardProviderView;
  readonly threadId: ThreadId;
}) {
  const controller = useFolderlessThreadController({
    // The App-level controller already refreshes navigation from the Machine
    // change feed; a second timer here only repeated its reads once a second.
    navigationRefreshMs: 0,
    activeThreadId: props.threadId,
    client: props.folderlessThreadClient,
    readCursorStore: props.folderlessThreadReadCursorStore,
  });
  const providerController = props.providerController;
  const providerGroups = useMemo(
    () =>
      providerController === undefined
        ? []
        : buildModelPickerGroups({
            instances: providerController.instances ?? [],
            observedByInstance: providerController.observedByInstance ?? new Map(),
            providerOrder: providerController.defaults?.providerOrder ?? [],
            hiddenModels: providerController.defaults?.hiddenModels ?? [],
            mode: THREAD_ROUTE.text,
          }),
    [providerController],
  );
  if (controller.status === "disconnected" && controller.activeView === undefined) {
    return (
      <div className="zen-thread-element__unreachable">
        <OctantAlert tone="warning">
          {controller.errorMessage ?? "This thread could not be reached from the Zen desk."}
        </OctantAlert>
        <OctantButton onClick={controller.retry} size="sm" type="button" variant="secondary">
          Try again
        </OctantButton>
      </div>
    );
  }
  return (
    <Suspense
      fallback={
        <div className="zen-thread-element__unreachable">
          <p role="status">Opening this thread…</p>
        </div>
      }
    >
      <FolderlessWorkspace
        controller={controller}
        narrow
        providerGroups={providerGroups}
        {...(providerController?.snapshot === undefined
          ? {}
          : { providerSnapshot: providerController.snapshot })}
      />
    </Suspense>
  );
}

/** One folder thread, live inside its card, bound to that thread's own root. */
function ZenWorkCardSurface(props: {
  readonly hostId: HostId;
  readonly mutationClient?: WorkMutationClient;
  readonly providerController?: ZenCardProviderView;
  readonly requestClient?: WorkRequestClient;
  readonly serverUrl?: string;
  readonly threadClient: FolderThreadClient;
  readonly threadId: ThreadId;
  readonly title: string;
  readonly turnClient?: FolderTurnClient;
  readonly windowCapability?: string;
}) {
  const providerController = props.providerController;
  const providerGroups = useMemo(
    () =>
      providerController === undefined
        ? []
        : buildModelPickerGroups({
            instances: providerController.instances ?? [],
            observedByInstance: providerController.observedByInstance ?? new Map(),
            providerOrder: providerController.defaults?.providerOrder ?? [],
            hiddenModels: providerController.defaults?.hiddenModels ?? [],
            mode: THREAD_ROUTE.folder,
          }),
    [providerController],
  );
  return (
    <Suspense
      fallback={
        <div className="zen-thread-element__unreachable">
          <p role="status">Opening this thread…</p>
        </div>
      }
    >
      <FolderWorkspace
        hostId={props.hostId}
        {...(props.mutationClient === undefined ? {} : { mutationClient: props.mutationClient })}
        providerGroups={providerGroups}
        {...(props.requestClient === undefined ? {} : { requestClient: props.requestClient })}
        threadClient={props.threadClient}
        threadId={props.threadId}
        title={props.title}
        {...(props.turnClient === undefined ? {} : { turnClient: props.turnClient })}
        {...(props.serverUrl === undefined ? {} : { serverUrl: props.serverUrl })}
        {...(props.windowCapability === undefined
          ? {}
          : { windowCapability: props.windowCapability })}
      />
    </Suspense>
  );
}

/** One checkout thread, live inside its card, bound to the card's controller. */
function ZenCodeCardSurface(props: {
  readonly checkoutThreadClient: CheckoutThreadClient;
  readonly providerController?: ZenCardProviderView;
  readonly readCursorStore?: CheckoutThreadReadCursorStore;
  readonly serverUrl?: string;
  readonly threadId: ThreadId;
  readonly windowCapability?: string;
}) {
  const controller = useCheckoutThreadController({
    activeThreadId: props.threadId,
    client: props.checkoutThreadClient,
    navigationRefreshMs: 0,
    messageQueueRevision: useThreadActivityRevision("threadMessageQueue"),
    ...(props.readCursorStore === undefined ? {} : { readCursorStore: props.readCursorStore }),
  });
  const providerController = props.providerController;
  const providerGroups = useMemo(
    () =>
      providerController === undefined
        ? []
        : buildModelPickerGroups({
            instances: providerController.instances ?? [],
            observedByInstance: providerController.observedByInstance ?? new Map(),
            providerOrder: providerController.defaults?.providerOrder ?? [],
            hiddenModels: providerController.defaults?.hiddenModels ?? [],
            mode: THREAD_ROUTE.checkout,
          }),
    [providerController],
  );
  const nextUuid = useCallback(() => globalThis.crypto.randomUUID(), []);
  const autoReview =
    providerController === undefined
      ? undefined
      : autoReviewFor({
          providerInstanceId: controller?.activeView?.thread.providerInstanceId,
          instances: providerController.instances,
          observedByInstance: providerController.observedByInstance,
          chosen: controller?.bootstrap?.settings.autoReviewer,
          shieldModel: controller?.bootstrap?.settings.shieldModel,
        });
  const harnessAutoReviewSupported = autoReview?.status === "reviewer" ? true : undefined;
  if (controller === undefined) {
    return (
      <div className="zen-thread-element__unreachable">
        <p role="status">Opening this thread…</p>
      </div>
    );
  }
  return (
    <Suspense
      fallback={
        <div className="zen-thread-element__unreachable">
          <p role="status">Opening this thread…</p>
        </div>
      }
    >
      <ZenCheckoutWorkspace
        attachmentClient={props.checkoutThreadClient}
        controller={controller}
        nextUuid={nextUuid}
        operationClient={props.checkoutThreadClient}
        providerGroups={providerGroups}
        {...(harnessAutoReviewSupported === undefined ? {} : { harnessAutoReviewSupported })}
        {...(autoReview === undefined ? {} : { autoReview })}
        threadId={props.threadId}
        {...(props.serverUrl === undefined ? {} : { serverUrl: props.serverUrl })}
        {...(props.windowCapability === undefined
          ? {}
          : { windowCapability: props.windowCapability })}
      />
    </Suspense>
  );
}
