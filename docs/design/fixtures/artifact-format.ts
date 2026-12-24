// Writes the checked-in files of artifact-format.md from the contracts.
//
//   bun --no-install docs/design/fixtures/artifact-format.ts members
//   bun --no-install docs/design/fixtures/artifact-format.ts vectors
//   bun --no-install docs/design/fixtures/artifact-format.ts store <empty folder> [--refused]
//
// `members` rewrites artifact-format/members.json, the member listing. Run it
// whenever a Canvas contract gains a block kind, a field, or a version floor,
// the Canvas schema version moves, or an entry gains a kind or a field: the
// test that reads the file fails until it follows the contracts, and the
// file's diff is the change to the format.
//
// `vectors` rewrites artifact-format/vectors.json. Run it only when the sample
// itself changes: the test that reads that file fails when the bytes a build
// writes, or the share filter it holds a text to, have changed, and rewriting
// the file would hide exactly that.
//
// `store` changes nothing in the repository. It lays the sample store of the
// checked-in vectors out as files, as a replica store's folder holds them,
// for a reader that wants bytes on disk. With `--refused` it adds every
// refused file, each at its own key. The keys of `ignoredKeys` are names for
// a reader's listing and are never laid out: one of them sits in a folder
// whose name differs from a folder of the sample in letter case alone, and a
// disk on many computers holds the two as one folder.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  buildArtifactFormatMembers,
  encodeArtifactFormatMembers,
} from "../../../apps/server/src/replica/artifactFormatMembers.test-support";
import {
  artifactFormatVectorFiles,
  buildArtifactFormatVectors,
  encodeArtifactFormatVectors,
  type ArtifactFormatVectors,
} from "../../../apps/server/src/replica/artifactFormatVectors.test-support";

const USAGE = "Give one of: members, vectors, store <empty folder> [--refused].";
const repositoryRoot = fileURLToPath(new URL("../../../", import.meta.url));
const fixturePath = (name: string): string =>
  fileURLToPath(new URL(`./artifact-format/${name}`, import.meta.url));

/** Write one checked-in file and hand its layout to the repository's formatter. */
function writeFixture(name: string, text: string): string {
  const path = fixturePath(name);
  writeFileSync(path, text);
  const formatted = Bun.spawnSync([process.execPath, "--no-install", "x", "oxfmt", path], {
    cwd: repositoryRoot,
    stdout: "ignore",
    stderr: "inherit",
  });
  if (formatted.exitCode !== 0) throw new Error(`oxfmt could not format ${name}.`);
  return path;
}

/** The files of the checked-in sample store under `folder`, which has to be empty. */
function layOutStore(folder: string, withRefused: boolean): void {
  const vectors = JSON.parse(
    readFileSync(fixturePath("vectors.json"), "utf8"),
  ) as ArtifactFormatVectors;
  const root = resolve(folder);
  mkdirSync(root, { recursive: true });
  if (readdirSync(root).length > 0) throw new Error(`${root} is not empty.`);
  const files = artifactFormatVectorFiles(vectors, { refused: withRefused });
  for (const [key, bytes] of files) {
    const path = join(root, ...key.split("/"));
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, bytes);
  }
  console.log(`Wrote ${String(files.size)} files to ${root}`);
}

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { refused: { type: "boolean", default: false } },
});
const [command, folder] = positionals;
if (command === "members" && positionals.length === 1 && !values.refused) {
  const path = writeFixture(
    "members.json",
    encodeArtifactFormatMembers(buildArtifactFormatMembers()),
  );
  console.log(`Wrote the member listing to ${path}`);
} else if (command === "vectors" && positionals.length === 1 && !values.refused) {
  const vectors = buildArtifactFormatVectors();
  const path = writeFixture("vectors.json", encodeArtifactFormatVectors(vectors));
  console.log(`Wrote ${String(vectors.entries.length)} records to ${path}`);
} else if (command === "store" && folder !== undefined && positionals.length === 2) {
  layOutStore(folder, values.refused);
} else {
  throw new Error(USAGE);
}
