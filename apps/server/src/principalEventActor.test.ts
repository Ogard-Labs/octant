import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { eventActorForPrincipal } from "./principalEventActor";

const SOURCE_ROOT = import.meta.dirname;

/** What a module calls when it judges a device the host's own person paired as that person. */
const JUDGES_A_DEVICE_AS_THE_PERSON =
  /\b(principalActsAsHostPerson|principalIsDirectlyPaired|principalAuthorityKind|boundPrincipalIsRestricted)\b/;

/**
 * Modules that judge such a device without resolving its actor themselves,
 * each with where the actor is named instead. A new module belongs here only
 * with a reason a reader can check.
 */
const NAMES_THE_ACTOR_ELSEWHERE: Readonly<Record<string, string>> = {
  "activeWork/activeWorkService.ts":
    "filters the activity list for its reader and writes nothing to the journal",
  "archivedWorktreeRoutes.ts": "lists and deletes archived git worktrees on disk; journals nothing",
  "clientPrincipal.ts": "defines the judgement",
  "codeOperationApprovalRoutes.ts":
    "prepares and mints a one-use approval held in memory; journals nothing, and the command that spends the approval names the device",
  "continueOnDesktopRoutes.ts":
    "holds one-use navigation offers for a local window or a directly paired phone and writes nothing to the journal",
  "credentials/credentialRequestRoutes.ts":
    "transient one-use credential consent; never writes a credential or answer to the journal",
  "principalRouteContext.ts": "defines the judgement for a bound request",
  "authenticatedProductRoutes.ts": "dispatches only; each route it hands to resolves its own",
  "automation/automationRoutes.ts": "hands the principal to the command service, which resolves it",
  "canvas/artifactLibraryService.ts": "reads the artifact library projection; changes nothing",
  "designSystemRoutes.ts": "reads and saves a file in the person's folder; journals nothing",
  "diskCleanupRoutes.ts": "reads disk usage and removes caches on disk; journals nothing",
  "externalContentRoutes.ts": "builds the device actor from the principal where it clears a mark",
  "folderBrowseRoutes.ts":
    "lists folders and issues a one-use binding receipt; journals nothing, and the Project command that spends the receipt names the device",
  "followUps/threadNextMessagesRoutes.ts":
    "reads existing next-message predictions without spending them or writing to the journal",
  "githubRoutes.ts":
    "reads GitHub authentication, profiles, and catalogue or runs local gh auth commands; journals nothing",
  "gitlabRoutes.ts":
    "reads GitLab sign-in states, or clears their in-memory caches and reads them again; journals nothing",
  "repositoryBootstrapRoutes.ts":
    "inspects local repos, clones onto this host and issues a one-use binding receipt, and lands explicitly chosen ignored files; journals nothing, and the Project command that spends the receipt names the device",
  "harness/nativeHarnessEgressRoutes.ts": "hands the device to the rules store, which journals it",
  "hub/hubUsageRoutes.ts":
    "reads connected hub spokes' provider usage limits; changes and journals nothing",
  "hub/threadVisitorLinkRoutes.ts":
    "names the device as the acting principal it hands the visitor service, which records each link shared or stopped",
  "image/imageRoutes.ts": "a paired device can only read its thread's image results",
  "integrationRoutes.ts": "checks local tool integrations on this host; journals nothing",
  "localServerRoutes.ts": "reads server health and starts or stops local servers; journals nothing",
  "localUsageHistoryRoutes.ts": "reads provider history; changes nothing",
  "localWindowReadRoute.ts": "a parameterless read; changes nothing",
  "machineChangeRoutes.ts":
    "streams metadata-only change frames to the person's devices; changes and journals nothing",
  "pendingRequestService.ts":
    "pendingRequestRoutes passes the authenticated actor for each deferral and decision resolution",
  "previewRoutes.ts": "reads and edits workspace files through PreviewService; journals nothing",
  "replica/syncedArtifactRoutes.ts":
    "reads synced artifact status and runs local pull/retry; journals nothing for the caller",
  "serverProjects/remoteSetupCheckRoutes.ts":
    "read-only SSH setup probe; changes and journals nothing",
  "serverProjects/serverResourceRoutes.ts": "reads a server's load; changes nothing",
  "speech/speechRoutes.ts":
    "transcribes a clip or reads a reply aloud; keeps neither and journals nothing",
  "workFileListingRoutes.ts": "lists a folder's entries; changes nothing",
  "providers/providerUsageLimitsRoutes.ts":
    "reads the limits and asks the providers again; journals nothing",
  "terminalSessionRoutes.ts": "lists and reads history; changes nothing",
  "scriptedWorkflows/scriptedWorkflowRoutes.ts":
    "hands the principal to the workflow service, which resolves it",
  "scriptedWorkflows/scriptedWorkflowService.ts":
    "turns a device into the workflow principal it hands the run driver, whose principalActor journals the device as itself",
  "video/videoRoutes.ts": "authenticates and scopes each request; journals nothing",
  "remote/remoteHttpAuthentication.ts":
    "answers a device's read of its own standing; that route journals nothing",
  "terminalSessions/terminalSessionAuthority.ts": "an authority predicate; changes nothing",
  "threadDocumentDeliveryAuthority.ts": "an authority predicate; changes nothing",
  "threadMentionRoutes.ts":
    "agent and tracker lookups journal nothing and only local windows can issue commands",
  "wiring/context.ts": "checks whether the device may open a thread; the check journals nothing",
  "wiring/harness.ts":
    "checks thread access after nativeHarnessSessionRoutes resolves the actor for the device's changes",
  "wiring/providers.ts":
    "reads diagnostics and proposal lists without journaling, and passes extensionRoutes's resolved actor to connectorOfferProposals.decide",
};

/**
 * A device's actor written out by hand, with what it gives as the actor id
 * and as the device id.
 */
const HAND_BUILT_DEVICE_ACTOR =
  /kind:\s*"remote-device",\s*actorId:\s*([^\n]+?),\s*deviceId:\s*([^\n]+?),?\s*\}/g;

/** The value inside the decoders and `String` a module wraps an id in. */
function unwrapped(expression: string): string {
  let value = expression.trim();
  for (;;) {
    const inner = /^(?:String|decode\w+)\((.*)\)$/s.exec(value)?.[1];
    if (inner === undefined) return value;
    value = inner.trim();
  }
}

function sourceModules(directory: string): ReadonlyArray<string> {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sourceModules(path);
    return entry.name.endsWith(".ts") && !/\.(test|smoke|benchmark)\.ts$/.test(entry.name)
      ? [path]
      : [];
  });
}

describe("the actor a request's change is journaled with", () => {
  it("names a paired device by its id and every other request as the local person", () => {
    const deviceId = "71000000-0000-4000-8000-0000000000de";
    expect(eventActorForPrincipal({ kind: "remote-device", deviceId })).toEqual({
      kind: "remote-device",
      actorId: deviceId,
      deviceId,
    });
    expect(eventActorForPrincipal({ kind: "local-window" }).kind).toBe("local-user");
    expect(eventActorForPrincipal(undefined).kind).toBe("local-user");
  });

  it("is resolved by every module that judges a paired device as the person, or the module says where it is", () => {
    const judging = sourceModules(SOURCE_ROOT)
      .filter((path) => JUDGES_A_DEVICE_AS_THE_PERSON.test(readFileSync(path, "utf8")))
      .map((path) => ({
        module: relative(SOURCE_ROOT, path).replaceAll("\\", "/"),
        resolvesActor: readFileSync(path, "utf8").includes("eventActorForPrincipal"),
      }));
    const accounted = new Set(Object.keys(NAMES_THE_ACTOR_ELSEWHERE));

    // A route that lets a paired device act as the person and forgets who
    // acted journals the local person for the device's change.
    expect(
      judging
        .filter((entry) => !entry.resolvesActor && !accounted.has(entry.module))
        .map((entry) => entry.module),
    ).toEqual([]);
    // An entry that no longer applies is removed, so the lists stay true.
    const stillJudging = new Map(judging.map((entry) => [entry.module, entry.resolvesActor]));
    expect([...accounted].filter((module) => stillJudging.get(module) !== false)).toEqual([]);
  });

  it("names a device by its own id wherever a module writes a device's actor out by hand", () => {
    // One device must read as one actor across every record. A restricted
    // device's egress answers were once journaled under the local person's
    // actor id while the same device's other records used its own.
    const mismatched = sourceModules(SOURCE_ROOT).flatMap((path) =>
      [...readFileSync(path, "utf8").matchAll(HAND_BUILT_DEVICE_ACTOR)]
        .filter((match) => {
          const actorId = unwrapped(match[1] ?? "");
          const deviceId = unwrapped(match[2] ?? "");
          // Copying an actor a caller already resolved keeps its scheme.
          const copied =
            actorId.endsWith(".actorId") &&
            deviceId === `${actorId.slice(0, -".actorId".length)}.deviceId`;
          return actorId !== deviceId && !copied;
        })
        .map(() => relative(SOURCE_ROOT, path).replaceAll("\\", "/")),
    );
    expect(mismatched).toEqual([]);
  });
});
