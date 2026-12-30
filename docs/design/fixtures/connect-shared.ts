// Writes the checked-in examples of connect-shared-artifacts.md.
//
//   bun --no-install docs/design/fixtures/connect-shared.ts
//
// Run it only when the examples themselves change. The test that reads the file
// fails when this build no longer takes what an earlier one wrote, and writing
// the file anew would hide exactly that.
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildConnectSharedVectors } from "../../../apps/server/src/connect/shared/connectSharedVectors.test-support";

const folder = fileURLToPath(new URL("./connect-shared/", import.meta.url));
mkdirSync(folder, { recursive: true });
writeFileSync(`${folder}vectors.json`, `${JSON.stringify(buildConnectSharedVectors(), null, 2)}\n`);
