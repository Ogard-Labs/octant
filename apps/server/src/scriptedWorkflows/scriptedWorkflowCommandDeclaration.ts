import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { ProjectActionDirectory, type Project } from "@octant/contracts";
import {
  isScriptedWorkflowStepName,
  readScriptedWorkflowDuration,
} from "@octant/domain/scripted-workflow-policy";
import { Schema } from "effect";
import type { CodePathPort } from "../checkout/codeDirectoryPort";
import { joinCodePath } from "../checkout/codePathConfinement";
import {
  isRepositoryTestEnvironmentName,
  MAX_REPOSITORY_TEST_TIMEOUT_MS,
} from "../checkout/repositoryTestProcessPort";
import { scriptedWorkflowJsonHoldsSecret } from "./scriptedWorkflowRedaction";

const isDirectory = Schema.is(ProjectActionDirectory);
const commandFields = new Set(["run", "folder", "action", "where", "env", "timeout"]);

function record(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A link to another folder inside the root is also a change to the reviewed location. */
async function availableFolder(
  files: CodePathPort,
  root: string,
  folder: string,
): Promise<boolean> {
  try {
    let path = root;
    if (folder !== ".") {
      for (const segment of folder.split("/")) {
        path = joinCodePath(path, segment);
        const stat = await files.lstat(path);
        if (!stat.isDirectory || stat.isSymbolicLink) return false;
      }
    }
    return (await files.realpath(path)) === path && (await files.stat(path)).isDirectory;
  } catch {
    return false;
  }
}

type CommandReview =
  | { readonly status: "reviewed"; readonly declaration: unknown }
  | { readonly status: "invalid"; readonly message: string };

/** Review, Validate and Enable each read the saved actions again. Nothing is executed here. */
export async function reviewScriptedWorkflowCommands(
  declaration: unknown,
  readProject: () => Project | undefined,
  files: CodePathPort,
): Promise<CommandReview> {
  if (!record(declaration) || !("commands" in declaration))
    return { status: "reviewed", declaration };
  const { commands } = declaration;
  const invalid = (message: string) => ({ status: "invalid" as const, message });
  if (!record(commands) || Object.keys(commands).length > 32) {
    return invalid("Declare commands as a map with at most 32 entries.");
  }
  if (scriptedWorkflowJsonHoldsSecret(commands)) return invalid("The commands contain a secret.");
  let project: Project | undefined;
  try {
    project = readProject();
  } catch {
    return invalid("The Project could not be read.");
  }
  if (project === undefined || project.type === THREAD_ROUTE.text)
    return invalid("Commands need a bound Project.");
  const entries: Record<string, unknown> = {};
  const checked = new Set<string>();
  for (const [key, entry] of Object.entries(commands)) {
    if (!isScriptedWorkflowStepName(key))
      return invalid("A command key must be a valid step name.");
    const problem = (reason: string) => invalid(`Command "${key}" ${reason}`);
    if (!record(entry) || Object.keys(entry).some((field) => !commandFields.has(field))) {
      return problem("has an invalid field.");
    }
    let run = entry.run;
    let folder = "folder" in entry ? entry.folder : ".";
    if ("action" in entry) {
      if ("run" in entry || "folder" in entry) return problem("cannot override a saved action.");
      const action = project.actions?.find((candidate) => candidate.name === entry.action);
      if (action === undefined) return problem("names an unknown Project action.");
      run = action.command;
      folder = action.directory;
      if (scriptedWorkflowJsonHoldsSecret([run, folder]))
        return problem("refers to an action containing a secret.");
    }
    if (
      typeof run !== "string" ||
      run.trim() === "" ||
      run.includes("\0") ||
      Buffer.byteLength(run) > 8192
    ) {
      return problem("needs shell text of at most 8 KiB.");
    }
    if (!isDirectory(folder)) return problem("has an invalid folder.");
    if ("where" in entry && entry.where !== "project" && entry.where !== "agent-checkout") {
      return problem("has an invalid location.");
    }
    if ("env" in entry) {
      const names = entry.env;
      if (!Array.isArray(names) || names.length > 32 || new Set(names).size !== names.length) {
        return problem("must declare at most 32 distinct environment names.");
      }
      for (const name of names) {
        if (typeof name !== "string" || !isRepositoryTestEnvironmentName(name)) {
          return problem(
            typeof name === "string" && /^[A-Z_][A-Z0-9_]{0,127}$/.test(name)
              ? `declares the forbidden variable ${name}.`
              : "declares an invalid environment name.",
          );
        }
      }
    }
    if ("timeout" in entry) {
      const duration =
        typeof entry.timeout === "string" ? readScriptedWorkflowDuration(entry.timeout) : undefined;
      if (duration?.status !== "read" || duration.ms > MAX_REPOSITORY_TEST_TIMEOUT_MS) {
        return problem("needs a positive timeout of at most one hour.");
      }
    }
    if (entry.where === "agent-checkout") {
      if (project.type !== THREAD_ROUTE.checkout)
        return problem("needs a Project with a checkout for this agent.");
    } else if (!checked.has(folder)) {
      if (!(await availableFolder(files, project.binding.canonicalRoot, folder))) {
        return problem("has an invalid folder in the Project.");
      }
      checked.add(folder);
    }
    entries[key] = "action" in entry ? { ...entry, run, folder } : entry;
  }
  return { status: "reviewed", declaration: { ...declaration, commands: entries } };
}

/**
 * Only the host supplied the text and folder of an action reference. Use
 * exactly the saved pair on replay, then check the entire declaration digest.
 * Before commands existed, arbitrary metadata here was part of that digest.
 */
export function bindScriptedWorkflowReplayActions(
  declaration: unknown,
  reviewed: unknown,
): unknown {
  if (
    !record(declaration) ||
    !record(declaration.commands) ||
    !record(reviewed) ||
    !record(reviewed.commands)
  ) {
    return declaration;
  }
  const commands = { ...declaration.commands };
  for (const [key, entry] of Object.entries(commands)) {
    if (!record(entry) || typeof entry.action !== "string" || "run" in entry || "folder" in entry)
      continue;
    const saved = reviewed.commands[key];
    if (
      record(saved) &&
      entry.action === saved.action &&
      typeof saved.run === "string" &&
      typeof saved.folder === "string"
    ) {
      commands[key] = { ...entry, run: saved.run, folder: saved.folder };
    }
  }
  return { ...declaration, commands };
}
