import { readFileSync } from "node:fs";
import type { HubDirectPushEnvironment } from "@octant/contracts";
import {
  googleCredentialFromServiceAccount,
  isAppleSigningKey,
  type AppleCredential,
  type GoogleCredential,
} from "@octant/push-sender";
import { port, Refused, secret, value, type Environment } from "../config.ts";

/** What phone notifications run with: the app's own push keys, and nothing of Connect's. */
export interface NotificationsConfig {
  readonly host: string;
  readonly port: number;
  readonly dataDir: string;
  /** Whether `X-Forwarded-For` names the client; only behind the deployment's own proxy. */
  readonly trustProxy: boolean;
  readonly apple: AppleCredential | undefined;
  /** App Store and TestFlight builds use production; a build run from Xcode uses development. */
  readonly environment: HubDirectPushEnvironment;
  readonly google: GoogleCredential | undefined;
}

export type NotificationsConfigResult =
  | { readonly status: "ok"; readonly config: NotificationsConfig }
  | { readonly status: "refused"; readonly reason: string };

const APPLE_ID = /^[A-Z0-9]{10}$/;
const APP_ID = /^[A-Za-z0-9][A-Za-z0-9.-]{0,127}$/;

function apple(
  env: Environment,
  readFile: (path: string) => string,
): AppleCredential | undefined {
  const privateKey = secret(env, "OCTANT_CONNECT_APPLE_PUSH_KEY", readFile);
  const keyId = value(env, "OCTANT_CONNECT_APPLE_KEY_ID");
  const teamId = value(env, "OCTANT_CONNECT_APPLE_TEAM_ID");
  const bundleId = value(env, "OCTANT_CONNECT_APPLE_APP_ID");
  if (privateKey === undefined) return undefined;
  if (keyId === undefined || teamId === undefined || bundleId === undefined) {
    throw new Refused(
      "OCTANT_CONNECT_APPLE_KEY_ID, OCTANT_CONNECT_APPLE_TEAM_ID and OCTANT_CONNECT_APPLE_APP_ID are needed with an Apple push key.",
    );
  }
  if (!APPLE_ID.test(keyId) || !APPLE_ID.test(teamId)) {
    throw new Refused("An Apple key ID and team ID are ten capital letters and digits.");
  }
  if (!APP_ID.test(bundleId)) {
    throw new Refused("OCTANT_CONNECT_APPLE_APP_ID is not an app's bundle ID.");
  }
  if (!isAppleSigningKey(privateKey)) {
    throw new Refused("The Apple push key is not a .p8 key from an Apple developer account.");
  }
  return { keyId, teamId, bundleId, privateKey: `${privateKey}\n` };
}

function environment(env: Environment): HubDirectPushEnvironment {
  const stated = value(env, "OCTANT_CONNECT_APPLE_ENVIRONMENT") ?? "production";
  if (stated !== "production" && stated !== "development") {
    throw new Refused("OCTANT_CONNECT_APPLE_ENVIRONMENT is production or development.");
  }
  return stated;
}

function google(
  env: Environment,
  readFile: (path: string) => string,
): GoogleCredential | undefined {
  const account = secret(env, "OCTANT_CONNECT_GOOGLE_PUSH_ACCOUNT", readFile);
  if (account === undefined) return undefined;
  const credential = googleCredentialFromServiceAccount(account);
  if (credential === undefined) {
    throw new Refused("The Google push account is not a service account's JSON key.");
  }
  return credential;
}

/** Reads the settings of phone notifications. Like Connect's own, anything unusable is refused. */
export function readNotificationsConfig(
  env: Environment,
  readFile: (path: string) => string = (path) => readFileSync(path, "utf8"),
): NotificationsConfigResult {
  try {
    const dataDir = value(env, "OCTANT_CONNECT_NOTIFICATIONS_DATA_DIR");
    if (dataDir === undefined) {
      throw new Refused("OCTANT_CONNECT_NOTIFICATIONS_DATA_DIR is required.");
    }
    const config: NotificationsConfig = {
      host: value(env, "OCTANT_CONNECT_HOST") ?? "127.0.0.1",
      port: port(env, "OCTANT_CONNECT_NOTIFICATIONS_PORT", 4130, 0),
      dataDir,
      trustProxy: env["OCTANT_CONNECT_TRUST_PROXY"] === "1",
      apple: apple(env, readFile),
      environment: environment(env),
      google: google(env, readFile),
    };
    if (config.apple === undefined && config.google === undefined) {
      throw new Refused(
        "Set an Apple push key (OCTANT_CONNECT_APPLE_PUSH_KEY_FILE) or a Google push account (OCTANT_CONNECT_GOOGLE_PUSH_ACCOUNT_FILE).",
      );
    }
    return { status: "ok", config };
  } catch (error) {
    if (error instanceof Refused) return { status: "refused", reason: error.message };
    throw error;
  }
}
