import { acpAgentProfile, isAcpAgentKind } from "@octant/contracts/acp-agent-profiles";
import type { AgentMentionCatalog } from "@octant/contracts/agent-mentions";
import type { AgentDestination, AgentMention } from "./agentMentionText";
import { SUBAGENT_REASONING_OPTION_IDS } from "./subagentModelTag";

export * from "./agentMentionText";

const STATIC_DRIVER_NAMES: Readonly<Record<string, string>> = {
  codex: "Codex",
  claude: "Claude Code",
  opencode: "OpenCode",
  pi: "Pi",
  "oh-my-pi": "Oh My Pi",
  ollama: "Ollama",
  "openai-compatible": "OpenAI-compatible HTTP",
  "anthropic-compatible": "Anthropic-compatible HTTP",
  "azure-foundry": "Azure AI Foundry",
  "amazon-bedrock": "Amazon Bedrock",
  "acp-agent": "ACP agent",
};

/** Human-readable provider product name for a driver kind, without transport suffixes. */
export function agentMentionDriverName(driverKind: string): string | undefined {
  if (isAcpAgentKind(driverKind)) return acpAgentProfile(driverKind).name;
  return STATIC_DRIVER_NAMES[driverKind];
}

const DEFAULT_PROFILE_ALIASES: Readonly<Record<string, ReadonlySet<string>>> = {
  claude: new Set(["claude", "claude code"]),
};

function isDefaultProfileName(
  driverKind: string,
  driverName: string,
  providerName: string,
): boolean {
  const profileLower = providerName.toLowerCase();
  const driverLower = driverName.toLowerCase();
  if (profileLower === driverLower || profileLower.startsWith(`${driverLower} · `)) {
    return true;
  }
  return DEFAULT_PROFILE_ALIASES[driverKind]?.has(profileLower) === true;
}

/**
 * Row subtitle for a model mention: shows the provider name alone when the
 * profile already carries that name (or its short default alias such as
 * "Claude" for Claude Code), and `Provider · Profile` whenever the profile has
 * a distinct name (such as multiple accounts or a custom label).
 */
export function formatAgentMentionAccountMeta(account: {
  readonly providerName: string;
  readonly driverKind: string;
  readonly driverName?: string | undefined;
}): string {
  const driverName = account.driverName ?? agentMentionDriverName(account.driverKind);
  if (driverName === undefined) return account.providerName;
  if (isDefaultProfileName(account.driverKind, driverName, account.providerName)) {
    const profileLower = account.providerName.toLowerCase();
    return profileLower === driverName.toLowerCase() ||
      profileLower.startsWith(`${driverName.toLowerCase()} · `)
      ? account.providerName
      : driverName;
  }
  return `${driverName} · ${account.providerName}`;
}

/** Row subtitle for a provider-level mention row. */
export function formatAgentMentionProviderRowMeta(account: {
  readonly providerName: string;
  readonly driverKind: string;
  readonly driverName?: string | undefined;
}): string {
  const driverName = account.driverName ?? agentMentionDriverName(account.driverKind);
  if (driverName === undefined) return "Provider";
  if (isDefaultProfileName(account.driverKind, driverName, account.providerName)) {
    return "Provider";
  }
  return `${driverName} · Provider`;
}

type Account = {
  readonly providerInstanceId: string;
  readonly providerName: string;
  readonly driverKind: string;
  readonly driverName?: string;
};

export type AgentMentionChoice =
  | { readonly kind: "computer"; readonly memberId: string; readonly name: string }
  | ({ readonly kind: "provider" } & Account)
  | ({
      readonly kind: "model";
      readonly modelId: string;
      readonly modelName: string;
      readonly reasoningValues: ReadonlyArray<string>;
    } & Account);

/** The selected provider and model IDs belong to the selected computer. */
export function agentMentionFromChoice(
  choice: Exclude<AgentMentionChoice, { kind: "computer" }>,
  destination?: AgentDestination,
  reasoning?: string,
): AgentMention {
  const provider = {
    providerInstanceId: choice.providerInstanceId,
    ...(destination === undefined ? {} : { destination }),
  };
  if (choice.kind === "provider") return { kind: "provider", ...provider };
  return {
    kind: "model",
    ...provider,
    modelId: choice.modelId,
    ...(reasoning === undefined ? {} : { reasoning }),
  };
}

/** IDs go to the tool unchanged, so never truncate one to fit its schema. */
export function agentMentionProviderId(value: string): boolean {
  return /^[^\s/(),]{1,128}$/.test(value);
}

export function agentMentionModelId(value: string): boolean {
  return /^[^\s(),]{1,128}$/.test(value);
}

export function agentMentionReasoning(value: string): boolean {
  return /^[\w.-]{1,64}$/.test(value);
}

/** Disambiguate before filtering, so typing does not change a route's name. */
export function agentMentionNames(
  entries: ReadonlyArray<{ readonly id: string; readonly name: string }>,
): ReadonlyMap<string, string> {
  const names = new Map<string, string>();
  const same = new Map<string, string[]>();
  for (const { id, name } of entries) {
    if (names.has(id)) continue;
    names.set(id, name);
    const key = name.toLowerCase();
    const ids = same.get(key);
    if (ids) ids.push(id);
    else same.set(key, [id]);
  }
  for (const ids of same.values()) {
    if (ids.length === 1) continue;
    const endings = ids.map((id) => id.slice(-6));
    const unique = new Set(endings).size === ids.length;
    const sorted = unique ? [] : ids.slice().sort();
    ids.forEach((id, index) => {
      const suffix = unique ? endings[index] : String(sorted.indexOf(id) + 1);
      names.set(id, `${names.get(id)} · ${suffix}`);
    });
  }
  return names;
}

export function agentMentionProjects(
  projects: AgentMentionCatalog["projects"],
): AgentMentionCatalog["projects"] {
  const names = agentMentionNames(projects.map(({ projectId, name }) => ({ id: projectId, name })));
  return projects.map((row) => ({ ...row, name: names.get(row.projectId) ?? row.name }));
}

/** A normal picker needs one read. Very large host catalogs have a bounded
 * first page. Only the source host can search the remainder by name. */
export function overflowAgentQuery(
  catalog: AgentMentionCatalog | undefined,
  query: string,
): string | undefined {
  if (!catalog?.targets.some((target) => (target.omittedModels ?? 0) > 0)) return undefined;
  const term = query.trim().split(":", 1)[0] ?? "";
  if (!term || term.length > 128 || /^(model|provider|computer)$/i.test(term)) return undefined;
  return term;
}

/** Merge the host's extra matches into its initial list. A profile's model
 * facts and identity stay together, even when two profiles share a model. */
export function withAgentMatches(
  base: AgentMentionCatalog,
  result: AgentMentionCatalog,
): AgentMentionCatalog {
  const targets = new Map(base.targets.map((target) => [target.providerInstanceId, target]));
  for (const extra of result.targets) {
    const first = targets.get(extra.providerInstanceId);
    targets.set(
      extra.providerInstanceId,
      first === undefined
        ? extra
        : {
            ...first,
            modelIds: [...new Set([...first.modelIds, ...extra.modelIds])],
            models: [...(first.models ?? []), ...(extra.models ?? [])],
            reasoningByModel: { ...first.reasoningByModel, ...extra.reasoningByModel },
          },
    );
  }
  return { ...base, targets: [...targets.values()] };
}

function folded(text: string): string {
  return text.toLowerCase().replace(/[\s_-]+/g, "");
}

/** Exact names win, then prefixes, then substrings. */
function score(needle: string, ...values: ReadonlyArray<string>): number {
  let best = Infinity;
  for (const value of values) {
    const key = folded(value);
    if (key === needle) return 0;
    if (key.startsWith(needle)) best = 1;
    else if (key.includes(needle)) best = Math.min(best, 2);
  }
  return best;
}

/**
 * One local search for desktop and phone. Only consider the catalog of the
 * chosen computer and Project. A provider match also offers its models, but
 * models with a matching name come first. A repeated model across accounts
 * intentionally gets a row for each. Empty search mixes all three kinds.
 */
export function agentMentionChoices(
  catalog: AgentMentionCatalog,
  query: string,
  limit = 48,
): ReadonlyArray<AgentMentionChoice> {
  if (limit <= 0) return [];
  const word = query.trim().toLowerCase();
  const category =
    word === "computer" || word === "model" || word === "provider" ? word : undefined;
  const needle = category === undefined ? folded(word) : "";
  if (word !== "" && category === undefined && needle === "") return [];
  const split = needle.lastIndexOf(":");
  const byScore: Array<Array<AgentMentionChoice>> = Array.from({ length: 6 }, () => []);
  function add(rank: number, choice: AgentMentionChoice) {
    const group = byScore[rank];
    if (group !== undefined && group.length < limit) group.push(choice);
  }

  if (category === "computer" || category === undefined) {
    const computers = agentMentionNames(
      catalog.computers.map(({ memberId, name }) => ({ id: memberId, name })),
    );
    for (const computer of catalog.computers) {
      const name = computers.get(computer.memberId) ?? computer.name;
      add(needle === "" ? 2 : score(needle, computer.name, name), {
        kind: "computer",
        memberId: computer.memberId,
        name,
      });
    }
  }
  if (category !== "computer") {
    const profiles = agentMentionNames(
      catalog.targets.map((target) => ({
        id: target.providerInstanceId,
        name: target.displayName,
      })),
    );
    for (const target of catalog.targets) {
      if (!agentMentionProviderId(target.providerInstanceId)) continue;
      const driverName = agentMentionDriverName(target.driverKind);
      const account = {
        providerInstanceId: target.providerInstanceId,
        providerName: profiles.get(target.providerInstanceId) ?? target.displayName,
        driverKind: target.driverKind,
        ...(driverName === undefined ? {} : { driverName }),
      };
      const names = [
        target.displayName,
        target.driverKind,
        ...(driverName === undefined ? [] : [driverName]),
        target.providerInstanceId,
      ];
      const providerScore = score(needle, ...names);
      const qualified = split > 0 && Number.isFinite(score(needle.slice(split + 1), ...names));
      const labels = new Map(target.models?.map((model) => [model.id, model]));
      const ids = new Set(target.modelIds.filter(agentMentionModelId));
      if (ids.size === 0) continue;
      if (category !== "model")
        add(needle === "" ? 1 : providerScore, { kind: "provider", ...account });
      if (category === "provider") continue;
      const modelNames = agentMentionNames(
        [...ids].map((id) => ({ id, name: labels.get(id)?.label ?? id })),
      );
      for (const modelId of ids) {
        const model = labels.get(modelId);
        const modelName = model?.label ?? modelId;
        const rank =
          needle === ""
            ? 0
            : Math.min(
                score(needle, modelName, modelId),
                qualified ? score(needle.slice(0, split), modelName, modelId) : Infinity,
                providerScore + 3,
              );
        if (!Number.isFinite(rank)) continue;
        const reasoning = target.reasoningByModel;
        const values =
          (reasoning && Object.hasOwn(reasoning, modelId) ? reasoning[modelId] : undefined) ??
          model?.options?.flatMap((option) =>
            option.kind === "selection" && SUBAGENT_REASONING_OPTION_IDS.has(option.id)
              ? option.values
              : [],
          ) ??
          [];
        add(rank, {
          kind: "model",
          ...account,
          modelId,
          modelName: modelNames.get(modelId) ?? modelName,
          reasoningValues: [...new Set(values.filter(agentMentionReasoning))],
        });
      }
    }
  }
  if (needle !== "") return byScore.flat().slice(0, limit);
  const mixed: Array<AgentMentionChoice> = [];
  for (let index = 0; index < limit; index++) {
    let added = false;
    for (const group of byScore) {
      const choice = group[index];
      if (choice === undefined) continue;
      mixed.push(choice);
      if (mixed.length === limit) return mixed;
      added = true;
    }
    if (!added) break;
  }
  return mixed;
}
