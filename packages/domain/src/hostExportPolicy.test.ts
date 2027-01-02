import { CANVAS_SCHEMA_VERSION } from "@octant/contracts/canvas";
import { decodeProjectId } from "@octant/contracts/projects";
import { threadExportContainsForbiddenKey } from "./threadExportPolicy";
import { describe, expect, it } from "vitest";
import {
  assembleHostExportBundle,
  authorizeHostExport,
  encodeHostExportPage,
  hostExportOmissions,
  projectHostExportCanvas,
  projectHostExportProject,
  projectHostExportSettings,
} from "./hostExportPolicy";

const SEEDED_CREDENTIAL = "seeded-credential-do-not-export";
const generatedAt = "2026-08-19T12:00:00.000Z";

const threadOwnedCanvas = {
  canvasId: "11111111-1111-4111-8111-111111111112",
  projectId: null,
  mode: "chat",
  title: "Memo",
  updatedAt: generatedAt,
  definition: {
    schemaVersion: CANVAS_SCHEMA_VERSION,
    title: "Memo",
    provenance: {
      mode: "chat",
      hostId: "local",
      projectId: null,
      threadId: "99999999-9999-4999-8999-999999999999",
      actor: { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000002" },
      providerInstanceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      modelId: "octant-test-model",
      createdAt: generatedAt,
    },
    sourceManifest: [],
    blocks: [
      {
        blockId: "block-1",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        kind: "heading",
        level: 1,
        text: "Memo",
      },
    ],
  },
};

describe("projectHostExportCanvas", () => {
  it("keeps a Canvas owned by a text thread outside every Project, with its whole definition", () => {
    expect(projectHostExportCanvas(threadOwnedCanvas)).toEqual(threadOwnedCanvas);
  });

  it("drops a Canvas record that carries a forbidden key", () => {
    expect(
      projectHostExportCanvas({ ...threadOwnedCanvas, apiKey: SEEDED_CREDENTIAL }),
    ).toBeUndefined();
  });
});

describe("authorizeHostExport", () => {
  it("allows only the local owner", () => {
    expect(authorizeHostExport("local-window")).toEqual({ kind: "allow" });
  });

  it.each(["remote-device", "paired-device"] as const)("refuses a %s principal", (principal) => {
    expect(authorizeHostExport(principal)).toEqual({
      kind: "deny",
      reason: "local-owner-only",
    });
  });
});

describe("host export secrets", () => {
  it("drops a seeded credential from the settings summary and the project cut", () => {
    const settings = projectHostExportSettings({
      textThreadsEnabled: true,
      folderThreadsEnabled: false,
      themeMode: "dark",
      apiKey: SEEDED_CREDENTIAL,
      password: SEEDED_CREDENTIAL,
      canonicalRoot: "/Users/ada/secret",
    });
    const project = projectHostExportProject({
      projectId: decodeProjectId("20000000-0000-4000-8000-000000000001"),
      name: "Notes",
      type: "work",
      lifecycle: "active",
      canonicalRoot: "/Users/ada/secret",
      apiKey: SEEDED_CREDENTIAL,
    });
    const serialized = JSON.stringify({ settings, project });
    expect(serialized).not.toContain(SEEDED_CREDENTIAL);
    expect(serialized).not.toContain("/Users/ada/secret");
    expect(threadExportContainsForbiddenKey({ settings, project })).toBe(false);
    expect(settings).toEqual({
      textThreadsEnabled: true,
      folderThreadsEnabled: false,
      themeMode: "dark",
    });
    expect(project).toEqual({
      projectId: decodeProjectId("20000000-0000-4000-8000-000000000001"),
      name: "Notes",
      type: "work",
      lifecycle: "active",
    });
  });

  it("refuses to write a page that still carries a forbidden key, and the refusal does not carry the credential", () => {
    const encoded = encodeHostExportPage({
      kind: "settings",
      settings: {
        textThreadsEnabled: true,
        folderThreadsEnabled: true,
        themeMode: "system",
        apiKey: SEEDED_CREDENTIAL,
      },
    });
    expect(encoded.kind).toBe("refused");
    expect(JSON.stringify(encoded)).not.toContain(SEEDED_CREDENTIAL);
  });
});

describe("assembleHostExportBundle", () => {
  const pages = [
    {
      kind: "header",
      octant: { format: "octant.host-export/1", hostId: "local", generatedAt, threadCount: 0 },
    },
    { kind: "instructions", instructions: { yours: "Be brief." } },
    {
      kind: "settings",
      settings: { textThreadsEnabled: true, folderThreadsEnabled: true, themeMode: "dark" },
    },
    { kind: "omissions", omissions: [] },
    { kind: "complete", threadCount: 0 },
  ];

  it("reads an export a newer host added fields to", () => {
    const newer = pages.map((page) =>
      page.kind === "instructions"
        ? {
            ...page,
            writtenBy: "a newer host",
            instructions: { ...page.instructions, another: "Text." },
          }
        : page,
    );
    const assembled = assembleHostExportBundle(newer);
    expect(assembled).toEqual(assembleHostExportBundle(pages));
    expect(assembled.kind === "exported" && assembled.bundle.instructions).toEqual({
      yours: "Be brief.",
    });
  });

  it("refuses an export with a page it does not know, which would go missing unsaid", () => {
    expect(
      assembleHostExportBundle([...pages.slice(0, 2), { kind: "later-page" }, ...pages.slice(2)]),
    ).toEqual({ kind: "refused", reason: "incomplete" });
  });

  it("refuses a forbidden key in a field it does not know, and does not return it", () => {
    const assembled = assembleHostExportBundle([
      ...pages.slice(0, 1),
      {
        kind: "instructions",
        instructions: { yours: "", another: { apiKey: SEEDED_CREDENTIAL } },
      },
      ...pages.slice(2),
    ]);
    expect(assembled).toEqual({ kind: "refused", reason: "unrepresentable" });
  });
});

describe("hostExportOmissions", () => {
  it("names what a host export leaves out and why", () => {
    const omissions = hostExportOmissions();
    expect(omissions.map((omission) => omission.subject)).toEqual([
      "credentials",
      "filesystem-paths",
      "attachment-bytes",
      "raw-provider-payloads",
      "composer-drafts",
      "personal-lists",
      "paired-device-keys",
      "window-capabilities",
    ]);
    expect(omissions.every((omission) => omission.reason.length > 0)).toBe(true);
  });
});
