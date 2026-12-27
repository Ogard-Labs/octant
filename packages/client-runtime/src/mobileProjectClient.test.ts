import { describe, expect, it } from "vitest";
import { addMobileProject, type MobileProjectDraft } from "./mobileProjectClient";
import type { MobileRemoteTransport } from "./mobileInboxClient";

const RECEIPT = `${"R".repeat(42)}A`;
const HELD = "11111111-1111-4111-8111-111111111111";
const at = "2026-12-26T09:00:00.000Z";

function project(type: MobileProjectDraft["kind"], id: string, name: string) {
  return {
    id,
    name,
    type,
    lifecycle: "active",
    pinned: false,
    rank: "1/1",
    version: 1,
    createdAt: at,
    updatedAt: at,
    ...(type === "chat"
      ? {}
      : {
          binding: { canonicalRoot: "/Users/alex/notes" },
          bindingHistory: [
            {
              revisionId: HELD,
              revision: 1,
              currentBinding: { canonicalRoot: "/Users/alex/notes" },
              actor: { kind: "system", actorId: HELD },
              changedAt: at,
            },
          ],
        }),
    ...(type === "code" ? { codeAccessPersistence: "current-session" } : {}),
  };
}

function computer(answer: (command: Record<string, unknown>) => Response | Promise<Response>) {
  const sent: Array<Record<string, unknown>> = [];
  const transport = {
    hostId: "host-1",
    authenticatedFetch: async (request: { readonly path: string; readonly body?: unknown }) => {
      expect(request.path).toBe("/api/projects/commands");
      const command = JSON.parse(String(request.body)) as Record<string, unknown>;
      sent.push(command);
      return answer(command);
    },
  } as unknown as MobileRemoteTransport;
  return { transport, sent };
}

describe("adding a Project from the phone", () => {
  it.each([
    [
      { kind: "chat", name: " Garden " },
      { kind: "create-chat-project", name: "Garden" },
    ],
    [
      { kind: "work", name: "Garden", receiptId: RECEIPT },
      { kind: "create-work-project", name: "Garden", receiptId: RECEIPT },
    ],
    [
      { kind: "code", name: "Garden", receiptId: RECEIPT, initializeGit: true },
      {
        kind: "create-code-project",
        name: "Garden",
        receiptId: RECEIPT,
        initializeGit: true,
        skipIfAlreadyAProject: true,
      },
    ],
  ] as const)("sends %o", async (draft, command) => {
    const { transport, sent } = computer((asked) =>
      Response.json({
        kind: `${draft.kind}-project-created`,
        project: project(draft.kind, String(asked["projectId"]), "Garden"),
      }),
    );
    expect(await addMobileProject(transport, draft)).toEqual({
      status: "created",
      projectId: sent[0]?.["projectId"],
      name: "Garden",
    });
    const { projectId: _id, expectedVersion, hostId: _host, ...rest } = sent[0] ?? {};
    expect(expectedVersion).toBe(0);
    expect(rest).toEqual(command);
  });

  it("leaves a folder as it is when Git was not asked for", async () => {
    const { transport, sent } = computer(() => new Response(null, { status: 500 }));
    await addMobileProject(transport, {
      kind: "code",
      name: "Garden",
      receiptId: RECEIPT,
      initializeGit: false,
    });
    expect(sent[0]).not.toHaveProperty("initializeGit");
  });

  it("names the Project that already holds the folder", async () => {
    const { transport } = computer(() =>
      Response.json({
        kind: "code-project-already-added",
        project: project("code", HELD, "Notes"),
      }),
    );
    expect(
      await addMobileProject(transport, {
        kind: "code",
        name: "Garden",
        receiptId: RECEIPT,
        initializeGit: true,
      }),
    ).toEqual({ status: "already-added", projectId: HELD, name: "Notes" });
  });

  it("tells an older computer from one that refuses", async () => {
    const draft = { kind: "chat", name: "Garden" } as const;
    const old = computer(() =>
      Response.json(
        { category: "invalid", message: "Project command is invalid." },
        { status: 400 },
      ),
    );
    expect(await addMobileProject(old.transport, draft)).toEqual({ status: "outdated" });
    const refused = computer(() => Response.json({}, { status: 403 }));
    expect(await addMobileProject(refused.transport, draft)).toMatchObject({ status: "refused" });
    const away = computer(() => Promise.reject(new Error("offline")));
    expect(await addMobileProject(away.transport, draft)).toEqual({
      status: "unavailable",
      message: "This computer could not be reached.",
    });
  });

  it("asks for nothing without a name", async () => {
    const { transport, sent } = computer(() => Response.json({}));
    expect(await addMobileProject(transport, { kind: "chat", name: "  " })).toMatchObject({
      status: "refused",
    });
    expect(sent).toEqual([]);
  });
});
