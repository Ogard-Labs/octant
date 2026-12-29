import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { distributeTests } from "./ci-test-shards";
import { macChecks, runChecks } from "./ci-macos-checks";

describe("CI test scheduling", () => {
  const root = import.meta.dirname;
  const spec = (path: string, name = "unit") => ({
    moduleId: join(root, "src", path),
    project: { name },
  });

  it.each([10, 11, 12])(
    "assigns every file exactly once across %i independent runners",
    (count) => {
      const files = [
        spec("environment/personalCheckoutMoves.integration.test.ts"),
        spec("code/codeOperationRuntime.test.ts"),
        ...Array.from({ length: 500 }, (_, i) => spec(`new/${i}.test.ts`)),
      ];
      const expected = distributeTests(files, root, count);
      const reversed = distributeTests(files.toReversed(), root, count);
      expect(reversed).toEqual(expected);
      expect(expected[0]?.[0]).toBe(files[0]);
      expect(expected[1]?.[0]).toBe(files[1]);
      expect(expected.every((shard) => shard.length > 0)).toBe(true);
      expect(expected.flat()).toHaveLength(files.length);
      expect(new Set(expected.flat())).toEqual(new Set(files));
    },
  );

  it("separates long process tests while keeping the serial suite complete", () => {
    const browser = spec("browser/browserAgentTool.smoke.test.ts", "process");
    const host = spec("connect/connectHost.smoke.test.ts", "process");
    const files = [
      host,
      browser,
      ...Array.from({ length: 90 }, (_, i) => spec(`process/${i}.test.ts`, "process")),
    ];
    const shards = distributeTests(files, root, 7);
    expect(shards[0]?.[0]).toBe(browser);
    expect(shards[1]?.[0]).toBe(host);
    expect(shards.flat()).toHaveLength(files.length);
    expect(new Set(shards.flat())).toEqual(new Set(files));
  });

  it("spreads new isolated DOM files and shared Node files across runners", () => {
    const files = Array.from({ length: 30 }, (_, i) => [
      spec(`new/${i}.test.ts`, "web-node"),
      spec(`new/${i}.test.tsx`, "web-dom"),
    ]).flat();
    for (const group of distributeTests(files, root, 3)) {
      expect(group.filter((file) => file.project.name === "web-node")).toHaveLength(10);
      expect(group.filter((file) => file.project.name === "web-dom")).toHaveLength(10);
    }
  });
});

describe("parallel Mac checks", () => {
  it("keeps the server-only checks scoped and preserves all four timeouts", () => {
    for (const [job, minutes] of [
      ["client", [10, 5]],
      ["confinement", [8, 12]],
    ] as const) {
      const files =
        job === "confinement"
          ? ["src/process/seatbeltProfile.test.ts", "src/process/secretGuard.test.ts"]
          : [];
      const full = macChecks(job, "true", files);
      expect(full.map((check) => check.minutes)).toEqual(minutes);
      expect(macChecks(job, "false", files)).toEqual(full.slice(0, 1));
      if (job === "confinement") {
        expect(full[1]?.command).toEqual([
          "bun",
          "run",
          "--cwd",
          "apps/server",
          "test",
          "--",
          ...files,
        ]);
      }
    }
    expect(() => macChecks("confinement", "true")).toThrow();
    expect(() => macChecks("confinement", "true", ["--help"])).toThrow();
    expect(() => macChecks("client", "")).toThrow();
    expect(() => macChecks("unknown", "true")).toThrow();
  });

  it("starts both checks, waits for both and reports each failure", async () => {
    const pair = macChecks("client", "true");
    const started: string[] = [];
    const pending = Promise.withResolvers<number>();
    const result = runChecks(pair, async (check) => {
      started.push(check.name);
      if (check === pair[0]) throw new Error("spawn failed");
      return pending.promise;
    });
    expect(started).toEqual(pair.map((check) => check.name));
    pending.resolve(1);
    await expect(result).rejects.toMatchObject({
      errors: [
        expect.objectContaining({ message: "spawn failed" }),
        expect.objectContaining({ message: expect.stringContaining(pair[1]!.name) }),
      ],
    });
    await expect(runChecks(pair, async () => 0)).resolves.toBeUndefined();
  });
});
