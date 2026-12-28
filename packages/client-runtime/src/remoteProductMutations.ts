import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  THREAD_COMMAND_PATH,
  serializeThreadCommand,
  THREAD_ROUTE,
  THREAD_COMMAND,
} from "@octant/contracts/thread-protocol";
import { RemoteConnectionError } from "./remoteConnection";
import type { RemoteSessionBridge } from "./remoteSessionBridge";
import { canExecuteRemoteProductMutation } from "./remoteShellHealth";
import {
  FolderlessThreadBootstrap,
  CheckoutThreadBootstrap,
  FolderThreadBootstrap,
  decodeHostAnswer,
} from "@octant/contracts";

export type RemoteProductSurface = ThreadRoute | "preview" | "provider" | "settings";

export class RemoteProductMutationFailure extends Error {
  readonly surface: RemoteProductSurface;
  readonly category: "offline" | "rejected" | "unavailable";

  constructor(
    surface: RemoteProductSurface,
    category: "offline" | "rejected" | "unavailable",
    message: string,
  ) {
    super(message);
    this.name = "RemoteProductMutationFailure";
    this.surface = surface;
    this.category = category;
  }
}

function guardMutation(
  bridge: RemoteSessionBridge,
  surface: RemoteProductSurface,
): NonNullable<ReturnType<RemoteSessionBridge["connection"]>> {
  const state = bridge.getState();
  if (!canExecuteRemoteProductMutation(state)) {
    throw new RemoteProductMutationFailure(
      surface,
      "offline",
      "Octant is disconnected. Reconnect before sending changes.",
    );
  }
  const connection = bridge.connection();
  if (connection === undefined || connection.session() === undefined) {
    throw new RemoteProductMutationFailure(
      surface,
      "offline",
      "No authenticated remote session is available.",
    );
  }
  return connection;
}

async function assertRemoteResponse(
  surface: RemoteProductSurface,
  response: Response,
  failureMessage: string,
): Promise<{ readonly ok: true }> {
  if (!response.ok) {
    throw new RemoteProductMutationFailure(
      surface,
      response.status === 403 ? "rejected" : "unavailable",
      failureMessage,
    );
  }
  return { ok: true };
}

async function decodeRemoteResponse<T>(input: {
  readonly surface: RemoteProductSurface;
  readonly response: Response;
  readonly failureMessage: string;
  readonly decode: (value: unknown) => T;
}): Promise<T> {
  await assertRemoteResponse(input.surface, input.response, input.failureMessage);
  try {
    return input.decode(await input.response.json());
  } catch {
    throw new RemoteProductMutationFailure(
      input.surface,
      "unavailable",
      `${input.failureMessage} The host returned an invalid response.`,
    );
  }
}

/** Mode-valid Chat read via authenticated remote transport (project.overview.read). */
export async function exerciseRemoteFolderlessThreadSurface(input: {
  readonly bridge: RemoteSessionBridge;
}): Promise<{ readonly ok: true }> {
  const connection = guardMutation(input.bridge, THREAD_ROUTE.text);
  const response = await connection.authenticatedFetch({
    method: "GET",
    path: "/api/chat/bootstrap",
  });
  return assertRemoteResponse(
    THREAD_ROUTE.text,
    response,
    "Could not load text conversations from the host.",
  );
}

/** Strict Chat mutation via authenticated remote transport. */
export async function exerciseRemoteFolderlessMutation(input: {
  readonly bridge: RemoteSessionBridge;
}): Promise<{ readonly ok: true }> {
  const connection = guardMutation(input.bridge, THREAD_ROUTE.text);
  const bootstrap = await decodeRemoteResponse({
    surface: THREAD_ROUTE.text,
    response: await connection.authenticatedFetch({
      method: "GET",
      path: "/api/chat/bootstrap",
    }),
    failureMessage: "Could not load text conversations from the host.",
    decode: decodeHostAnswer(FolderlessThreadBootstrap),
  });
  const settings = bootstrap.settings;
  const response = await connection.authenticatedFetch({
    method: "POST",
    path: THREAD_COMMAND_PATH.text,
    body: serializeThreadCommand({
      kind: THREAD_COMMAND.text.updateSettings,
      expectedVersion: settings.version,
      ...(settings.defaultProviderInstanceId === undefined
        ? {}
        : { defaultProviderInstanceId: settings.defaultProviderInstanceId }),
      ...(settings.defaultModelId === undefined ? {} : { defaultModelId: settings.defaultModelId }),
      defaultResearchEnabled: settings.defaultResearchEnabled,
      defaultResearchRouting: settings.defaultResearchRouting,
      ...(settings.searxngBaseUrl === undefined ? {} : { searxngBaseUrl: settings.searxngBaseUrl }),
      defaultPersonalityInstructions: settings.defaultPersonalityInstructions,
      ...(settings.providerFallback === undefined
        ? {}
        : { providerFallback: settings.providerFallback }),
    }),
  });
  return assertRemoteResponse(
    THREAD_ROUTE.text,
    response,
    "Mutation failed over the remote session.",
  );
}

/** Mode-valid Work read via authenticated remote transport. */
export async function exerciseRemoteFolderSurface(input: {
  readonly bridge: RemoteSessionBridge;
}): Promise<{ readonly ok: true }> {
  const connection = guardMutation(input.bridge, THREAD_ROUTE.folder);
  const response = await connection.authenticatedFetch({
    method: "GET",
    path: "/api/work/threads/bootstrap",
  });
  return assertRemoteResponse(
    THREAD_ROUTE.folder,
    response,
    "Could not load threads from the remote computer.",
  );
}

/** Strict folder thread mutation via authenticated remote transport. */
export async function exerciseRemoteWorkMutation(input: {
  readonly bridge: RemoteSessionBridge;
}): Promise<{ readonly ok: true }> {
  const connection = guardMutation(input.bridge, THREAD_ROUTE.folder);
  const bootstrap = await decodeRemoteResponse({
    surface: THREAD_ROUTE.folder,
    response: await connection.authenticatedFetch({
      method: "GET",
      path: "/api/work/threads/bootstrap",
    }),
    failureMessage: "Could not load threads from the remote computer.",
    decode: decodeHostAnswer(FolderThreadBootstrap),
  });
  const thread = bootstrap.threads.find((candidate) => candidate.lifecycle === "active");
  if (thread === undefined) {
    throw new RemoteProductMutationFailure(
      THREAD_ROUTE.folder,
      "unavailable",
      "Create a thread with a folder grant before testing this remote change.",
    );
  }
  const response = await connection.authenticatedFetch({
    method: "POST",
    path: THREAD_COMMAND_PATH.folder,
    body: serializeThreadCommand({
      kind: THREAD_COMMAND.folder.rename,
      threadId: thread.id,
      expectedVersion: thread.version,
      title: thread.title,
    }),
  });
  return assertRemoteResponse(
    THREAD_ROUTE.folder,
    response,
    "Mutation failed over the remote session.",
  );
}

/** Mode-valid Code read via authenticated remote transport. */
export async function exerciseRemoteCheckoutSurface(input: {
  readonly bridge: RemoteSessionBridge;
}): Promise<{ readonly ok: true }> {
  const connection = guardMutation(input.bridge, THREAD_ROUTE.checkout);
  const response = await connection.authenticatedFetch({
    method: "GET",
    path: "/api/code/bootstrap",
  });
  return assertRemoteResponse(
    THREAD_ROUTE.checkout,
    response,
    "Could not load general threads from the host.",
  );
}

/** Strict Code mutation via authenticated remote transport. */
export async function exerciseRemoteCodeMutation(input: {
  readonly bridge: RemoteSessionBridge;
}): Promise<{ readonly ok: true }> {
  const connection = guardMutation(input.bridge, THREAD_ROUTE.checkout);
  const bootstrap = await decodeRemoteResponse({
    surface: THREAD_ROUTE.checkout,
    response: await connection.authenticatedFetch({
      method: "GET",
      path: "/api/code/bootstrap",
    }),
    failureMessage: "Could not load general threads from the host.",
    decode: decodeHostAnswer(CheckoutThreadBootstrap),
  });
  const settings = bootstrap.settings;
  const response = await connection.authenticatedFetch({
    method: "POST",
    path: THREAD_COMMAND_PATH.checkout,
    body: serializeThreadCommand({
      kind: THREAD_COMMAND.checkout.updateSettings,
      expectedVersion: settings.version,
      defaultExecutionPolicy: settings.defaultExecutionPolicy,
      defaultPermissionPersistence: settings.defaultPermissionPersistence,
      ...(settings.externalEditor === undefined ? {} : { externalEditor: settings.externalEditor }),
    }),
  });
  return assertRemoteResponse(
    THREAD_ROUTE.checkout,
    response,
    "Mutation failed over the remote session.",
  );
}

/** Provider model catalog read (provider.list-models). */
export async function exerciseRemoteProviderSurface(input: {
  readonly bridge: RemoteSessionBridge;
}): Promise<{ readonly ok: true }> {
  const connection = guardMutation(input.bridge, "provider");
  const response = await connection.authenticatedFetch({
    method: "GET",
    path: "/api/providers/bootstrap",
  });
  return assertRemoteResponse(
    "provider",
    response,
    "Provider model list failed over the remote session.",
  );
}

/** Non-secret settings read (settings.read-non-secret). */
export async function exerciseRemoteSettingsSurface(input: {
  readonly bridge: RemoteSessionBridge;
}): Promise<{ readonly ok: true }> {
  const connection = guardMutation(input.bridge, "settings");
  const response = await connection.authenticatedFetch({
    method: "GET",
    path: "/api/agent-profiles",
  });
  return assertRemoteResponse(
    "settings",
    response,
    "Settings read failed over the remote session.",
  );
}

export function isRemoteProductMutationFailure(
  error: unknown,
): error is RemoteProductMutationFailure {
  return error instanceof RemoteProductMutationFailure;
}

export function isRemoteConnectionOffline(error: unknown): boolean {
  return (
    (error instanceof RemoteProductMutationFailure && error.category === "offline") ||
    (error instanceof RemoteConnectionError && error.category === "unauthorized")
  );
}
