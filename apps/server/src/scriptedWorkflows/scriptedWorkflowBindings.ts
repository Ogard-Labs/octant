import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import {
  decodeAutomationDefinitionDraft,
  decodeAggregateVersion,
  decodeAutomationId,
  decodeAutomationTrigger,
  decodeAutomationFinishWaitId,
  decodeAutomationFinishWaitSpec,
  type AutomationCommand,
  type AutomationDefinitionDraft,
  type AutomationTrigger,
  type AutomationWorkflowDefinition,
  type ClientPrincipal,
} from "@octant/contracts";
import { randomUUID } from "node:crypto";
import type {
  ScriptedWorkflowTriggerChoices,
  ScriptedWorkflowTriggerControl,
  ScriptedWorkflowTriggerPlan,
} from "@octant/contracts/scripted-workflow-triggers";
import { resolveAutomationLocalMinute } from "@octant/domain";
import { canonicalizeScriptedWorkflowJson } from "@octant/domain/scripted-workflow-policy";
import type { AutomationCommandService } from "../automation/automationCommandService";
import type { AutomationEventStore } from "../automation/automationEventStore";
import type { AutomationProjection } from "../automation/automationProjection";
import { deterministicUuid } from "../deterministicUuid";
import type {
  ScriptedWorkflowDefinitionState,
  ScriptedWorkflowProjection,
} from "./scriptedWorkflowProjection";

export interface ScriptedWorkflowBindingsOptions {
  readonly workflows: ScriptedWorkflowProjection;
  readonly historyAvailable?: () => boolean;
  readonly routines: AutomationProjection;
  readonly store: Pick<AutomationEventStore, "appendDefinitionLifecycleChanged">;
  readonly prepareRearm: (input: {
    readonly command: Extract<AutomationCommand, { readonly kind: "rearm-file-automation" }>;
    readonly current: () => boolean;
    readonly signal: AbortSignal;
  }) => Promise<NonNullable<Parameters<AutomationCommandService["executeWorkflowBinding"]>[2]>>;
  readonly execute: AutomationCommandService["executeWorkflowBinding"];
  readonly prepareFile: (
    command: WorkflowEdit,
    current: () => boolean,
    signal: AbortSignal,
  ) => Promise<Parameters<AutomationCommandService["executeWorkflowBinding"]>[2]>;
  readonly prepareEvent: (
    command: WorkflowEdit,
    current: () => boolean,
    signal: AbortSignal,
  ) => Promise<Parameters<AutomationCommandService["executeWorkflowBinding"]>[3]>;
  readonly prepareFinish: (
    trigger: FinishTrigger,
    principal: ClientPrincipal,
    current: () => boolean,
  ) => Promise<
    | {
        readonly trigger: AutomationTrigger;
        readonly remote?: Parameters<AutomationCommandService["executeWorkflowBinding"]>[4];
      }
    | undefined
  >;
  readonly projectBinding: (projectId: string) => Promise<
    | (Pick<AutomationDefinitionDraft, "hostId" | "projectId" | "projectVersion" | "binding"> & {
        readonly mode: FolderBoundRoute;
      })
    | undefined
  >;
  readonly now: () => AutomationWorkflowDefinition["updatedAt"];
  readonly wake: () => void;
}

type TriggerChoice = ScriptedWorkflowTriggerChoices[number];
type FinishTrigger = Extract<TriggerChoice["trigger"], { readonly kind: "thread-finished" }>;
type WorkflowEdit = Extract<
  AutomationCommand,
  { readonly kind: "create-automation" | "update-automation" }
>;
const HELD_FILE_PREVIEW_LIMIT = 32;

function sourceKey(choice: TriggerChoice, timeZone: string): string {
  const trigger = choice.trigger;
  const identity =
    trigger.kind === "weekly-local"
      ? { ...trigger, weekdays: [...trigger.weekdays].sort(), timeZone }
      : trigger.kind === "once"
        ? { ...trigger, timeZone }
        : trigger.kind === "file-arrival"
          ? {
              ...trigger,
              includeExtensions: [...trigger.includeExtensions].sort(),
              excludeDirectories: [...trigger.excludeDirectories].sort(),
            }
          : trigger.kind === "integration-event"
            ? {
                kind: trigger.kind,
                integrationId: trigger.integrationId,
                sourceId: trigger.sourceId,
                filters: trigger.filters,
                pollMinutes: trigger.pollMinutes,
                automaticStartLimit: trigger.automaticStartLimit,
                pendingLimit: trigger.pendingLimit,
              }
            : trigger;
  const canonical = canonicalizeScriptedWorkflowJson(identity);
  if (canonical.status !== "canonical") throw new Error("A trigger source must be JSON.");
  return canonical.text;
}

export function workflowBindingId(definitionId: string, choice: TriggerChoice, timeZone: string) {
  return decodeAutomationId(
    deterministicUuid(`workflow-trigger:${definitionId}:${sourceKey(choice, timeZone)}`),
  );
}

function confirmedTrigger(
  choice: TriggerChoice,
  plan: ScriptedWorkflowTriggerPlan,
): AutomationTrigger | undefined {
  const trigger = choice.trigger;
  switch (trigger.kind) {
    case "once":
      return decodeAutomationTrigger({
        kind: "once",
        scheduledAt: resolveAutomationLocalMinute(trigger.at, plan.timeZone),
      });
    case "interval":
      return decodeAutomationTrigger({
        kind: "interval",
        intervalMinutes: trigger.minutes,
        anchorAt: new Date(Date.parse(plan.anchorAt) + trigger.minutes * 60_000).toISOString(),
      });
    case "weekly-local":
      return decodeAutomationTrigger({ ...trigger, timeZone: plan.timeZone });
    case "thread-finished":
      return undefined;
    default:
      return trigger;
  }
}

/** Desired bindings live with the reviewed revision. Routine source ids follow equivalent sources. */
export class ScriptedWorkflowBindings {
  readonly #ports: ScriptedWorkflowBindingsOptions;

  constructor(ports: ScriptedWorkflowBindingsOptions) {
    this.#ports = ports;
  }

  #owned(definitionId: string): ReadonlyArray<AutomationWorkflowDefinition> {
    return this.#ports.routines
      .listDefinitions()
      .filter(
        (routine): routine is AutomationWorkflowDefinition =>
          routine.targetPolicy === "workflow-run" &&
          String(routine.workflow.definitionId) === definitionId,
      );
  }

  #wanted(definition: ScriptedWorkflowDefinitionState) {
    const plan = definition.triggerPlan;
    return !definition.active || plan === undefined
      ? []
      : plan.items.map((choice) => ({
          id: workflowBindingId(definition.definitionId, choice, plan.timeZone),
          choice,
        }));
  }

  view(definition: ScriptedWorkflowDefinitionState) {
    const plan = definition.triggerPlan;
    const wanted = this.#wanted(definition);
    const owned = this.#owned(definition.definitionId);
    const routines = owned.filter(
      (routine) =>
        routine.lifecycle !== "archived" &&
        routine.workflow.generation === plan?.generation &&
        wanted.some(({ id }) => id === routine.id),
    );
    return {
      generation: plan?.generation ?? 0,
      ...(plan === undefined ? {} : { timeZone: plan.timeZone, anchorAt: plan.anchorAt }),
      items: plan?.items ?? [],
      incomplete:
        wanted.some(({ id }) => !routines.some((routine) => routine.id === id)) ||
        owned.some(
          (routine) =>
            routine.lifecycle !== "archived" && !wanted.some(({ id }) => routine.id === id),
        ),
      bindings: routines.map((routine) => {
        const summary = this.#ports.routines.workflowBindingSummary(routine.id);
        return {
          id: routine.id,
          version: routine.version,
          trigger: routine.trigger,
          lifecycle: routine.lifecycle,
          ...(summary?.fileSource === undefined
            ? {}
            : {
                ...(summary.fileSource.heldFiles.length > HELD_FILE_PREVIEW_LIMIT
                  ? {
                      omittedHeldFiles:
                        summary.fileSource.heldFiles.length - HELD_FILE_PREVIEW_LIMIT,
                    }
                  : {}),
                fileSource: {
                  ...summary.fileSource,
                  heldFiles: summary.fileSource.heldFiles.slice(0, HELD_FILE_PREVIEW_LIMIT),
                },
              }),
          ...(summary?.eventSource === undefined
            ? {}
            : {
                eventSource: {
                  sourceIdentity: summary.eventSource.sourceIdentity,
                  observationRevision: summary.eventSource.observationRevision,
                  pendingCount: summary.eventSource.pending.length,
                  phase: summary.eventSource.phase,
                  ...(summary.eventSource.reason === undefined
                    ? {}
                    : { reason: summary.eventSource.reason }),
                },
              }),
          finishWait: summary?.finishWait,
        };
      }),
    };
  }

  async control(
    definition: ScriptedWorkflowDefinitionState,
    principal: ClientPrincipal,
    control: ScriptedWorkflowTriggerControl,
    admitted: () => boolean,
  ) {
    const enabled = definition.enabled;
    const current = () =>
      admitted() && this.#ports.workflows.definition(definition.definitionId) === definition;
    const previous = this.#ports.routines.getDefinition(control.automationId);
    const wanted = this.#wanted(definition).find(({ id }) => id === control.automationId);
    const refused = (reason: string, message?: string) => ({
      status: "refused" as const,
      reason,
      ...(message === undefined ? {} : { message }),
    });
    if (!current()) return refused("unauthorized");
    if (this.#ports.historyAvailable?.() === false)
      return refused("blocked", "Routine history could not be loaded.");
    if (
      enabled === undefined ||
      previous?.targetPolicy !== "workflow-run" ||
      previous.workflow.generation !== definition.triggerPlan?.generation ||
      wanted === undefined ||
      String(previous.projectId) !== String(enabled.projectId) ||
      String(previous.workflow.definitionId) !== definition.definitionId
    )
      return refused("not-found");
    if (control.expectedVersion !== previous.version) return refused("stale-version");
    const scope = { definitionId: definition.definitionId, projectId: String(enabled.projectId) };
    const author = { principal, origin: { kind: "interactive" as const } };
    try {
      if (control.kind === "repair-trigger-source") {
        const file = this.#ports.routines.getFileSource(previous.id);
        const event = this.#ports.routines.getEventSource(previous.id);
        const observed =
          previous.trigger.kind === "file-arrival" &&
          (file?.reason === "source-changed" || file?.reason === "authority-changed")
            ? file
            : previous.trigger.kind === "integration-event" &&
                (event?.phase === "held" || event?.phase === "needs-rearm")
              ? event
              : undefined;
        if (observed === undefined || previous.lifecycle === "archived") return refused("invalid");
        if (
          observed.sourceIdentity !== control.sourceIdentity ||
          observed.observationRevision !== control.observationRevision
        )
          return refused("stale-version");
        const unchanged = () =>
          current() &&
          this.#ports.routines.getDefinition(previous.id)?.version === control.expectedVersion;
        const project = await this.#ports.projectBinding(String(enabled.projectId));
        if (!project || !unchanged()) return refused("blocked");
        const update = {
          ...author,
          kind: "update-automation" as const,
          automationId: previous.id,
          expectedVersion: previous.version,
          definition: decodeAutomationDefinitionDraft({
            ...project,
            displayName: previous.displayName,
            trigger: previous.trigger,
            missedRunPolicy: previous.missedRunPolicy,
            targetPolicy: "workflow-run",
            workflow: previous.workflow,
          }),
        };
        const signal = new AbortController().signal;
        let result: ReturnType<AutomationCommandService["executeWorkflowBinding"]>;
        if (previous.trigger.kind === "file-arrival") {
          const prepared = await this.#ports.prepareFile(update, unchanged, signal);
          if (prepared?.kind !== "definition" || !unchanged())
            return refused("blocked", "The folder could not be verified.");
          result = this.#ports.execute(update, scope, prepared);
        } else {
          const rearm = { ...update, rearmEvents: true as const };
          const prepared = await this.#ports.prepareEvent(rearm, unchanged, signal);
          if (prepared?.checkpoint === undefined || !unchanged())
            return refused("blocked", "The event source could not be verified or is still active.");
          result = this.#ports.execute(
            { ...rearm, definition: prepared.definition },
            scope,
            undefined,
            prepared,
          );
        }
        if (result.kind === "automation-command-failed")
          return refused(result.reason, result.message);
      } else if (control.kind === "arm-finish-wait") {
        if (wanted.choice.trigger.kind !== "thread-finished") return refused("invalid");
        const prepared = await this.#ports.prepareFinish(wanted.choice.trigger, principal, current);
        if (prepared?.trigger.kind !== "thread-finished" || !current()) return refused("blocked");
        const { kind: _kind, ...fields } = prepared.trigger;
        const wait = decodeAutomationFinishWaitSpec({
          ...fields,
          waitId: decodeAutomationFinishWaitId(randomUUID()),
        });
        const result = this.#ports.execute(
          { ...control, ...author, wait },
          scope,
          undefined,
          undefined,
          prepared.remote,
        );
        if (result.kind === "automation-command-failed")
          return refused(result.reason, result.message);
      } else {
        const command = { ...control, ...author };
        const file =
          command.kind === "rearm-file-automation"
            ? await this.#ports.prepareRearm({
                command,
                current,
                signal: new AbortController().signal,
              })
            : undefined;
        if (!current()) return refused("unauthorized");
        const result = this.#ports.execute(command, scope, file);
        if (result.kind === "automation-command-failed")
          return refused(result.reason, result.message);
        if (result.kind === "automation-run-active-conflict") return refused("active-occurrence");
      }
    } catch {
      return refused("blocked", "The trigger changed or its source could not be verified.");
    }
    this.#ports.wake();
    return { status: "changed" as const, triggers: this.view(definition) };
  }

  cleanup(): void {
    if (this.#ports.historyAvailable?.() === false) return;
    for (const definition of this.#ports.workflows.definitions()) this.#archiveRemoved(definition);
  }

  #archiveRemoved(definition: ScriptedWorkflowDefinitionState): void {
    const wanted = this.#wanted(definition);
    for (const routine of this.#owned(definition.definitionId)) {
      if (routine.lifecycle === "archived" || wanted.some(({ id }) => id === routine.id)) continue;
      const {
        nextDueResolution: _resolution,
        blockedReason: _reason,
        blockedRunId: _run,
        ...base
      } = routine;
      this.#ports.store.appendDefinitionLifecycleChanged({
        automation: {
          ...base,
          lifecycle: "archived",
          nextDueAt: null,
          updatedAt: this.#ports.now(),
          version: decodeAggregateVersion(routine.version + 1),
        },
        previousLifecycle: routine.lifecycle,
        expectedVersion: routine.version,
      });
    }
  }

  async repair(
    definition: ScriptedWorkflowDefinitionState,
    principal: ClientPrincipal,
    admitted: () => boolean,
  ) {
    const plan = definition.triggerPlan;
    const enabled = definition.enabled;
    if (
      plan === undefined ||
      enabled === undefined ||
      !definition.active ||
      this.#ports.historyAvailable?.() === false
    )
      return this.view(definition);
    const current = () =>
      admitted() && this.#ports.workflows.definition(definition.definitionId) === definition;
    if (!current()) return this.view(definition);
    this.#archiveRemoved(definition);
    for (const { id, choice } of this.#wanted(definition)) {
      if (!current()) break;
      const project = await this.#ports.projectBinding(String(enabled.projectId));
      if (project === undefined || !current()) break;
      const previous = this.#ports.routines.getDefinition(id);
      if (previous?.workflow?.generation === plan.generation && previous.lifecycle !== "archived")
        continue;
      try {
        const finish =
          choice.trigger.kind === "thread-finished" && previous === undefined
            ? await this.#ports.prepareFinish(choice.trigger, principal, current)
            : undefined;
        const trigger = previous?.trigger ?? finish?.trigger ?? confirmedTrigger(choice, plan);
        if (trigger === undefined || !current()) continue;
        const draft = decodeAutomationDefinitionDraft({
          ...project,
          displayName: enabled.name,
          trigger,
          missedRunPolicy:
            choice.missedRunPolicy ?? (trigger.kind === "thread-finished" ? "run-once" : "skip"),
          targetPolicy: "workflow-run",
          workflow: {
            definitionId: enabled.definitionId,
            revisionId: enabled.revisionId,
            name: enabled.name,
            generation: plan.generation,
            ...(choice.input === undefined ? {} : { input: choice.input }),
          },
        });
        const scope = {
          definitionId: definition.definitionId,
          projectId: String(enabled.projectId),
        };
        const command = {
          automationId: id,
          expectedVersion: previous?.version ?? decodeAggregateVersion(0),
          definition: draft,
          principal,
          origin: { kind: "interactive" as const },
        };
        if (previous !== undefined) {
          this.#ports.execute({ ...command, kind: "update-automation" }, scope);
          continue;
        }
        const create = { ...command, kind: "create-automation" as const };
        const signal = new AbortController().signal;
        const file =
          trigger.kind === "file-arrival"
            ? await this.#ports.prepareFile(create, current, signal)
            : undefined;
        const event =
          trigger.kind === "integration-event"
            ? await this.#ports.prepareEvent(create, current, signal)
            : undefined;
        if (!current() || this.#ports.routines.getDefinition(id) !== undefined) continue;
        this.#ports.execute(
          event === undefined ? create : { ...create, definition: event.definition },
          scope,
          file,
          event,
          finish?.remote,
        );
      } catch {
        // Each successful binding can fire. The unbound choice stays visible
        // after a transient source failure or an interrupted Repair.
      }
    }
    this.#ports.wake();
    return this.view(this.#ports.workflows.definition(definition.definitionId) ?? definition);
  }
}
