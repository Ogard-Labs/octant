import { Schema } from "effect";
import { ConnectAddress } from "./octantConnect";
import { STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { RemotePushPlatform } from "./remotePushNotifications";

// How a host sends to its paired phones: the switch, whether it goes through a
// notification service or directly to Apple (APNs) and Google (FCM) with the
// signing account's credentials, the Apple environment, and credential
// storage. All changes are local-only acts in a window on that host
// (`/api/desktop/push-sender*`).

/**
 * `service` hands each notification to the phone notification service of an
 * Octant Connect, which holds the app's push keys. `own-key` sends straight to
 * Apple and Google with the keys stored on this host.
 */
export const PushSenderRoute = Schema.Literals(["service", "own-key"]);
export type PushSenderRoute = typeof PushSenderRoute.Type;

/** Without an address, `service` is the one this version of Octant comes with. */
export const PushSenderRouteRequest = Schema.Union([
  Schema.Struct({
    route: Schema.Literal("service"),
    address: Schema.optional(ConnectAddress),
  }),
  Schema.Struct({ route: Schema.Literal("own-key") }),
]);
export type PushSenderRouteRequest = typeof PushSenderRouteRequest.Type;
export const decodePushSenderRouteRequest = Schema.decodeUnknownSync(
  PushSenderRouteRequest,
  STRICT_DECODE_OPTIONS,
);

/** Which Apple push service a build talks to: App Store and TestFlight builds use production. */
export const HubDirectPushEnvironment = Schema.Literals(["production", "development"]);
export type HubDirectPushEnvironment = typeof HubDirectPushEnvironment.Type;

/** Whether the hub holds a platform's credential. The credential itself is never returned. */
export const HubDirectPushCredentialState = Schema.Literals(["stored", "not-stored"]);
export type HubDirectPushCredentialState = typeof HubDirectPushCredentialState.Type;

export const HubDirectPushSwitchRequest = Schema.Struct({ enabled: Schema.Boolean });
export type HubDirectPushSwitchRequest = typeof HubDirectPushSwitchRequest.Type;
export const decodeHubDirectPushSwitchRequest = Schema.decodeUnknownSync(
  HubDirectPushSwitchRequest,
  STRICT_DECODE_OPTIONS,
);

export const HubDirectPushEnvironmentRequest = Schema.Struct({
  environment: HubDirectPushEnvironment,
});
export type HubDirectPushEnvironmentRequest = typeof HubDirectPushEnvironmentRequest.Type;
export const decodeHubDirectPushEnvironmentRequest = Schema.decodeUnknownSync(
  HubDirectPushEnvironmentRequest,
  STRICT_DECODE_OPTIONS,
);

/** The most a credential may weigh: a `.p8` key or a service-account file is a few KiB. */
export const HUB_DIRECT_PUSH_CREDENTIAL_MAX_BYTES = 8_192;

const credentialText = Schema.String.check(
  Schema.makeFilter(
    (value) => new TextEncoder().encode(value).byteLength <= HUB_DIRECT_PUSH_CREDENTIAL_MAX_BYTES,
  ),
);

/**
 * Store a platform's credential. Apple: the `.p8` key's text with its key id,
 * team id and the app's bundle id. Google: the service-account JSON file's text.
 * Entering one replaces the stored one.
 */
export const HubDirectPushCredentialRequest = Schema.Union([
  Schema.Struct({
    platform: Schema.Literal("ios"),
    keyId: Schema.String.check(Schema.isPattern(/^[A-Z0-9]{10}$/)),
    teamId: Schema.String.check(Schema.isPattern(/^[A-Z0-9]{10}$/)),
    bundleId: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9.-]{0,127}$/)),
    privateKey: credentialText,
  }),
  Schema.Struct({
    platform: Schema.Literal("android"),
    serviceAccount: credentialText,
  }),
]);
export type HubDirectPushCredentialRequest = typeof HubDirectPushCredentialRequest.Type;
export const decodeHubDirectPushCredentialRequest = Schema.decodeUnknownSync(
  HubDirectPushCredentialRequest,
  STRICT_DECODE_OPTIONS,
);

export const HubDirectPushCredentialRemoveRequest = Schema.Struct({
  platform: RemotePushPlatform,
});
export type HubDirectPushCredentialRemoveRequest = typeof HubDirectPushCredentialRemoveRequest.Type;
export const decodeHubDirectPushCredentialRemoveRequest = Schema.decodeUnknownSync(
  HubDirectPushCredentialRemoveRequest,
  STRICT_DECODE_OPTIONS,
);

/** What Settings shows: the switch, the way out, the environment, and two words. */
export const HubDirectPushStatus = Schema.Struct({
  enabled: Schema.Boolean,
  route: PushSenderRoute,
  /** The service `service` sends through; absent when there is none to use. */
  service: Schema.optional(ConnectAddress),
  /** The service this version of Octant comes with; absent when it has none. */
  builtInService: Schema.optional(ConnectAddress),
  environment: HubDirectPushEnvironment,
  ios: HubDirectPushCredentialState,
  android: HubDirectPushCredentialState,
});
export type HubDirectPushStatus = typeof HubDirectPushStatus.Type;
