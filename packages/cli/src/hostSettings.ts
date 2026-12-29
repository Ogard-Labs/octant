import {
  CheckoutThreadBootstrap,
  CheckoutSettings,
  FolderSettings,
  FolderThreadBootstrap,
  FolderlessSettings,
  FolderlessThreadBootstrap,
  decodeHostAnswer,
} from "@octant/contracts";
import type { LocalControlResponse, OpenedLocalControlSession } from "./localControl";

/**
 * A mode's settings without its thread list. A host from before the settings
 * reads answers 404, and the settings come from its bootstrap as before.
 * `response` is the read that answered, for a refusal's words.
 */
export async function readHostCheckoutSettings(
  session: OpenedLocalControlSession,
): Promise<{ readonly response: LocalControlResponse; readonly settings?: CheckoutSettings }> {
  const response = await session.send({ path: "/api/code/settings", method: "GET" });
  if (response.status === 200) {
    return { response, settings: decodeHostAnswer(CheckoutSettings)(response.body) };
  }
  if (response.status !== 404) return { response };
  const bootstrap = await session.send({ path: "/api/code/bootstrap", method: "GET" });
  return bootstrap.status === 200
    ? {
        response: bootstrap,
        settings: decodeHostAnswer(CheckoutThreadBootstrap)(bootstrap.body).settings,
      }
    : { response: bootstrap };
}

export async function readHostFolderSettings(
  session: OpenedLocalControlSession,
): Promise<{ readonly response: LocalControlResponse; readonly settings?: FolderSettings }> {
  const response = await session.send({ path: "/api/work/settings", method: "GET" });
  if (response.status === 200) {
    return { response, settings: decodeHostAnswer(FolderSettings)(response.body) };
  }
  if (response.status !== 404) return { response };
  const bootstrap = await session.send({ path: "/api/work/threads/bootstrap", method: "GET" });
  const settings =
    bootstrap.status === 200
      ? decodeHostAnswer(FolderThreadBootstrap)(bootstrap.body).settings
      : undefined;
  return settings === undefined ? { response: bootstrap } : { response: bootstrap, settings };
}

export async function readHostFolderlessSettings(
  session: OpenedLocalControlSession,
): Promise<{ readonly response: LocalControlResponse; readonly settings?: FolderlessSettings }> {
  const response = await session.send({ path: "/api/chat/bootstrap", method: "GET" });
  return response.status === 200
    ? { response, settings: decodeHostAnswer(FolderlessThreadBootstrap)(response.body).settings }
    : { response };
}
