import { randomUUID } from "node:crypto";
import {
  mkdirSync,
  readdirSync,
  renameSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Schema } from "effect";
import {
  CanvasExportRenderedPictures,
  CanvasExportRenderedText,
} from "@octant/contracts/canvas-export";
import { createCanvasExportFilePort } from "./canvasExportFilePort";
import { createFolderExportTarget, type FolderExportAvailability } from "./folderExportTarget";

const directories: string[] = [];
const canvasId = "11111111-1111-4111-8111-111111111111";
const versionId = "22222222-2222-4222-8222-222222222222";

afterEach(() => {
  while (directories.length > 0) {
    const directory = directories.pop();
    if (directory !== undefined) rmSync(directory, { recursive: true, force: true });
  }
});

/**
 * A real folder on this machine, readable and writable by its owner alone.
 *
 * It is named by its real path, as the host's folder browser names every folder
 * it hands out: the system temporary folder on macOS sits behind a link.
 */
function privateFolder(): string {
  const directory = join(realpathSync(tmpdir()), `octant-export-${randomUUID()}`);
  mkdirSync(directory, { mode: 0o700 });
  directories.push(directory);
  return directory;
}

function document(input: {
  readonly title?: string;
  readonly body?: string;
  readonly format?: "markdown" | "html";
}): CanvasExportRenderedText {
  const body = input.body ?? "# Launch plan\n";
  return Schema.decodeUnknownSync(CanvasExportRenderedText)({
    schemaVersion: 1,
    kind: "canvas-export-output",
    format: input.format ?? "markdown",
    title: input.title ?? "Launch plan",
    body,
    metadata: {
      canvasId,
      versionId,
      sequence: 1,
      byteLength: new TextEncoder().encode(body).length,
      contentDigest: `sha256:${"a".repeat(64)}`,
    },
  });
}

function slides(names: ReadonlyArray<string>): CanvasExportRenderedPictures {
  return Schema.decodeUnknownSync(CanvasExportRenderedPictures)({
    schemaVersion: 1,
    kind: "canvas-export-output",
    format: "png",
    title: "Launch deck",
    files: names.map((name) => ({ name, bytes: new TextEncoder().encode(`new ${name}`) })),
    metadata: {
      canvasId,
      versionId,
      sequence: 1,
      byteLength: 10,
      contentDigest: `sha256:${"a".repeat(64)}`,
    },
  });
}

function folderTarget(folder: () => FolderExportAvailability) {
  return createFolderExportTarget({
    availability: folder,
    files: createCanvasExportFilePort(),
    newTempId: randomUUID,
  });
}

/**
 * Runs `read` as if the server ran on `platform`, then restores the real one.
 * Copy the server writes reaches signed-in paired devices, so it must not
 * follow the host's platform.
 */
async function onHostPlatform<T>(
  platform: NodeJS.Platform,
  read: () => T | Promise<T>,
): Promise<T> {
  const real = Object.getOwnPropertyDescriptor(process, "platform");
  Object.defineProperty(process, "platform", { value: platform, configurable: true });
  try {
    return await read();
  } finally {
    if (real !== undefined) Object.defineProperty(process, "platform", real);
  }
}

describe("the folder export destination", () => {
  it.each(["linux", "darwin"] as const)(
    "names the folder's computer without disclosing the platform on a %s host",
    async (platform) => {
      const label = await onHostPlatform(
        platform,
        () => folderTarget(() => ({ kind: "not-chosen" })).contribution.label,
      );

      expect(label).toBe("A folder on this computer");
    },
  );

  it("writes the rendered document and reports the file it wrote", async () => {
    const folder = privateFolder();
    const target = folderTarget(() => ({ kind: "ready", folder }));
    const output = document({});

    const delivery = await target.exportDocument(output);

    expect(delivery).toEqual({
      kind: "receipt",
      receipt: { kind: "path", path: join(folder, "Launch plan.md") },
    });
    expect(readFileSync(join(folder, "Launch plan.md"), "utf8")).toBe(output.body);
    // The write is temp-plus-link, so the folder holds the export and nothing
    // else — no half-written document and no leftover temporary file.
    expect(readdirSync(folder)).toEqual(["Launch plan.md"]);
  });

  it.each([
    "Google Drive",
    "OneDrive",
    "kDrive",
    "Jottacloud Sync",
    "Dropbox",
    "Nextcloud",
    "iCloud Drive",
  ])(
    "saves through a custom %s folder without requiring an account or a standard path",
    async (label) => {
      const folder = join(privateFolder(), "Custom mount", label, "Team", "Reports");
      mkdirSync(folder, { recursive: true });
      const target = folderTarget(() => ({ kind: "ready", folder }));
      const output = document({ format: "html", body: "<h1>Team report</h1>" });
      const delivery = await target.exportDocument(output, target.describeDestination(output));
      const path = join(folder, "Launch plan.html");
      expect(delivery).toEqual({ kind: "receipt", receipt: { kind: "path", path } });
      expect(readFileSync(path, "utf8")).toBe(output.body);
    },
  );

  it("approves a numbered copy beside existing files, placeholders and dangling links", async () => {
    const folder = privateFolder();
    const target = folderTarget(() => ({ kind: "ready", folder }));
    writeFileSync(join(folder, "Launch plan.md"), "original");
    writeFileSync(join(folder, ".Launch plan (2).md.icloud"), "placeholder");
    symlinkSync(join(folder, "gone"), join(folder, "Launch plan (3).md"));
    const output = document({});
    const described = target.describeDestination(output);
    expect(described).toMatchObject({
      path: join(folder, "Launch plan (4).md"),
      replacesExisting: false,
    });
    expect(await target.exportDocument(output, described)).toMatchObject({
      kind: "receipt",
      receipt: { path: described?.path },
    });
    expect(readFileSync(join(folder, "Launch plan.md"), "utf8")).toBe("original");
    expect(readFileSync(join(folder, "Launch plan (4).md"), "utf8")).toBe(output.body);
  });

  it("does not replace an existing file even with an old replacement confirmation", async () => {
    const folder = privateFolder();
    const target = folderTarget(() => ({ kind: "ready", folder }));
    const path = join(folder, "Launch plan.md");
    writeFileSync(path, "kept");
    const result = await target.exportDocument(document({}), { path, replacesExisting: true });
    expect(result.kind).toBe("refused");
    expect(readFileSync(path, "utf8")).toBe("kept");
  });

  it("publishes exclusively when two approvals race for the same free name", async () => {
    const folder = privateFolder();
    const target = folderTarget(() => ({ kind: "ready", folder }));
    const first = document({ body: "one" });
    const second = document({ body: "two" });
    const results = await Promise.all([
      target.exportDocument(first, target.describeDestination(first)),
      target.exportDocument(second, target.describeDestination(second)),
    ]);
    expect(results.map((result) => result.kind).sort()).toEqual(["receipt", "refused"]);
    expect(readdirSync(folder)).toEqual(["Launch plan.md"]);
    expect(readFileSync(join(folder, "Launch plan.md"), "utf8")).toBe(
      results[0]?.kind === "receipt" ? "one" : "two",
    );
  });

  it("leaves a substituted temporary file alone and never publishes it", async () => {
    const folder = privateFolder();
    const port = createCanvasExportFilePort(async () => 0);
    let checks = 0;
    const replaced = join(folder, ".octant-export-first.tmp");
    const stillApproved = () => {
      checks += 1;
      if (checks === 2) {
        renameSync(replaced, join(folder, "moved"));
        writeFileSync(replaced, "someone else's file");
      }
      return true;
    };
    await expect(
      port.writeAtomically(folder, "report.md", "approved", "first", stillApproved),
    ).rejects.toThrow();
    expect(readFileSync(replaced, "utf8")).toBe("someone else's file");
    expect(readdirSync(folder)).not.toContain("report.md");
  });

  it("refuses a dataless folder before creating anything", async () => {
    const folder = privateFolder();
    const target = createFolderExportTarget({
      availability: () => ({ kind: "ready", folder }),
      files: createCanvasExportFilePort(async () => 0x40000000),
      newTempId: randomUUID,
    });
    expect(await target.exportDocument(document({}))).toMatchObject({ kind: "refused" });
    expect(readdirSync(folder)).toEqual([]);
  });

  it("refuses a different directory mounted at the approved path", async () => {
    const parent = privateFolder();
    const folder = join(parent, "Delivery");
    mkdirSync(folder);
    const target = folderTarget(() => ({ kind: "ready", folder }));
    const output = document({});
    const approved = target.describeDestination(output);
    renameSync(folder, join(parent, "Original"));
    mkdirSync(folder);
    expect(await target.exportDocument(output, approved)).toMatchObject({ kind: "refused" });
    expect(readdirSync(folder)).toEqual([]);
  });

  it("writes a numbered copy when an existing name was never confirmed", async () => {
    const folder = privateFolder();
    const target = folderTarget(() => ({ kind: "ready", folder }));
    writeFileSync(join(folder, "Launch plan.md"), "older", "utf8");
    const output = document({});

    await target.exportDocument(output);

    expect(readFileSync(join(folder, "Launch plan.md"), "utf8")).toBe("older");
    expect(readFileSync(join(folder, "Launch plan (2).md"), "utf8")).toBe(output.body);
  });

  it("writes nothing and refuses when no folder has been chosen", async () => {
    const folder = privateFolder();
    const target = folderTarget(() => ({ kind: "not-chosen" }));

    const delivery = await target.exportDocument(document({}));

    expect(delivery).toMatchObject({ kind: "refused", code: "not-connected" });
    expect(readdirSync(folder)).toEqual([]);
    expect(target.describeDestination?.(document({}))).toBeUndefined();
  });

  it("refuses and writes nothing when the folder has gone", async () => {
    const folder = privateFolder();
    const target = folderTarget(() => ({ kind: "refused", reason: "The folder is gone." }));

    const delivery = await target.exportDocument(document({}));

    expect(delivery).toEqual({
      kind: "refused",
      code: "refused",
      message: "The folder is gone.",
    });
    expect(readdirSync(folder)).toEqual([]);
  });

  it("keeps the export inside the chosen folder when the title looks like a path", async () => {
    const folder = privateFolder();
    const target = folderTarget(() => ({ kind: "ready", folder }));

    const delivery = await target.exportDocument(document({ title: "etc/passwd" }));

    expect(delivery).toMatchObject({ kind: "receipt" });
    expect(readdirSync(folder)).toEqual(["etc passwd.md"]);
    expect(statSync(join(folder, "etc passwd.md")).isFile()).toBe(true);
  });

  it("numbers every occupied picture and keeps all of the originals", async () => {
    const folder = privateFolder();
    const target = folderTarget(() => ({ kind: "ready", folder }));
    const output = slides(["a.png", "b.png", "c.png"]);
    writeFileSync(join(folder, "b.png"), "old b");
    const described = target.describeDestination(output);
    expect(described).toMatchObject({ path: join(folder, "a.png"), replacesExisting: false });
    expect(described?.alsoReplaces).toBeUndefined();
    expect(await target.exportDocument(output, described)).toMatchObject({ kind: "receipt" });
    expect(readFileSync(join(folder, "b.png"), "utf8")).toBe("old b");
    expect(readFileSync(join(folder, "b (2).png"), "utf8")).toBe("new b.png");
  });

  it("asks for a new review if any approved picture name is taken before saving", async () => {
    const folder = privateFolder();
    const target = folderTarget(() => ({ kind: "ready", folder }));
    const output = slides(["a.png", "b.png"]);
    const described = target.describeDestination(output);
    writeFileSync(join(folder, "b.png"), "kept b");
    expect(await target.exportDocument(output, described)).toMatchObject({ kind: "refused" });
    expect(readdirSync(folder)).toEqual(["b.png"]);
    expect(readFileSync(join(folder, "b.png"), "utf8")).toBe("kept b");
  });

  it("refuses to write into a folder the approval card never named", async () => {
    const approved = privateFolder();
    const chosen = privateFolder();
    let availability: FolderExportAvailability = { kind: "ready", folder: approved };
    const target = folderTarget(() => availability);
    const output = document({});
    const described = target.describeDestination?.(output);
    expect(described?.path).toBe(join(approved, "Launch plan.md"));

    // The person picked a different folder while the card was open.
    availability = { kind: "ready", folder: chosen };

    const delivery = await target.exportDocument(output, described);

    expect(delivery).toEqual({
      kind: "refused",
      code: "refused",
      message: "The export folder changed after this export was approved.",
    });
    expect(readdirSync(approved)).toEqual([]);
    expect(readdirSync(chosen)).toEqual([]);
  });

  it("refuses to follow a link that replaced the chosen folder after it was chosen", async () => {
    const chosen = privateFolder();
    const elsewhere = privateFolder();
    const target = folderTarget(() => ({ kind: "ready", folder: chosen }));
    // The folder still has the name the person chose, but it now leads to a
    // folder they never approved.
    rmSync(chosen, { recursive: true });
    symlinkSync(elsewhere, chosen, "dir");

    const delivery = await target.exportDocument(document({}));

    expect(delivery).toEqual({
      kind: "refused",
      code: "refused",
      message: "The export could not be written to that folder.",
    });
    expect(readdirSync(elsewhere)).toEqual([]);
  });

  it("refuses to follow a link that replaced a folder above the chosen folder", async () => {
    const parent = privateFolder();
    const chosen = join(parent, "Exports");
    mkdirSync(chosen, { mode: 0o700 });
    const elsewhere = privateFolder();
    mkdirSync(join(elsewhere, "Exports"), { mode: 0o700 });
    const target = folderTarget(() => ({ kind: "ready", folder: chosen }));
    // The chosen folder itself is no link, but the path to it now runs through
    // one: a folder of the same name somewhere the person never approved.
    rmSync(parent, { recursive: true });
    symlinkSync(elsewhere, parent, "dir");

    const delivery = await target.exportDocument(document({}));

    expect(delivery).toEqual({
      kind: "refused",
      code: "refused",
      message: "The export could not be written to that folder.",
    });
    expect(readdirSync(join(elsewhere, "Exports"))).toEqual([]);
  });
});
