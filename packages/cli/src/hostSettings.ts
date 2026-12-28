import {
  CodeBootstrap,
  CodeSettings,
  WorkSettings,
  FolderThreadBootstrap,
  decodeHostAnswer,
} from "@octant/contracts";
import type { LocalControlResponse, OpenedLocalControlSession } from "./localControl";

/**
 * A mode's settings without its thread list. A host from before the settings
 * reads answers 404, and the settings come from its bootstrap as before.
 * `response` is the read that answered, for a refusal's words.
 */
export async function readHostCodeSettings(
  session: OpenedLocalControlSession,
): Promise<{ readonly response: LocalControlResponse; readonly settings?: CodeSettings }> {
  const response = await session.send({ path: "/api/code/settings", method: "GET" });
  if (response.status === 200) {
    return { response, settings: decodeHostAnswer(CodeSettings)(response.body) };
  }
  if (response.status !== 404) return { response };
  const bootstrap = await session.send({ path: "/api/code/bootstrap", method: "GET" });
  return bootstrap.status === 200
    ? { response: bootstrap, settings: decodeHostAnswer(CodeBootstrap)(bootstrap.body).settings }
    : { response: bootstrap };
}

export async function readHostWorkSettings(
  session: OpenedLocalControlSession,
): Promise<{ readonly response: LocalControlResponse; readonly settings?: WorkSettings }> {
  const response = await session.send({ path: "/api/work/settings", method: "GET" });
  if (response.status === 200) {
    return { response, settings: decodeHostAnswer(WorkSettings)(response.body) };
  }
  if (response.status !== 404) return { response };
  const bootstrap = await session.send({ path: "/api/work/threads/bootstrap", method: "GET" });
  const settings =
    bootstrap.status === 200
      ? decodeHostAnswer(FolderThreadBootstrap)(bootstrap.body).settings
      : undefined;
  return settings === undefined ? { response: bootstrap } : { response: bootstrap, settings };
}
