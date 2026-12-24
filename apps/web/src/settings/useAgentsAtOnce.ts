import {
  AgentRunSettingsClientFailure,
  type AgentRunSettingsClient,
} from "@octant/client-runtime/agent-run-settings-client";
import { DEFAULT_HOST_RESOURCE_POLICY, type AgentRunPolicySettings } from "@octant/contracts";
import { useCallback, useEffect, useRef, useState } from "react";

export const DEFAULT_AGENTS_AT_ONCE = DEFAULT_HOST_RESOURCE_POLICY.maxAgents;

export type AgentsAtOnce =
  /** This window has no way to read it. */
  | { readonly kind: "absent" }
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly retry: () => void }
  | {
      readonly kind: "ready";
      readonly value: number;
      readonly set: (value: number) => void;
      readonly problem: string | undefined;
    };

/**
 * How many agents this computer runs at once. The number is one field of the
 * computer's resource policy, saved whole against the version last read, so
 * every other field goes back as it was. Steps made while a save is under way
 * wait for it and only the last one is sent.
 */
export function useAgentsAtOnce(client: AgentRunSettingsClient | undefined): AgentsAtOnce {
  const [stored, setStored] = useState<AgentRunPolicySettings>();
  const [failed, setFailed] = useState(false);
  const [wanted, setWanted] = useState<number>();
  const [problem, setProblem] = useState<string>();
  const held = useRef<AgentRunPolicySettings>(undefined);
  const next = useRef<number>(undefined);
  const sending = useRef(false);

  const load = useCallback(async () => {
    if (client === undefined) return;
    try {
      const current = await client.current();
      held.current = current;
      setStored(current);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [client]);

  useEffect(() => {
    held.current = undefined;
    setStored(undefined);
    setFailed(false);
    void load();
  }, [load]);

  const send = async () => {
    if (client === undefined || sending.current) return;
    sending.current = true;
    try {
      while (next.current !== undefined && held.current !== undefined) {
        const maxAgents = next.current;
        const settings = held.current;
        const policy = settings.resourcePolicy ?? DEFAULT_HOST_RESOURCE_POLICY;
        if (policy.maxAgents === maxAgents) break;
        const saved = await client.update({
          creationPosture: settings.creationPosture === "automatic" ? "automatic" : "off",
          resourcePolicy: { ...policy, maxAgents },
          expectedVersion: settings.version,
        });
        held.current = saved;
        setStored(saved);
      }
    } catch (failure) {
      if (failure instanceof AgentRunSettingsClientFailure && failure.code === "conflict") {
        await load();
        setProblem("This limit was changed elsewhere. It shows the number saved now.");
      } else {
        setProblem("The limit could not be saved. It still has the number shown.");
      }
    } finally {
      next.current = undefined;
      setWanted(undefined);
      sending.current = false;
    }
  };

  if (client === undefined) return { kind: "absent" };
  if (stored === undefined) {
    return failed ? { kind: "failed", retry: () => void load() } : { kind: "loading" };
  }
  return {
    kind: "ready",
    problem,
    set: (value) => {
      next.current = value;
      setWanted(value);
      setProblem(undefined);
      void send();
    },
    value: wanted ?? (stored.resourcePolicy ?? DEFAULT_HOST_RESOURCE_POLICY).maxAgents,
  };
}
