import { sameThreadViews } from "@octant/domain/shell-policy";
import {
  decodeHostAnswer,
  MobileThreadViews,
  SHELL_SETTINGS_PATH,
  ShellCommandResult,
  ShellSettingsReading,
  type ShellSettings,
} from "@octant/contracts";
import { Schema } from "effect";
import { MobileInboxFailure, type MobileRemoteTransport } from "./mobileInboxClient";

function staleViews() {
  return new MobileInboxFailure(
    "stale",
    "Settings changed on this computer. Refresh and try again.",
  );
}

async function settingsAnswer<T>(response: Response, decode: (body: unknown) => T): Promise<T> {
  if (response.status === 409) throw staleViews();
  if (!response.ok) {
    throw new MobileInboxFailure(
      response.status === 401 || response.status === 403 ? "rejected" : "unavailable",
      "This computer could not share thread views with this device.",
    );
  }
  try {
    return decode(await response.json());
  } catch {
    throw new MobileInboxFailure(
      "incompatible",
      "This app could not read the computer's settings.",
    );
  }
}

async function readSettings(transport: MobileRemoteTransport) {
  const response = await transport.authenticatedFetch({ method: "GET", path: SHELL_SETTINGS_PATH });
  return settingsAnswer(response, (body) => {
    const { settings, version } = decodeHostAnswer(ShellSettingsReading)(body);
    return {
      version,
      views: settings.mobileThreadViews ?? { filters: [], hidden: { projects: [], activity: [] } },
      // Send this same computer its original document, including settings a newer host added.
      original: (body as { readonly settings: object }).settings,
    };
  });
}

export async function readMobileThreadViews(
  transport: MobileRemoteTransport,
): Promise<MobileThreadViews> {
  return (await readSettings(transport)).views;
}

/** Changes only what is named, and answers with the settings the computer then holds. */
export async function changeMobileHostSettings(
  transport: MobileRemoteTransport,
  change: Partial<ShellSettings>,
): Promise<ShellSettings> {
  const current = await readSettings(transport);
  const response = await transport.authenticatedFetch({
    method: "POST",
    path: SHELL_SETTINGS_PATH,
    contentType: "application/json",
    body: JSON.stringify({
      expectedVersion: current.version,
      settings: { ...current.original, ...change },
    }),
  });
  const result = await settingsAnswer(response, decodeHostAnswer(ShellCommandResult));
  if (result.kind !== "settings-replaced" || result.version <= current.version) {
    throw new MobileInboxFailure("incompatible", "This computer did not confirm the change.");
  }
  return result.settings;
}

const decodeViews = Schema.decodeUnknownSync(MobileThreadViews, { onExcessProperty: "error" });

export async function saveMobileThreadViews(
  transport: MobileRemoteTransport,
  previous: MobileThreadViews,
  next: MobileThreadViews,
): Promise<MobileThreadViews> {
  const current = await readSettings(transport);
  if (!sameThreadViews(current.views, previous)) throw staleViews();
  let mobileThreadViews: MobileThreadViews;
  try {
    mobileThreadViews = decodeViews(next);
  } catch {
    throw new MobileInboxFailure("rejected", "Check the saved filters and thread details.");
  }
  const response = await transport.authenticatedFetch({
    method: "POST",
    path: SHELL_SETTINGS_PATH,
    contentType: "application/json",
    body: JSON.stringify({
      expectedVersion: current.version,
      settings: { ...current.original, mobileThreadViews },
    }),
  });
  const result = await settingsAnswer(response, decodeHostAnswer(ShellCommandResult));
  if (
    result.kind !== "settings-replaced" ||
    result.version <= current.version ||
    result.settings.mobileThreadViews === undefined ||
    !sameThreadViews(result.settings.mobileThreadViews, mobileThreadViews)
  ) {
    throw new MobileInboxFailure(
      "incompatible",
      "This computer did not confirm the saved thread views.",
    );
  }
  return result.settings.mobileThreadViews;
}
