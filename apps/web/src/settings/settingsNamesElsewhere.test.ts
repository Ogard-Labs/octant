import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { octantSettingsNavigation } from "./octantSettingsNavigation";

/**
 * The server, the command line, the phone and the desktop send people to
 * Settings by the names the pages and rows have here. A page or a row is
 * renamed in this package, so this is where a sentence left behind is found.
 */
const repository = join(import.meta.dirname, "../../../..");

const pageNames = Object.values(octantSettingsNavigation).map((page) => page.label);

const packages = ["apps", "packages"].flatMap((group) =>
  readdirSync(join(repository, group)).map((name) => join(repository, group, name, "src")),
);

function sourcesIn(directory: string): ReadonlyArray<string> {
  try {
    return readdirSync(directory, { recursive: true })
      .map((name) => join(directory, String(name)))
      .filter((path) => /\.tsx?$/.test(path) && !/\.test\.|test-support/.test(path));
  } catch {
    // Not every folder under apps and packages keeps its sources in src.
    return [];
  }
}

/** A comment is not a sentence a person reads, and may keep an older name. */
function withoutComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1");
}

interface SettingsPath {
  readonly where: string;
  readonly page: string;
}

/** Every "Settings › Page" in a source, except where macOS's or Xcode's own Settings are meant. */
function settingsPathsIn(path: string): ReadonlyArray<SettingsPath> {
  const source = readFileSync(path, "utf8");
  if (!/Settings\s*[›→>]/.test(source)) return [];
  const text = withoutComments(source).replaceAll("&amp;", "&").replace(/\s+/g, " ");
  return [...text.matchAll(/(System |Xcode › )?\bSettings ?[›→>] ?([A-Z][^"`<>]{0,40})/g)]
    .filter((match) => match[1] === undefined)
    .map((match) => ({ where: relative(repository, path), page: match[2] ?? "" }));
}

const paths = packages.flatMap(sourcesIn).flatMap(settingsPathsIn);

/** One row or button, the file that draws it, and the files that tell a person to use it. */
const NAMED_ELSEWHERE: ReadonlyArray<{
  readonly name: string;
  readonly drawn: string;
  readonly said: ReadonlyArray<string>;
}> = [
  {
    name: "Allow sign-in with a code from this computer's terminal",
    drawn: "apps/web/src/providers/configuration/HttpConfigurationForms.tsx",
    said: ["packages/cli/src/providerSignInCommand.ts"],
  },
  {
    name: "Require a Git repository",
    drawn: "apps/web/src/checkout/CheckoutSettingsView.tsx",
    said: [
      "apps/server/src/wiring/checkoutThreads.ts",
      "apps/server/src/providerFolderScanService.ts",
    ],
  },
  {
    name: "No time limit at Full access",
    drawn: "apps/web/src/agents/AgentRunSettingsPanel.tsx",
    said: ["apps/server/src/wiring/agentRuns.ts"],
  },
  {
    name: "Transcribe with",
    drawn: "apps/web/src/settings/VoiceSettingsView.tsx",
    said: ["apps/server/src/speech/transcriptionTool.ts"],
  },
  {
    name: "Read aloud with",
    drawn: "apps/web/src/settings/VoiceSettingsView.tsx",
    said: ["apps/server/src/speech/narrationTool.ts"],
  },
  {
    name: "Download model",
    drawn: "apps/web/src/settings/VoiceSettingsView.tsx",
    said: ["apps/server/src/hostDataMap.ts"],
  },
];

describe("Settings names said outside Settings", () => {
  it("sends a person only to pages Settings has, by the names they have now", () => {
    // None found in one of these would mean the reading broke, not that all is well.
    const places = paths.map(({ where }) => where.split(/[\\/]/).slice(0, 2).join("/"));
    expect(places).toEqual(
      expect.arrayContaining(["apps/web", "apps/server", "apps/mobile", "packages/cli"]),
    );
    const unknown = paths.filter(
      ({ page }) =>
        !pageNames.some(
          (name) => page.startsWith(name) && !/[A-Za-z]/.test(page[name.length] ?? ""),
        ),
    );
    expect(unknown).toEqual([]);
  });

  it.each(NAMED_ELSEWHERE)(
    "calls $name by that name wherever it is said",
    ({ name, drawn, said }) => {
      for (const path of [drawn, ...said]) {
        expect(readFileSync(join(repository, path), "utf8"), path).toContain(name);
      }
    },
  );
});
