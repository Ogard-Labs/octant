import type { ScriptedWorkflowCommandResult } from "@octant/contracts/scripted-workflows";

/** The executable text is taken from the enabled revision. The script supplies only values. */
export interface ScriptedWorkflowCommandInput {
  readonly runId: string;
  readonly projectId: string;
  readonly threadId?: string;
  readonly level: "auto" | "full-access";
  readonly operationId: string;
  readonly command: string;
  readonly folder: string;
  readonly environment: Readonly<Record<string, string>>;
  readonly timeoutMs: number;
  readonly outsideContent: boolean;
}

export type ScriptedWorkflowCommandPreparation =
  | {
      readonly status: "ready";
      readonly cwd: string;
      readonly policyDigest: string;
      readonly destinations: ReadonlyArray<string>;
    }
  | { readonly status: "refused"; readonly message: string };

export type { ScriptedWorkflowCommandResult };

export type ScriptedWorkflowCommandEnd =
  | {
      readonly status: "ended";
      readonly result: ScriptedWorkflowCommandResult;
      readonly outsideContent: boolean;
    }
  | { readonly status: "unsent" | "uncertain"; readonly message: string };

export interface ScriptedWorkflowCommandPort {
  readonly prepare: (
    input: ScriptedWorkflowCommandInput,
  ) => Promise<ScriptedWorkflowCommandPreparation>;
  readonly execute: (
    input: ScriptedWorkflowCommandInput,
    prepared: Extract<ScriptedWorkflowCommandPreparation, { readonly status: "ready" }>,
    lifecycle: {
      readonly signal: AbortSignal;
      /** Synchronous final live admission at the send boundary, after checking the prepared folder and policy. */
      readonly beforeSpawn: () => boolean;
      readonly onStarted: () => void;
    },
  ) => Promise<ScriptedWorkflowCommandEnd>;
}
