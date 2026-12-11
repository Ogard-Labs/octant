import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, open, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { findProjectIcon, MAX_PROJECT_ICON_BYTES, projectIconTypesAccepted } from "./projectIcon";

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"></svg>';
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const ICO = Uint8Array.from([0, 0, 1, 0, 1, 0, 16, 16]);

const created: string[] = [];

async function folder(): Promise<string> {
  const path = await realpath(await mkdtemp(join(tmpdir(), "octant-icon-")));
  created.push(path);
  return path;
}

afterEach(async () => {
  await Promise.all(created.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

describe("Project icon lookup", () => {
  it("finds the favicon inside the Project's folder", async () => {
    const root = await folder();
    await mkdir(join(root, "public"));
    await writeFile(join(root, "public", "favicon.svg"), SVG);

    const found = await findProjectIcon(root);

    expect(found.status).toBe("found");
    if (found.status === "found") {
      expect(found.mediaType).toBe("image/svg+xml");
      expect(new TextDecoder().decode(found.bytes)).toBe(SVG);
      expect(found.etag).toMatch(/^"[0-9a-f]+-[0-9a-f]+"$/);
    }
  });

  it("prefers the earlier well-known path when several exist", async () => {
    const root = await folder();
    await writeFile(join(root, "favicon.ico"), ICO);
    await writeFile(join(root, "icon.png"), PNG);

    const found = await findProjectIcon(root);

    expect(found.status === "found" && found.mediaType).toBe("image/x-icon");
  });

  it("passes over an earlier icon the asker cannot draw for the first one it can", async () => {
    const root = await folder();
    await writeFile(join(root, "favicon.svg"), SVG);
    await writeFile(join(root, "icon.png"), PNG);
    const draws = (accept: string) =>
      findProjectIcon(root, process.platform, open, projectIconTypesAccepted(accept));

    const forPhone = await draws("image/png, image/x-icon");
    const forWindow = await draws("image/*");

    expect(forPhone.status === "found" && forPhone.mediaType).toBe("image/png");
    expect(forWindow.status === "found" && forWindow.mediaType).toBe("image/svg+xml");
    // Nothing it can draw is no icon, not the SVG after all.
    await rm(join(root, "icon.png"));
    expect(await draws("image/png")).toEqual({ status: "none" });
  });

  it("finds a monorepo's favicon in its web app when the root has none", async () => {
    const root = await folder();
    await mkdir(join(root, "apps", "web", "public"), { recursive: true });
    await writeFile(join(root, "apps", "web", "public", "favicon.svg"), SVG);

    const found = await findProjectIcon(root);

    expect(found.status === "found" && found.mediaType).toBe("image/svg+xml");
  });

  it("prefers a root icon over one inside a monorepo app", async () => {
    const root = await folder();
    await writeFile(join(root, "favicon.ico"), ICO);
    await mkdir(join(root, "packages", "web", "public"), { recursive: true });
    await writeFile(join(root, "packages", "web", "public", "favicon.svg"), SVG);

    const found = await findProjectIcon(root);

    expect(found.status === "found" && found.mediaType).toBe("image/x-icon");
  });

  it("answers none for a folder without an icon", async () => {
    expect(await findProjectIcon(await folder())).toEqual({ status: "none" });
  });

  it("answers none for a folder that no longer exists", async () => {
    expect(await findProjectIcon(join(tmpdir(), "octant-icon-missing-folder"))).toEqual({
      status: "none",
    });
  });

  it("refuses an icon that is a link to a file outside the folder", async () => {
    const root = await folder();
    const outside = await folder();
    await writeFile(join(outside, "secret.svg"), SVG);
    await symlink(join(outside, "secret.svg"), join(root, "favicon.svg"));

    expect(await findProjectIcon(root)).toEqual({ status: "none" });
  });

  it("refuses a well-known directory that is a link out of the folder", async () => {
    const root = await folder();
    const outside = await folder();
    await writeFile(join(outside, "favicon.svg"), SVG);
    await symlink(outside, join(root, "public"));

    expect(await findProjectIcon(root)).toEqual({ status: "none" });
  });

  it("refuses an icon reached through a link even when the link stays inside the folder", async () => {
    const root = await folder();
    await mkdir(join(root, "brand"));
    await writeFile(join(root, "brand", "mark.svg"), SVG);
    await symlink(join(root, "brand", "mark.svg"), join(root, "favicon.svg"));
    await symlink(join(root, "brand"), join(root, "static"));
    await writeFile(join(root, "brand", "favicon.svg"), SVG);

    expect(await findProjectIcon(root)).toEqual({ status: "none" });
  });

  it("gives no icon on a platform without a no-follow open", async () => {
    const root = await folder();
    await writeFile(join(root, "favicon.svg"), SVG);

    expect(await findProjectIcon(root, "win32")).toEqual({ status: "none" });
  });

  it.skipIf(process.platform !== "darwin")(
    "refuses a link at any depth through the macOS no-follow-any open",
    async () => {
      const root = await folder();
      await mkdir(join(root, "real"));
      await writeFile(join(root, "real", "favicon.svg"), SVG);
      await symlink(join(root, "real"), join(root, "public"));

      expect(await findProjectIcon(root, "darwin")).toEqual({ status: "none" });
    },
  );

  it.skipIf(process.platform !== "linux")(
    "refuses a link at any depth when walking from the root by handle",
    async () => {
      const root = await folder();
      const outside = await folder();
      await writeFile(join(outside, "favicon.svg"), SVG);
      await symlink(outside, join(root, "public"));
      await writeFile(join(root, "icon.png"), PNG);
      await symlink(join(root, "icon.png"), join(root, "favicon.png"));

      const found = await findProjectIcon(root, "linux");

      expect(found.status === "found" && found.mediaType).toBe("image/png");
      expect(await findProjectIcon(await folder(), "linux")).toEqual({ status: "none" });
    },
  );

  it("refuses an icon larger than the cap and falls through to the next candidate", async () => {
    const root = await folder();
    await writeFile(join(root, "favicon.svg"), SVG + " ".repeat(MAX_PROJECT_ICON_BYTES));
    await writeFile(join(root, "icon.png"), PNG);

    const found = await findProjectIcon(root);

    expect(found.status === "found" && found.mediaType).toBe("image/png");
  });

  it("refuses files whose bytes do not match their extension", async () => {
    const root = await folder();
    await writeFile(join(root, "favicon.png"), "not a png");
    await writeFile(join(root, "favicon.ico"), PNG);
    await writeFile(join(root, "favicon.svg"), "<html><script>alert(1)</script></html>");

    expect(await findProjectIcon(root)).toEqual({ status: "none" });
  });

  it("refuses a directory named like an icon", async () => {
    const root = await folder();
    await mkdir(join(root, "favicon.svg"));

    expect(await findProjectIcon(root)).toEqual({ status: "none" });
  });

  it("refuses a named pipe that is called like an icon without waiting on it", async () => {
    const root = await folder();
    execFileSync("mkfifo", [join(root, "favicon.svg")]);
    await writeFile(join(root, "icon.png"), PNG);

    const found = await findProjectIcon(root);

    expect(found.status === "found" && found.mediaType).toBe("image/png");
  });

  it("accepts an SVG that opens with an XML declaration and a comment", async () => {
    const root = await folder();
    await writeFile(join(root, "logo.svg"), `<?xml version="1.0"?>\n<!-- mark -->\n${SVG}`);

    expect((await findProjectIcon(root)).status).toBe("found");
  });

  it("accepts an SVG whose doctype carries an internal subset", async () => {
    const root = await folder();
    await writeFile(
      join(root, "logo.svg"),
      `<?xml version="1.0"?>\n<!DOCTYPE svg [ <!ENTITY mark "a > b"> ]>\n<!-- mark -->\n${SVG}`,
    );

    expect((await findProjectIcon(root)).status).toBe("found");
  });

  it("refuses text that never reaches an svg root", async () => {
    const root = await folder();
    await writeFile(join(root, "favicon.svg"), `<?xml version="1.0"?>\n<!-- mark -->\n<svgx/>`);
    await writeFile(join(root, "icon.svg"), `<!-- never closed ${SVG}`);
    await writeFile(join(root, "logo.svg"), `<!DOCTYPE svg [ never closed ${SVG}`);

    expect((await findProjectIcon(root)).status).toBe("none");
  });

  it("answers at once for a file of repeated comment or doctype openers", async () => {
    // Both shapes made a single pattern for the prologue backtrack without
    // end; each is about as large as an icon may be.
    const root = await folder();
    await writeFile(join(root, "favicon.svg"), `<!--${"--><!--".repeat(30_000)}`);
    await writeFile(join(root, "icon.svg"), `<!doctype[${"]><!doctype[".repeat(20_000)}`);
    await writeFile(join(root, "logo.svg"), `${"<!doctype x>".repeat(20_000)}<html>`);

    const started = performance.now();
    const found = await findProjectIcon(root);

    expect(found.status).toBe("none");
    expect(performance.now() - started).toBeLessThan(2000);
  });
});

describe("the icon types an asker draws", () => {
  it("takes every type from a request that names none, any type, or any image", () => {
    for (const accept of [null, "", "*/*", "image/avif,image/webp,image/*,*/*;q=0.8"])
      expect([...projectIconTypesAccepted(accept)].sort()).toEqual([
        "image/png",
        "image/svg+xml",
        "image/x-icon",
      ]);
  });

  it("takes only the types a request names, under either name for an ICO", () => {
    expect([...projectIconTypesAccepted("image/png")]).toEqual(["image/png"]);
    expect([...projectIconTypesAccepted("Image/PNG;q=0.9 , image/vnd.microsoft.icon")]).toEqual([
      "image/png",
      "image/x-icon",
    ]);
  });

  it("takes no type a request refuses or does not name", () => {
    expect([...projectIconTypesAccepted("image/png, image/svg+xml;q=0")]).toEqual(["image/png"]);
    expect([...projectIconTypesAccepted("application/json")]).toEqual([]);
  });

  it("keeps a type refused by name refused beside a range that takes any type", () => {
    for (const accept of ["image/svg+xml;q=0, */*", "image/*, image/svg+xml;q=0"])
      expect([...projectIconTypesAccepted(accept)].sort()).toEqual(["image/png", "image/x-icon"]);
    expect([...projectIconTypesAccepted("image/*;q=0, image/png")]).toEqual(["image/png"]);
  });
});
