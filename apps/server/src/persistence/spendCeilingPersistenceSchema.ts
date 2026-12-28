import type { ThreadStream } from "@octant/contracts/thread-route";

export const SPEND_CEILING_PROJECTION_SCHEMA_VERSION = 1;

export interface SpendCeilingProjectionRow {
  readonly scope_kind: "project" | "thread";
  readonly scope_key: string;
  readonly thread_type: ThreadStream | null;
  readonly window_json: string;
  readonly policy_json: string;
  readonly overrun_json: string | null;
  readonly set_at: string;
  readonly set_by_json: string;
  readonly aggregate_version: number;
  readonly last_sequence: number;
}

export function spendCeilingScopeKey(input: {
  readonly kind: "project" | "thread";
  readonly id: string;
}): string {
  return input.id;
}
