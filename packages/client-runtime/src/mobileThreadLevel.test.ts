import { WIRE_THREAD_COMMAND } from "@octant/contracts/thread-wire";
import { describe, expect, it } from "vitest";
import {
  changeMobileDefaultLevel,
  loadMobileDefaultLevels,
  changeMobileProjectLevel,
  changeMobileThreadLevel,
  mobileDefaultLevel,
  mobileProjectLevel,
  mobileDefaultLevelChoices,
  mobileThreadLevel,
  mobileThreadLevelChoices,
} from "./mobileThreadLevel";

const checkoutThread = {
  id: "50000000-0000-4000-8000-000000000001",
  version: 6,
  executionPolicy: "approval-gated",
  permissionPersistence: "current-session",
  autoApprove: true,
} as const;
const folderThread = {
  id: "20000000-0000-4000-8000-000000000001",
  version: 3,
  access: "auto-accept-edits",
} as const;

function host(status: number, answer: unknown) {
  const sent: Array<{ readonly path: string; readonly body: unknown }> = [];
  return {
    sent,
    transport: {
      hostId: "host",
      authenticatedFetch: async (input: { readonly path: string; readonly body?: unknown }) => {
        sent.push({ path: input.path, body: JSON.parse(String(input.body)) });
        return new Response(JSON.stringify(answer), { status });
      },
    },
  };
}

describe("a thread's level on the phone", () => {
  it("reads a Code and a folder thread's level in the product's own five modes", () => {
    expect(mobileThreadLevel({ mode: "code", thread: checkoutThread as never })).toBe("auto");
    expect(mobileThreadLevel({ mode: "work", thread: folderThread as never })).toBe("accept-edits");
    expect(
      mobileThreadLevel({ mode: "work", thread: { ...folderThread, access: "plan" } as never }),
    ).toBe("plan");
  });

  it("offers Plan for a folder thread and as a Work default, as for Code", () => {
    expect(mobileThreadLevelChoices()).toEqual([
      "auto",
      "ask-first",
      "accept-edits",
      "plan",
      "full-access",
    ]);
    expect(mobileDefaultLevelChoices()).toEqual(mobileThreadLevelChoices());
  });

  it("offers a Project no start level above its highest", () => {
    expect(mobileDefaultLevelChoices("no-full-access")).toEqual([
      "auto",
      "ask-first",
      "accept-edits",
      "plan",
    ]);
    expect(mobileDefaultLevelChoices("ask-first")).toEqual(["ask-first", "plan"]);
  });

  it("sends a checkout thread's Full access as the command a window sends, with nothing unlocked first", async () => {
    const { transport, sent } = host(200, { kind: "thread-updated" });
    const result = await changeMobileThreadLevel({
      transport,
      subject: { mode: "code", thread: checkoutThread as never },
      level: "full-access",
    });

    expect(result).toEqual({ status: "changed" });
    expect(sent).toEqual([
      {
        path: "/api/code/commands",
        body: {
          kind: WIRE_THREAD_COMMAND.checkout.changeAccess,
          threadId: checkoutThread.id,
          expectedVersion: 6,
          executionPolicy: "full-access",
          permissionPersistence: "current-session",
          autoApprove: false,
        },
      },
    ]);
  });

  it("sends a folder thread's Full access to the folder thread commands", async () => {
    const { transport, sent } = host(200, { kind: "thread-updated" });
    await changeMobileThreadLevel({
      transport,
      subject: { mode: "work", thread: folderThread as never },
      level: "full-access",
    });

    expect(sent).toEqual([
      {
        path: "/api/work/threads/commands",
        body: {
          kind: WIRE_THREAD_COMMAND.folder.changeAccess,
          threadId: folderThread.id,
          expectedVersion: 3,
          access: "full-access",
        },
      },
    ]);
  });

  it("reports the host's refusal instead of a change", async () => {
    const refusing = host(403, { category: "unauthorized" });
    expect(
      await changeMobileThreadLevel({
        transport: refusing.transport,
        subject: { mode: "code", thread: checkoutThread as never },
        level: "full-access",
      }),
    ).toEqual({ status: "refused", message: "The host did not change this thread's access." });
    // A host that says why is quoted, so a Project's highest level is named.
    const message = "Full access is above this Project's highest level, Ask first.";
    expect(
      await changeMobileThreadLevel({
        transport: host(403, { category: "unauthorized", message }).transport,
        subject: { mode: "code", thread: checkoutThread as never },
        level: "full-access",
      }),
    ).toEqual({ status: "refused", message });
  });

  it("sends a folder thread's Plan as the level change a window sends", async () => {
    const work = host(200, { kind: "thread-updated" });
    expect(
      await changeMobileThreadLevel({
        transport: work.transport,
        subject: { mode: "work", thread: folderThread as never },
        level: "plan",
      }),
    ).toEqual({ status: "changed" });
    expect(work.sent).toEqual([
      {
        path: "/api/work/threads/commands",
        body: {
          kind: WIRE_THREAD_COMMAND.folder.changeAccess,
          threadId: folderThread.id,
          expectedVersion: 3,
          access: "plan",
        },
      },
    ]);
  });
});

const codeProject = {
  id: "10000000-0000-4000-8000-000000000001",
  type: "code",
  name: "Octant",
  version: 4,
  defaultPermissionMode: "ask-first",
  defaultFullAccessSandbox: true,
} as const;
const workProject = {
  id: "10000000-0000-4000-8000-000000000002",
  type: "work",
  name: "Reports",
  version: 2,
} as const;
const checkoutSettings = {
  version: 9,
  defaultExecutionPolicy: "approval-gated",
  defaultPermissionPersistence: "current-session",
  defaultAutoApprove: true,
  externalEditor: { executable: "/usr/local/bin/code", arguments: ["--goto", "{file}"] },
  updatedAt: "2026-07-19T12:00:00.000Z",
} as const;
const folderSettings = {
  version: 5,
  defaultAccess: "ask-first",
  defaultProviderInstanceId: "30000000-0000-4000-8000-000000000001",
  defaultModelId: "model-a",
  updatedAt: "2026-07-19T12:00:00.000Z",
} as const;

describe("the Project and default levels on the phone", () => {
  it("reads a Project's own level, and the default it follows when it has none", () => {
    expect(mobileProjectLevel(codeProject as never)).toBe("ask-first");
    expect(mobileProjectLevel(workProject as never)).toBeUndefined();
    expect(mobileDefaultLevel({ mode: "code", settings: checkoutSettings as never })).toBe("auto");
    expect(mobileDefaultLevel({ mode: "work", settings: folderSettings as never })).toBe(
      "ask-first",
    );
  });

  it("sets a checkout Project to Full access with the command a window sends, keeping its sandbox choice", async () => {
    const { transport, sent } = host(200, { kind: "code-project-access-changed" });
    const result = await changeMobileProjectLevel({
      transport,
      project: codeProject as never,
      level: "full-access",
    });

    expect(result).toEqual({ status: "changed" });
    expect(sent).toEqual([
      {
        path: "/api/projects/commands",
        body: {
          kind: "change-code-project-permission-mode",
          projectId: codeProject.id,
          expectedVersion: 4,
          permissionMode: "full-access",
          fullAccessSandbox: true,
        },
      },
    ]);
  });

  it("returns a folder Project to the default by naming no level, and sends a Plan start mode as a window does", async () => {
    const { transport, sent } = host(200, { kind: "work-project-permission-mode-changed" });
    await changeMobileProjectLevel({ transport, project: workProject as never, level: undefined });
    expect(
      await changeMobileProjectLevel({ transport, project: workProject as never, level: "plan" }),
    ).toEqual({ status: "changed" });

    expect(sent).toEqual([
      {
        path: "/api/projects/commands",
        body: {
          kind: "change-work-project-permission-mode",
          projectId: workProject.id,
          expectedVersion: 2,
        },
      },
      {
        path: "/api/projects/commands",
        body: {
          kind: "change-work-project-permission-mode",
          projectId: workProject.id,
          expectedVersion: 2,
          permissionMode: "plan",
        },
      },
    ]);
  });

  it.each(["code", "work"] as const)(
    "reads the %s default level from the settings route, and from the bootstrap on a host without it",
    async (mode) => {
      const settings = mode === "code" ? checkoutSettings : folderSettings;
      const listPath = mode === "code" ? "/api/code/bootstrap" : "/api/work/threads/bootstrap";
      for (const hasRoute of [true, false]) {
        const paths: string[] = [];
        const levels = await loadMobileDefaultLevels({
          mode,
          projectId: "project",
          transport: {
            hostId: "host",
            authenticatedFetch: async ({ path }: { readonly path: string }) => {
              paths.push(path);
              if (path === "/api/projects/bootstrap")
                return Response.json({ active: [], archived: [], availability: [], memory: [] });
              if (path === `/api/${mode}/settings`)
                return hasRoute
                  ? Response.json(settings)
                  : new Response("missing", { status: 404 });
              return Response.json(
                mode === "code"
                  ? { settings, threads: [], checkouts: [] }
                  : { settings, threads: [], runtime: [] },
              );
            },
          },
        });

        expect(levels?.defaults).toMatchObject({ mode, settings: { version: settings.version } });
        expect(paths.includes(listPath)).toBe(!hasRoute);
      }
    },
  );

  it("sets Code's default to Full access and keeps the external editor the host holds", async () => {
    const { transport, sent } = host(200, { kind: "settings-updated" });
    const result = await changeMobileDefaultLevel({
      transport,
      subject: { mode: "code", settings: checkoutSettings as never },
      level: "full-access",
    });

    expect(result).toEqual({ status: "changed" });
    expect(sent).toEqual([
      {
        path: "/api/code/commands",
        body: {
          kind: WIRE_THREAD_COMMAND.checkout.updateSettings,
          expectedVersion: 9,
          defaultExecutionPolicy: "full-access",
          defaultPermissionPersistence: "current-session",
          defaultAutoApprove: false,
          externalEditor: checkoutSettings.externalEditor,
        },
      },
    ]);
  });

  it("sets Work's default to Full access and keeps the default model the host holds", async () => {
    const { transport, sent } = host(200, { kind: "settings-updated" });
    await changeMobileDefaultLevel({
      transport,
      subject: { mode: "work", settings: folderSettings as never },
      level: "full-access",
    });

    expect(sent).toEqual([
      {
        path: "/api/work/threads/commands",
        body: {
          kind: WIRE_THREAD_COMMAND.folder.updateSettings,
          expectedVersion: 5,
          defaultProviderInstanceId: folderSettings.defaultProviderInstanceId,
          defaultModelId: "model-a",
          defaultAccess: "full-access",
        },
      },
    ]);
  });

  it("sets Work's default to Plan, so new folder threads start read-only", async () => {
    const { transport, sent } = host(200, { kind: "settings-updated" });
    expect(
      await changeMobileDefaultLevel({
        transport,
        subject: { mode: "work", settings: folderSettings as never },
        level: "plan",
      }),
    ).toEqual({ status: "changed" });
    expect(sent[0]?.body).toMatchObject({
      kind: WIRE_THREAD_COMMAND.folder.updateSettings,
      defaultAccess: "plan",
    });
  });

  it("reports the host's refusal of a Project or default level from a restricted session", async () => {
    const refusing = host(403, { category: "unauthorized" });
    expect(
      await changeMobileProjectLevel({
        transport: refusing.transport,
        project: codeProject as never,
        level: "full-access",
      }),
    ).toMatchObject({ status: "refused" });
    expect(
      await changeMobileDefaultLevel({
        transport: refusing.transport,
        subject: { mode: "code", settings: checkoutSettings as never },
        level: "full-access",
      }),
    ).toMatchObject({ status: "refused" });
  });
});
