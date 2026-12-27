import { decodeShellSettingsReplacement } from "@octant/contracts";
import { decodeThreadFolderId } from "@octant/contracts/thread-folders";
import { defaultShellSettings } from "@octant/domain/shell-policy";
import { describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "./mobileInboxClient";
import {
  changeMobileThreadFolders,
  readMobileThreadFolders,
  setMobileThreadFoldersOn,
} from "./mobileThreadFoldersClient";

const FOLDER = decodeThreadFolderId("9a000000-0000-4000-8000-000000000001");
const empty = (mode: string) => ({ mode, folders: [], memberships: [], version: 1 });

function computer(answer: (path: string, body: unknown) => Response | Promise<Response>) {
  const authenticatedFetch = vi.fn<MobileRemoteTransport["authenticatedFetch"]>(async (request) =>
    answer(request.path, request.body === undefined ? undefined : JSON.parse(String(request.body))),
  );
  return { hostId: "studio", authenticatedFetch };
}

describe("a paired computer's thread folders", () => {
  it("reads the folders of every kind of thread", async () => {
    const studio = computer((path) => Response.json(empty(path.split("mode=")[1] ?? "")));
    const answer = await readMobileThreadFolders(studio);
    expect(answer.status === "on" && answer.lists.map(({ mode }) => mode)).toEqual([
      "chat",
      "work",
      "code",
    ]);
  });

  it("tells folders turned off from a computer that does not share them, asking once", async () => {
    const off = computer(() =>
      Response.json({ category: "disabled", message: "off" }, { status: 403 }),
    );
    expect(await readMobileThreadFolders(off)).toEqual({ status: "off" });
    expect(off.authenticatedFetch).toHaveBeenCalledTimes(1);
    // An Octant from before phones could read folders has no such route.
    expect(
      await readMobileThreadFolders(computer(() => new Response("Not found", { status: 404 }))),
    ).toEqual({ status: "refused" });
    expect(
      await readMobileThreadFolders(
        computer(() => {
          throw new Error("asleep");
        }),
      ),
    ).toEqual({ status: "unavailable" });
  });

  it("sends one change and says why a computer refused it", async () => {
    const command = {
      kind: "assign-threads",
      mode: "code",
      threadIds: ["a"],
      folderId: FOLDER,
    } as const;
    const studio = computer(() => Response.json(empty("code")));
    expect(await changeMobileThreadFolders(studio, command)).toMatchObject({ status: "saved" });
    expect(studio.authenticatedFetch).toHaveBeenCalledWith(
      expect.objectContaining({ method: "POST", path: "/api/thread-folders/commands" }),
    );
    const refusing = (category: string, status: number) =>
      changeMobileThreadFolders(
        computer(() => Response.json({ category, message: "x" }, { status })),
        command,
      );
    expect(await refusing("not-found", 404)).toEqual({
      status: "refused",
      message: "That folder is no longer there.",
    });
    expect(await refusing("conflict", 409)).toMatchObject({
      status: "refused",
      message: expect.stringContaining("changed on another device"),
    });
    // Nothing is sent for a name no computer would take.
    const unasked = computer(() => Response.json(empty("code")));
    expect(
      await changeMobileThreadFolders(unasked, {
        kind: "create-folder",
        mode: "code",
        name: " " as never,
      }),
    ).toMatchObject({ status: "refused" });
    expect(unasked.authenticatedFetch).not.toHaveBeenCalled();
  });

  it("turns folders on and leaves every other setting as it was", async () => {
    let held = { settings: { ...defaultShellSettings(), replyDetail: "high" }, version: 4 };
    const studio = computer((_path, body) => {
      if (body === undefined) return Response.json(held);
      const asked = decodeShellSettingsReplacement(body);
      expect(asked.expectedVersion).toBe(4);
      held = { settings: asked.settings as typeof held.settings, version: 5 };
      return Response.json({ kind: "settings-replaced", ...held });
    });
    expect(await setMobileThreadFoldersOn(studio, true)).toBe(true);
    expect(held.settings).toEqual({
      ...defaultShellSettings(),
      replyDetail: "high",
      threadFoldersEnabled: true,
    });
  });
});
