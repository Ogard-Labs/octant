import { useCallback, useEffect, useMemo, useState } from "react";
import type {
  HelpersOfStartedThreads,
  NativeHarnessRoutingConfiguration,
  NativeHarnessRoutingSettings,
} from "@octant/contracts";
import {
  NativeHarnessClientFailure,
  type NativeHarnessClient,
} from "@octant/client-runtime/native-harness-client";
import { notifyAgentsModelSettingsChanged } from "../providers/agentsModelSettings";

/**
 * One change as it is sent. The choice for helpers of started threads is
 * named only by a change to it, so a change to a role never carries it.
 */
export interface ModelRoleRoutingChange {
  readonly configuration: NativeHarnessRoutingConfiguration;
  readonly helpersOfStartedThreads?: HelpersOfStartedThreads;
  /** Choose agent models per thread, named only by a change to it. */
  readonly helperModelsPerThread?: boolean;
}

/** How a change ended. A stale one has already been read again. */
export type ModelRoleRoutingOutcome =
  | { readonly kind: "saved" }
  /** Nothing was sent: the record is not read yet, or another change is on its way. */
  | { readonly kind: "busy" }
  | { readonly kind: "stale" }
  | { readonly kind: "refused"; readonly message: string }
  | { readonly kind: "failed"; readonly message: string };

/**
 * The model roles' record as one place reads it and every place changes it.
 * Model roles and a review flow's stage both edit the roles, so they share one
 * of these: a change made in either shows in the other at once, and both send
 * the version the record was last read at.
 */
export interface ModelRoleRouting {
  readonly status: "loading" | "ready" | "error";
  /** Why the record could not be read, where the computer said so. */
  readonly error: string | undefined;
  /** Reads the record again after it could not be read. */
  retry(): void;
  readonly settings: NativeHarnessRoutingSettings | undefined;
  /** The change being sent, shown at once so a choice never snaps back while it saves. */
  readonly pending: ModelRoleRoutingChange | undefined;
  commit(change: ModelRoleRoutingChange): Promise<ModelRoleRoutingOutcome>;
}

export type ModelRoleRoutingClient = Pick<NativeHarnessClient, "routing" | "updateRouting">;

export const MODEL_ROLES_STALE_MESSAGE = "Changed elsewhere. Reloaded; make your change again.";

/** What a change's outcome says to the person, or nothing when it was saved. */
export function modelRoleRoutingOutcomeMessage(
  outcome: ModelRoleRoutingOutcome,
): string | undefined {
  if (outcome.kind === "stale") return MODEL_ROLES_STALE_MESSAGE;
  if (outcome.kind === "refused" || outcome.kind === "failed") return outcome.message;
  return undefined;
}

export function useModelRoleRouting(client: ModelRoleRoutingClient): ModelRoleRouting {
  const [settings, setSettings] = useState<NativeHarnessRoutingSettings>();
  const [pending, setPending] = useState<ModelRoleRoutingChange>();
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState<string>();

  const load = useCallback(async () => {
    try {
      const current = await client.routing();
      setSettings(current);
      setStatus("ready");
    } catch (failure) {
      setError(failure instanceof NativeHarnessClientFailure ? failure.message : undefined);
      setStatus("error");
    }
  }, [client]);

  useEffect(() => {
    void load();
  }, [load]);
  const retry = useCallback(() => {
    setStatus("loading");
    void load();
  }, [load]);

  const commit = useCallback(
    async (change: ModelRoleRoutingChange): Promise<ModelRoleRoutingOutcome> => {
      if (settings === undefined || pending !== undefined) return { kind: "busy" };
      setPending(change);
      try {
        const result = await client.updateRouting({
          ...change,
          expectedVersion: settings.version,
        });
        if (result.kind === "routing-settings") {
          setSettings(result.settings);
          // The window's model pickers read the same record.
          notifyAgentsModelSettingsChanged();
          return { kind: "saved" };
        }
        if (result.kind === "routing-refused" && result.reason === "stale-version") {
          await load();
          return { kind: "stale" };
        }
        if (result.kind === "routing-refused") {
          return { kind: "refused", message: result.message };
        }
        // An answer about a Project's roles is not an answer to this change.
        return { kind: "failed", message: "Couldn't save the change." };
      } catch (failure) {
        return {
          kind: "failed",
          message:
            failure instanceof NativeHarnessClientFailure
              ? failure.message
              : "Couldn't save the change.",
        };
      } finally {
        setPending(undefined);
      }
    },
    [client, settings, pending, load],
  );

  return useMemo(
    () => ({ status, error, settings, pending, commit, retry }),
    [status, error, settings, pending, commit, retry],
  );
}
