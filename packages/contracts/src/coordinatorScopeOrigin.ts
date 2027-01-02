import { Schema } from "effect";
import { GuidString } from "./schemaPrimitives";

/**
 * Where a turn of a coordinator or its worker came from, kept only when that
 * lets it act across the Projects a person joined for the coordinator: a local
 * window, the host's own wake for that work, or the paired device named here,
 * which must still be paired at Full. Absent, the turn does not hold the scope,
 * so a host that runs it again or releases it later gives it nothing more.
 */
export const CoordinatorScopeOrigin = Schema.Struct({ deviceId: Schema.optional(GuidString) });
export type CoordinatorScopeOrigin = typeof CoordinatorScopeOrigin.Type;
