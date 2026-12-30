import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConnectStore } from "./store.ts";

const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

test("waits for another process that still closes the data, as after a quick restart", async () => {
  const directory = mkdtempSync(join(tmpdir(), "octant-connect-open-"));
  directories.push(directory);
  new ConnectStore(directory).close();
  const path = JSON.stringify(join(directory, "connect.sqlite"));
  const holder = Bun.spawn(
    [
      "bun",
      "-e",
      `import { Database } from "bun:sqlite";
       const database = new Database(${path});
       database.exec("PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE");
       console.log("held");
       await Bun.sleep(300);
       database.exec("COMMIT");
       database.close();`,
    ],
    { stdout: "pipe" },
  );
  await holder.stdout.getReader().read();

  const store = new ConnectStore(directory);
  store.close();

  expect(await holder.exited).toBe(0);
});
