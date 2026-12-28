import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTES, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  LOCAL_HOST_ID,
  ProjectBootstrap,
  decodeHostAnswer,
  type AutomationCommandResult,
  type AutomationDetailResponse,
  type AutomationEventSourceChoice,
  type AutomationHistoryResponse,
  type AutomationId,
  type AutomationListResponse,
  type AutomationMode,
  type AutomationSummary,
  type ProjectId,
  type ProviderRegistrySnapshot,
} from "@octant/contracts";
import { CheckoutThreadBootstrap } from "@octant/contracts/checkout-threads";
import type { ServerProjectEntry } from "@octant/contracts/server-projects";
import { buildModelPickerGroups } from "@octant/domain";
import type { AutomationEditorCatalog } from "@octant/domain/automation-center-model";
import {
  automationServerProviderChoices,
  buildAutomationEditorCatalog,
  type AutomationServerCodeProject,
  type AutomationServerWorkProject,
} from "@octant/domain/automation-editor-catalog";
import { createAgentProfileClient } from "./agentProfileClient";
import {
  AutomationClientFailure,
  createAutomationClient,
  type AutomationClient,
  type AutomationClientCommand,
} from "./automationClient";
import type { MobileRemoteTransport } from "./mobileInboxClient";
import { createMobileProductFetch, MOBILE_PRODUCT_BASE_URL } from "./mobileProductFetch";
import { fetchMobileProviderCatalog } from "./mobileProviderClient";
import { fetchMobileServerProjects } from "./mobileServerProjectsClient";

const LIST_PAGE_LIMIT = 100;
/** Keeps a computer with a very long list from turning one read into a long walk. */
const MAX_LIST_PAGES = 10;
const HISTORY_PAGE_LIMIT = 20;

/**
 * What a read came to. A computer that is away, one that does not allow this
 * device and one too old for the page are answers the page has to word, so
 * none of them is thrown.
 */
export type MobileAutomationRead<T> =
  | { readonly status: "loaded"; readonly value: T }
  /** The computer does not let this device read its automations. */
  | { readonly status: "refused" }
  /** The computer has no such page: it runs an older Octant. */
  | { readonly status: "outdated" }
  /** The automation is gone, or belongs to a Project this device cannot open. */
  | { readonly status: "gone" }
  | {
      readonly status: "failed";
      /** `history`: the computer could not rebuild its record, so nothing it lists can be trusted. */
      readonly reason: "unreachable" | "unavailable" | "history";
    };

export interface MobileAutomationList {
  readonly items: ReadonlyArray<AutomationSummary>;
  /** The computer has more automations than one read walks. */
  readonly truncated: boolean;
}

/** What a change came to: the computer's answer, or why there is none. */
export type MobileAutomationChange =
  | {
      readonly status: "done";
      readonly result: Exclude<
        AutomationCommandResult,
        { readonly kind: "automation-command-failed" | "automation-run-active-conflict" }
      >;
    }
  /** The computer said no, in its own words. */
  | { readonly status: "refused"; readonly message: string; readonly stale: boolean }
  /** A run is already going, so another was not started. */
  | { readonly status: "active-run" }
  /** This device's session does not allow the change. */
  | { readonly status: "not-allowed" }
  /** No answer came back, so the change may or may not have happened. */
  | { readonly status: "unconfirmed" };

/** One model a run may use, as a picker names it. */
export interface MobileAutomationModel {
  readonly mode: AutomationMode;
  readonly providerInstanceId: string;
  readonly modelId: string;
  readonly label: string;
  readonly provider: string;
  readonly driverKind: string;
  /** Runs on Octant's own runtime, the only one a Project on a server takes. */
  readonly onHarness: boolean;
}

export interface MobileAutomationCatalog {
  readonly editor: AutomationEditorCatalog;
  readonly models: ReadonlyArray<MobileAutomationModel>;
  /** The models each execution profile is held to; a profile that is absent takes any. */
  readonly modelsByProfile: ReadonlyMap<string, ReadonlyArray<string>>;
}

/** The computer's own automation client, over a phone's paired session. */
export function createMobileAutomationClient(transport: MobileRemoteTransport): AutomationClient {
  return createAutomationClient({
    baseUrl: MOBILE_PRODUCT_BASE_URL,
    fetch: createMobileProductFetch(transport),
    // A phone proves itself with its session; the product fetch drops the header.
    windowCapability: "",
  });
}

function failedRead(cause: unknown, missing: "outdated" | "gone"): MobileAutomationRead<never> {
  if (!(cause instanceof AutomationClientFailure)) {
    return { status: "failed", reason: "unreachable" };
  }
  if (cause.status === 401 || cause.status === 403) return { status: "refused" };
  if (cause.status === 404 || cause.status === 405) return { status: missing };
  return {
    status: "failed",
    reason:
      cause.category === "network" || cause.category === "timeout" || cause.category === "aborted"
        ? "unreachable"
        : "unavailable",
  };
}

/** Every automation this device may see on one computer, archived ones included. */
export async function listMobileAutomations(
  transport: MobileRemoteTransport,
  signal?: AbortSignal,
): Promise<MobileAutomationRead<MobileAutomationList>> {
  const client = createMobileAutomationClient(transport);
  const items: AutomationSummary[] = [];
  let cursor: string | undefined;
  try {
    for (let page = 0; page < MAX_LIST_PAGES; page += 1) {
      const answer: AutomationListResponse = await client.list(
        { limit: LIST_PAGE_LIMIT, ...(cursor === undefined ? {} : { cursor }) },
        signal,
      );
      if (answer.historyUnavailable === true) return { status: "failed", reason: "history" };
      items.push(...answer.items);
      cursor = answer.nextCursor;
      if (cursor === undefined) break;
    }
  } catch (cause) {
    return failedRead(cause, "outdated");
  }
  return { status: "loaded", value: { items, truncated: cursor !== undefined } };
}

export async function readMobileAutomation(
  transport: MobileRemoteTransport,
  automationId: string,
  signal?: AbortSignal,
): Promise<MobileAutomationRead<AutomationDetailResponse>> {
  try {
    const value = await createMobileAutomationClient(transport).get(
      automationId as AutomationId,
      signal,
    );
    return { status: "loaded", value };
  } catch (cause) {
    return failedRead(cause, "gone");
  }
}

/** One page of an automation's runs, newest first. */
export async function readMobileAutomationHistory(
  transport: MobileRemoteTransport,
  automationId: string,
  cursor?: string,
  signal?: AbortSignal,
): Promise<MobileAutomationRead<AutomationHistoryResponse>> {
  try {
    const value = await createMobileAutomationClient(transport).history(
      {
        automationId: automationId as AutomationId,
        limit: HISTORY_PAGE_LIMIT,
        ...(cursor === undefined ? {} : { cursor }),
      },
      signal,
    );
    return { status: "loaded", value };
  } catch (cause) {
    return failedRead(cause, "gone");
  }
}

/**
 * Asks the computer for one change. The command carries the version the person
 * was looking at, so a change made elsewhere since is refused, not overwritten.
 */
export async function changeMobileAutomation(
  transport: MobileRemoteTransport,
  command: AutomationClientCommand,
): Promise<MobileAutomationChange> {
  let result: AutomationCommandResult;
  try {
    result = await createMobileAutomationClient(transport).execute(command);
  } catch (cause) {
    const status = cause instanceof AutomationClientFailure ? cause.status : 0;
    return status === 401 || status === 403 ? { status: "not-allowed" } : { status: "unconfirmed" };
  }
  if (result.kind === "automation-command-failed") {
    return {
      status: "refused",
      message: result.message,
      stale: result.reason === "stale-version",
    };
  }
  if (result.kind === "automation-run-active-conflict") return { status: "active-run" };
  return { status: "done", result };
}

function catalogModels(snapshot: ProviderRegistrySnapshot): ReadonlyArray<MobileAutomationModel> {
  const observedByInstance = new Map(
    snapshot.observedStates.map((state) => [state.instanceId, state] as const),
  );
  return THREAD_ROUTES.flatMap((mode) =>
    buildModelPickerGroups({
      instances: snapshot.instances,
      observedByInstance,
      providerOrder: snapshot.defaults.providerOrder,
      hiddenModels: snapshot.defaults.hiddenModels,
      mode,
    }).flatMap((group) =>
      group.sections.flatMap((section) =>
        section.models
          .filter((picker) => picker.unavailableReason === undefined)
          .map((picker) => ({
            mode,
            providerInstanceId: String(group.instance.id),
            modelId: String(picker.model.id),
            label: picker.model.displayName,
            provider: group.instance.displayName,
            driverKind: String(group.instance.driverKind),
            onHarness: group.runtime === "octant-harness",
          })),
      ),
    ),
  );
}

function serverProjectsOf(entries: ReadonlyArray<ServerProjectEntry>): {
  readonly [THREAD_ROUTE.checkout]: ReadonlyArray<AutomationServerCodeProject>;
  readonly [THREAD_ROUTE.folder]: ReadonlyArray<AutomationServerWorkProject>;
} {
  const entry = (project: ServerProjectEntry) => ({
    projectId: project.id as ProjectId,
    name: project.name,
    location: project.folder,
  });
  return {
    code: entries
      .filter((project) => project.mode !== THREAD_ROUTE.folder)
      .map((project) => ({
        ...entry(project),
        ...(project.codeBinding === undefined ? {} : { codeBinding: project.codeBinding }),
      })),
    work: entries.flatMap((project) =>
      project.mode === THREAD_ROUTE.folder && project.workBindingRevisionId !== undefined
        ? [{ ...entry(project), bindingRevisionId: project.workBindingRevisionId }]
        : [],
    ),
  };
}

async function readJson<T>(
  transport: MobileRemoteTransport,
  path: string,
  decode: (value: unknown) => T,
): Promise<T> {
  const response = await transport.authenticatedFetch({ method: "GET", path });
  if (!response.ok) {
    throw new AutomationClientFailure("http", "The computer did not answer.", response.status);
  }
  return decode(await response.json());
}

/**
 * The computer's own facts an automation is made from: its Projects with their
 * bindings, its agent profiles, the models it can run now and its event
 * sources. The same builder the computer's editor uses reads them, so a phone
 * offers what a window does. Projects, profiles and models have to load; Code
 * checkouts, Projects on servers and event sources only leave out what they
 * would have offered.
 */
export async function readMobileAutomationCatalog(
  transport: MobileRemoteTransport,
  person: { readonly hostLabel: string; readonly actorId: string },
): Promise<MobileAutomationRead<MobileAutomationCatalog>> {
  const profiles = createAgentProfileClient({
    baseUrl: MOBILE_PRODUCT_BASE_URL,
    fetch: createMobileProductFetch(transport),
    windowCapability: "",
  });
  const client = createMobileAutomationClient(transport);
  try {
    const [
      projects,
      agentProfiles,
      providers,
      checkoutThreadBootstrap,
      serverEntries,
      eventSources,
    ] = await Promise.all([
      readJson(transport, "/api/projects/bootstrap", decodeHostAnswer(ProjectBootstrap)),
      profiles.list(),
      fetchMobileProviderCatalog(transport),
      readJson(transport, "/api/code/bootstrap", decodeHostAnswer(CheckoutThreadBootstrap)).catch(
        () => undefined,
      ),
      fetchMobileServerProjects(transport),
      client.eventSources?.().catch((): ReadonlyArray<AutomationEventSourceChoice> => []) ?? [],
    ]);
    const unavailable = new Set(
      projects.availability
        .filter((entry) => entry.status === "unavailable")
        .map((entry) => String(entry.projectId)),
    );
    const models = catalogModels(providers);
    const choices = (mode: AutomationMode) =>
      models
        .filter((model) => model.mode === mode)
        .map(({ providerInstanceId, modelId }) => ({ providerInstanceId, modelId }));
    const harness = new Set(
      models.filter((model) => model.onHarness).map((model) => model.providerInstanceId),
    );
    const onServers = (mode: FolderBoundRoute) =>
      choices(mode).map((choice) => ({
        instanceId: choice.providerInstanceId,
        modelId: choice.modelId,
      }));
    const editor = buildAutomationEditorCatalog({
      hostId: String(LOCAL_HOST_ID),
      hostLabel: person.hostLabel,
      actorId: person.actorId,
      projects: projects.active.filter(
        (project) =>
          !unavailable.has(String(project.id)) &&
          !("origin" in project && project.origin === "scratch"),
      ),
      profiles: agentProfiles,
      providerChoicesByMode: {
        [THREAD_ROUTE.text]: choices(THREAD_ROUTE.text),
        [THREAD_ROUTE.folder]: choices(THREAD_ROUTE.folder),
        [THREAD_ROUTE.checkout]: choices(THREAD_ROUTE.checkout),
      },
      checkoutThreadBootstrap,
      serverProjects: serverProjectsOf(serverEntries),
      serverProviderChoicesByMode: automationServerProviderChoices(
        [...harness].map((id) => ({ runtime: "octant-harness", instance: { id } })),
        { work: onServers(THREAD_ROUTE.folder), code: onServers(THREAD_ROUTE.checkout) },
      ),
    });
    return {
      status: "loaded",
      value: {
        editor: { ...editor, eventSources },
        models,
        modelsByProfile: new Map(
          agentProfiles
            .filter((profile) => profile.modelConstraints.length > 0)
            .map((profile) => [String(profile.id), profile.modelConstraints.map(String)]),
        ),
      },
    };
  } catch (cause) {
    const status =
      cause !== null && typeof cause === "object" && "category" in cause
        ? cause.category
        : undefined;
    if (status === "unauthorized" || status === "rejected") return { status: "refused" };
    return failedRead(cause, "outdated");
  }
}
