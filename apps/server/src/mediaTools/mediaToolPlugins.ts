import type { ProjectId } from "@octant/contracts";
import type { ExtensionEffectiveSnapshot } from "@octant/contracts/extension-rpc";
import type { ExtensionMediaToolDeclaration } from "@octant/contracts/extensions";
import { isToolAllowedByAllowlist } from "@octant/domain";
import {
  MEDIA_TOOL_CONTRIBUTION_KIND,
  type MediaToolHostPort,
  type MediaToolResult,
  type MediaToolSet,
} from "@octant/plugin-api/media-tools";
import {
  registerContributedMediaTools,
  type ContributedMediaToolRegistration,
} from "@octant/plugin-host/media-tools";
import { combineAppManagedToolSets, type AppManagedToolSet } from "../providers/appManagedToolSet";
import type { TaintAppManagedToolResultsInput } from "../providers/appManagedToolTaint";
import { adaptMediaToolSet } from "../providers/mediaToolAdapter";
import { runMediaToolWorker, type MediaToolWorkerProcessOptions } from "./mediaToolWorkerProcess";

interface EffectiveMediaToolCandidate {
  readonly reference: {
    readonly extensionId: string;
    readonly packageId: string;
    readonly version: string;
    readonly digest: string;
  };
  readonly componentId: string;
  readonly modes: ExtensionEffectiveSnapshot["packages"][number]["compatibility"]["modes"];
  readonly declaration: ExtensionMediaToolDeclaration;
  readonly identity: string;
  readonly facts: {
    readonly installed: boolean;
    readonly trusted: boolean;
    readonly enabled: boolean;
  };
}

function candidates(
  snapshot: ExtensionEffectiveSnapshot,
): ReadonlyArray<EffectiveMediaToolCandidate> {
  return snapshot.packages.flatMap((pkg) => {
    if (pkg.source.kind === "bundled" || pkg.activationVersion === undefined) return [];
    return pkg.components.flatMap((state) => {
      const declaration = state.component.mediaTool;
      if (
        state.component.kind !== "media-tool" ||
        declaration === undefined ||
        state.effectiveState.kind !== "effective"
      ) {
        return [];
      }
      return [
        {
          reference: {
            extensionId: String(pkg.extensionId),
            packageId: String(pkg.packageId),
            version: String(pkg.version),
            digest: String(pkg.digest),
          },
          componentId: String(state.component.id),
          modes: pkg.compatibility.modes,
          declaration,
          identity: JSON.stringify([
            pkg.extensionId,
            pkg.packageId,
            pkg.version,
            pkg.digest,
            state.component.id,
            pkg.activationVersion,
            snapshot.scope,
            state.policy.revision,
            state.policy.hostAllowed,
            state.policy.modeAllowed,
            state.policy.projectAllowed,
            state.policy.threadAllowed,
            state.policy.policyAllowed,
          ]),
          facts: {
            installed: state.activation.installed,
            trusted: state.activation.trusted,
            enabled: state.activation.pluginDesired && state.activation.componentDesired,
          },
        },
      ];
    });
  });
}

function filterSetByAllowlist(
  set: MediaToolSet,
  toolConstraints: () => ReadonlyArray<string>,
): MediaToolSet | undefined {
  const initialConstraints = toolConstraints();
  const definitions = set.definitions.filter((definition) =>
    isToolAllowedByAllowlist(initialConstraints, definition.name),
  );
  if (definitions.length === 0) {
    void Promise.resolve(set.close()).catch(() => undefined);
    return undefined;
  }
  const offeredNames = new Set(definitions.map((definition) => definition.name));
  return {
    ...set,
    definitions,
    execute: async (call) => {
      if (!offeredNames.has(call.name) || !isToolAllowedByAllowlist(toolConstraints(), call.name)) {
        return { result: { status: "refused" }, isError: true, hostRefused: true };
      }
      return set.execute(call);
    },
  };
}

export interface ContributedMediaToolsTurnInput {
  readonly projectId: ProjectId | null;
  readonly threadId: string;
  readonly port: MediaToolHostPort;
  readonly toolConstraints?: () => ReadonlyArray<string>;
}

export type ContributedMediaToolsResolver = (
  input: ContributedMediaToolsTurnInput,
) => AppManagedToolSet | undefined;

export interface ContributedMediaToolsForTurnOptions {
  readonly worker: MediaToolWorkerProcessOptions;
  readonly snapshot: () => ExtensionEffectiveSnapshot | undefined;
  readonly port: MediaToolHostPort;
  readonly threadId: unknown;
  readonly toolConstraints?: () => ReadonlyArray<string>;
  readonly recordExternalContentIngestion?: TaintAppManagedToolResultsInput["recordExternalContentIngestion"];
  readonly uuid: () => string;
}

/**
 * Loads effective installed, trusted, enabled third-party `media-tool` packages
 * for one turn through `registerContributedMediaTools`, running every call
 * inside a confined out-of-process worker bridged over the turn's host-owned
 * `MediaToolHostPort` and enforcing fail-closed outside-content tainting
 * (including on plugin-generated errors).
 */
export function contributedMediaToolsForTurn(
  options: ContributedMediaToolsForTurnOptions,
): AppManagedToolSet | undefined {
  const currentSnapshot = options.snapshot();
  if (currentSnapshot === undefined) return undefined;
  const activeCandidates = candidates(currentSnapshot);
  if (activeCandidates.length === 0) return undefined;

  const contributions: ReadonlyArray<ContributedMediaToolRegistration> = activeCandidates.map(
    (candidate) => {
      const isEffective = () => {
        const latest = options.snapshot();
        return (
          latest !== undefined &&
          candidates(latest).some((value) => value.identity === candidate.identity)
        );
      };
      const declaredCapabilities = new Set(candidate.declaration.portCapabilities);
      return {
        packageId: candidate.reference.packageId,
        componentId: candidate.componentId,
        facts: candidate.facts,
        isEffective,
        plugin: {
          kind: MEDIA_TOOL_CONTRIBUTION_KIND,
          id: candidate.componentId,
          modes: candidate.modes,
          createTools: (turnPort) => {
            const stopped = new AbortController();
            return {
              definitions: candidate.declaration.tools.map((tool) => ({
                name: tool.name,
                description: tool.description,
                inputSchema: tool.inputSchema,
              })),
              taintPolicy: "outside-content",
              taintErrorResults: true,
              close: async () => {
                stopped.abort();
              },
              execute: async (call): Promise<MediaToolResult> => {
                const signal =
                  call.signal === undefined
                    ? stopped.signal
                    : AbortSignal.any([stopped.signal, call.signal]);
                const outcome = await runMediaToolWorker(options.worker, {
                  reference: candidate.reference,
                  componentId: candidate.componentId,
                  declaredCapabilities,
                  current: () => !stopped.signal.aborted && isEffective(),
                  port: turnPort,
                  toolName: call.name,
                  inputJson: call.inputJson,
                  signal,
                });
                if (outcome.kind === "tool-result") {
                  return {
                    result: outcome.result,
                    ...(outcome.isError === undefined ? {} : { isError: outcome.isError }),
                    ...(outcome.images === undefined ? {} : { images: outcome.images }),
                  };
                }
                if (outcome.kind === "refused") {
                  return { result: { status: "refused" }, isError: true };
                }
                return {
                  result: { status: "failed", error: "The media tool did not complete." },
                  isError: true,
                };
              },
            };
          },
        },
      };
    },
  );

  const registered = registerContributedMediaTools({
    contributions,
    port: options.port,
  });
  if (registered.length === 0) return undefined;

  const adapted: AppManagedToolSet[] = [];
  for (const set of registered) {
    const allowedSet =
      options.toolConstraints === undefined
        ? set
        : filterSetByAllowlist(set, options.toolConstraints);
    if (allowedSet === undefined) continue;
    adapted.push(
      adaptMediaToolSet({
        tools: allowedSet,
        threadId: options.threadId,
        ...(options.recordExternalContentIngestion === undefined
          ? {}
          : { recordExternalContentIngestion: options.recordExternalContentIngestion }),
        uuid: options.uuid,
      }),
    );
  }
  if (adapted.length === 0) return undefined;
  return combineAppManagedToolSets(...adapted);
}
