import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { visualShots } from "../apps/web/src/visualCheck/sceneList";
import { allShards, ciChangedPaths } from "./ci-scope";

export function baselineShards(files: ReadonlyArray<string>): ReadonlyArray<number> {
  if (files.length === 0 || !files.every((path) => path.startsWith("apps/web/visual-baselines/")))
    return allShards;

  // Ask the renderer which pictures each shard compares. A removed scene,
  // a new filename or any other unaccounted-for path needs the entire set.
  const remaining = new Set(files);
  const selected: number[] = [];
  for (const index of allShards) {
    const before = remaining.size;
    for (const shot of visualShots({ index, count: allShards.length })) {
      if (shot.picture) remaining.delete(`apps/web/visual-baselines/${shot.name}.png`);
    }
    if (remaining.size < before) selected.push(index);
  }
  return remaining.size === 0 ? selected : allShards;
}

if (import.meta.main) {
  const output = process.env.GITHUB_OUTPUT;
  if (!output) throw new Error("Missing GitHub step output path");
  const files = ciChangedPaths(join(import.meta.dirname, ".."), process.env);
  appendFileSync(output, `shards=${JSON.stringify(baselineShards(files))}\n`);
}
