// Writes the checked-in examples of connect-artifact-library.md.
//
//   bun --no-install docs/design/fixtures/connect-library.ts
//
// Run it only when the examples themselves change. The test that reads the file
// fails when this build no longer takes what an earlier one wrote, and writing
// the file anew would hide exactly that. Seals and salts are random, so every
// run changes them.
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildConnectLibraryVectors } from "../../../apps/server/src/connect/library/connectLibraryVectors.test-support";

const folder = fileURLToPath(new URL("./connect-library/", import.meta.url));
mkdirSync(folder, { recursive: true });
writeFileSync(
  `${folder}vectors.json`,
  `${JSON.stringify(buildConnectLibraryVectors(), null, 2)}\n`,
);
