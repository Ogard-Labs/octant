import type { HostControlClient } from "@octant/client-runtime/host-control-client";
import type {
  WebSearchBackendEntry,
  WebSearchBackendKind,
  WebSearchBackendState,
  WebSearchDataPolicy,
  WebSearchSettings,
  WebSearchSettingsView as WebSearchSettingsViewValue,
} from "@octant/contracts/web-search";
import { MAX_WEB_SEARCH_BACKENDS, decodeWebSearchBackendId } from "@octant/contracts/web-search";
import { WEB_SEARCH_BACKEND_OFFERS } from "@octant/domain";
import { useEffect, useId, useState } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantFieldError } from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import {
  SettingRow,
  SettingsAddField,
  SettingsEmptyRow,
  SettingsCompactRow,
  SettingsSection,
  SettingsState,
  SettingsStateWord,
} from "./primitives";

/**
 * Web search on Settings › Integrations: where Octant's own `web-search` may
 * send a query. Its headings name it, since the page also holds GitHub and
 * Linear. The host decides everything here: this shows the list it holds, sends
 * the person's changes, and shows the host's answer, a refusal included, as it
 * arrived. A key goes to the host's credential store and is never shown back.
 */

export interface WebSearchSettingsViewProps {
  readonly client?: Pick<HostControlClient, "readWebSearch" | "setWebSearch" | "setWebSearchKey">;
  readonly focusedSetting?: string;
  /** Opens Search used for research in Settings › Threads. */
  readonly onOpenResearchRoute?: () => void;
  /** Supplies ids for new entries; tests pass a fixed sequence. */
  readonly newId?: () => string;
}

const POLICY_OPTIONS: ReadonlyArray<{ readonly id: WebSearchDataPolicy; readonly label: string }> =
  [
    { id: "any", label: "Any" },
    { id: "zdr-only", label: "ZDR only" },
    { id: "eu-only", label: "EU only" },
    { id: "eu-and-zdr", label: "EU and ZDR" },
  ];

const POLICY_DESCRIPTIONS: Readonly<Record<WebSearchDataPolicy, string>> = {
  any: "A query may go to any search service you turned on.",
  "zdr-only": "A query goes only to services you say keep no record of it.",
  "eu-only": "A query goes only to services you say handle it in the EU or UK.",
  "eu-and-zdr":
    "A query goes only to services you say keep no record and handle it in the EU or UK.",
};

// The policy covers Octant's own backends only: a provider's own search and a
// vendor runtime's own web tools behave as they do on their own (maintainer
// decision, 2026-11-15), so the page says so once rather than per policy.
const PROVIDER_SEARCH =
  "Some providers search the web themselves. The data policy above does not change that.";

const PROVIDER_SEARCH_MORE =
  "A provider's own search and fetch run under your agreement with that provider. Search used for research, in Settings › Threads, chooses between that search and the services below.";

const INELIGIBLE: Readonly<Record<string, string>> = {
  "zdr-not-stated": "Held back until you state it keeps no record",
  "eu-processing-not-stated": "Held back until you state it processes in the EU or UK",
};

const KIND_ORDER: ReadonlyArray<WebSearchBackendKind> = [
  "searxng",
  "staan",
  "mojeek",
  "linkup",
  "brave",
  "exa",
];

const SEARXNG_WARNING =
  "SearXNG passes each query to other search engines, mostly US ones; for an EU policy, turn on only European ones.";

const ADDRESS_PROBLEM =
  "Use an HTTPS address, or HTTP on this computer, with no user name, query or fragment.";

/**
 * Whether the host will take an address, checked as the host checks it, so a
 * wrong one is said under its field before anything is sent. The host still
 * decides: a refusal of its own lands under the same field.
 */
export function webSearchAddressProblem(value: string): string | undefined {
  const address = value.trim();
  if (address === "") return undefined;
  if (address.includes("?") || address.includes("#")) return ADDRESS_PROBLEM;
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return ADDRESS_PROBLEM;
  }
  if (url.username !== "" || url.password !== "") return ADDRESS_PROBLEM;
  if (url.protocol === "https:") return undefined;
  const host = url.hostname.toLowerCase();
  const loopback = host === "127.0.0.1" || host === "localhost" || host === "[::1]";
  return url.protocol === "http:" && loopback ? undefined : ADDRESS_PROBLEM;
}

/** How a backend stands, as the host reports it. One you switched off is plain. */
function BackendState(props: {
  readonly state: WebSearchBackendState | undefined;
  readonly dirty: boolean;
}) {
  const { state } = props;
  if (props.dirty) return <SettingsStateWord tone="off">Saving…</SettingsStateWord>;
  if (state === undefined) return <SettingsStateWord tone="off">Not saved</SettingsStateWord>;
  if (state.kind === "ready") return <SettingsStateWord tone="ok">Ready</SettingsStateWord>;
  if (state.kind === "needs-key")
    return <SettingsStateWord tone="attention">Needs key</SettingsStateWord>;
  if (state.reason === "disabled") return <SettingsStateWord tone="off">Off</SettingsStateWord>;
  return (
    <SettingsStateWord tone="attention">
      {INELIGIBLE[state.reason] ?? "Held back by the policy"}
    </SettingsStateWord>
  );
}

export function WebSearchSettingsView(props: WebSearchSettingsViewProps) {
  const ids = useId();
  const [view, setView] = useState<WebSearchSettingsViewValue>();
  const [draft, setDraft] = useState<WebSearchSettings>();
  const [loadError, setLoadError] = useState<string>();
  const [message, setMessage] = useState<{ tone: "error" | "success"; text: string }>();
  const [busy, setBusy] = useState(false);
  const [addKind, setAddKind] = useState<WebSearchBackendKind>("searxng");
  const [addAddress, setAddAddress] = useState("");
  // Why the last add was refused, said under the add line. `field` marks the
  // address itself as what is wrong; the typed address always stays.
  const [addProblem, setAddProblem] = useState<{ field: boolean; text: string }>();
  const [keys, setKeys] = useState<Readonly<Record<string, string>>>({});
  const client = props.client;
  const newId = props.newId ?? (() => crypto.randomUUID());

  useEffect(() => {
    if (client === undefined) return;
    let live = true;
    client.readWebSearch().then(
      (read) => {
        if (!live) return;
        setView(read);
        setDraft(read.settings);
      },
      () => live && setLoadError("Web search settings could not be read from this computer."),
    );
    return () => {
      live = false;
    };
  }, [client]);

  if (client === undefined) {
    return (
      <SettingsSection title="Web search">
        <SettingsEmptyRow>Web search is set on the computer Octant runs on.</SettingsEmptyRow>
      </SettingsSection>
    );
  }
  if (loadError !== undefined) {
    return (
      <SettingsSection title="Web search">
        <SettingsState kind="error">{loadError}</SettingsState>
      </SettingsSection>
    );
  }
  if (view === undefined || draft === undefined) {
    return (
      <SettingsSection title="Web search">
        <SettingsState kind="loading">Reading web search settings…</SettingsState>
      </SettingsSection>
    );
  }

  const savedIds = new Set(view.settings.backends.map((entry) => String(entry.id)));
  const states = new Map(view.states.map((entry) => [String(entry.id), entry.state]));
  // Each change is saved as it is made, as every other Settings row is: a
  // choice, a switch, a move, a removal and an added backend. A refusal puts
  // the saved list back and says why.
  const savedSettings = view.settings;
  // Answers what went wrong, or undefined once the host saved the list. The
  // caller says where a refusal is shown: an add says it under its own line,
  // and marks its field only when the address is what the host refused.
  const save = async (
    next: WebSearchSettings,
    saved: string | undefined,
  ): Promise<{ readonly text: string; readonly address: boolean } | undefined> => {
    setDraft(next);
    setBusy(true);
    setMessage(undefined);
    try {
      const outcome = await client.setWebSearch({ settings: next });
      if (outcome.kind === "refused") {
        setDraft(savedSettings);
        return {
          text: outcome.message,
          address: outcome.code === "invalid-address" || outcome.code === "address-required",
        };
      }
      setView(outcome.view);
      setDraft(outcome.view.settings);
      if (saved !== undefined) setMessage({ tone: "success", text: saved });
      return undefined;
    } catch {
      setDraft(savedSettings);
      return { text: "Web search could not be saved.", address: false };
    } finally {
      setBusy(false);
    }
  };
  const replace = (next: WebSearchSettings, saved?: string) => {
    void save(next, saved).then((problem) => {
      if (problem !== undefined) setMessage({ tone: "error", text: problem.text });
    });
  };
  const updateEntry = (id: string, change: Partial<WebSearchBackendEntry>) =>
    replace({
      ...draft,
      backends: draft.backends.map((entry) =>
        String(entry.id) === id ? { ...entry, ...change } : entry,
      ),
    });
  const move = (index: number, by: -1 | 1) => {
    const target = index + by;
    if (target < 0 || target >= draft.backends.length) return;
    const backends = [...draft.backends];
    const [moved] = backends.splice(index, 1);
    if (moved === undefined) return;
    backends.splice(target, 0, moved);
    replace({ ...draft, backends });
  };
  const addOffer = WEB_SEARCH_BACKEND_OFFERS[addKind];
  const takesAddress = addOffer.address !== "never";
  const addressProblem = takesAddress ? webSearchAddressProblem(addAddress) : undefined;
  const addressInvalid = addProblem?.field === true;
  const addProblemId = `${ids}-add-problem`;
  const add = async () => {
    const address = addAddress.trim();
    if (addOffer.address === "required" && address === "") {
      setAddProblem({ field: true, text: `${addOffer.label} needs an address.` });
      return;
    }
    if (addressProblem !== undefined) {
      setAddProblem({ field: true, text: addressProblem });
      return;
    }
    setAddProblem(undefined);
    const refused = await save(
      {
        ...draft,
        backends: [
          ...draft.backends,
          {
            id: decodeWebSearchBackendId(newId()),
            kind: addKind,
            ...(address === "" || addOffer.address === "never" ? {} : { address }),
            enabled: true,
            statesZdr: false,
            statesEuProcessing: false,
          },
        ],
      },
      `${addOffer.label} added.`,
    );
    // A refused address stays in its field, with the host's reason under it.
    // Any other refusal is said on the same line and leaves the field as it
    // is: the address is not what is wrong.
    if (refused === undefined) setAddAddress("");
    else setAddProblem({ field: refused.address && takesAddress, text: refused.text });
  };

  const saveKey = async (entry: WebSearchBackendEntry, remove: boolean) => {
    const key = keys[String(entry.id)]?.trim() ?? "";
    if (!remove && key === "") return;
    setBusy(true);
    setMessage(undefined);
    try {
      const outcome = await client.setWebSearchKey(
        remove ? { entryId: entry.id } : { entryId: entry.id, key },
      );
      if (outcome.kind === "refused") {
        setMessage({ tone: "error", text: outcome.message });
        return;
      }
      setView(outcome.view);
      setKeys((current) => ({ ...current, [String(entry.id)]: "" }));
      setMessage({ tone: "success", text: remove ? "Key removed." : "Key saved." });
    } catch {
      setMessage({ tone: "error", text: "The key could not be saved." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <SettingsSection
        description="Choose where Octant may send your searches. You tell Octant what each service has agreed to, because it cannot check that itself."
        title="Web search"
      >
        <div className="setgroup">
          <SettingRow
            description={POLICY_DESCRIPTIONS[draft.policy]}
            focused={props.focusedSetting === "web-search-policy"}
            htmlFor={`${ids}-policy`}
            label="Data policy"
            scope="host"
            settingId="web-search-policy"
          >
            <OctantSelectField
              aria-label="Data policy"
              className="settings-view__select window-no-drag"
              disabled={busy}
              id={`${ids}-policy`}
              onValueChange={(value) => replace({ ...draft, policy: value as WebSearchDataPolicy })}
              options={POLICY_OPTIONS}
              value={draft.policy}
            />
          </SettingRow>
          <SettingRow
            description={PROVIDER_SEARCH}
            more={PROVIDER_SEARCH_MORE}
            label="A provider's own search"
            scope="host"
            settingId="web-search-provider-search"
          >
            <span className="web-search-settings__links">
              <OctantButton
                onClick={() => props.onOpenResearchRoute?.()}
                size="sm"
                type="button"
                variant="secondary"
              >
                Open Threads settings
              </OctantButton>
            </span>
          </SettingRow>
        </div>
      </SettingsSection>
      <SettingsSection
        description="A query goes to the first service allowed, and to the next only if it does not answer."
        title="Web search services"
      >
        {/* None yet is the group's first row, over Add a search service: as a
            group of its own it stood as a second box under one heading. */}
        <div className="setgroup web-search-settings__services">
          {draft.backends.length === 0 ? (
            <SettingsEmptyRow>None added. Octant has no web search of its own.</SettingsEmptyRow>
          ) : (
            draft.backends.map((entry, index) => {
              const id = String(entry.id);
              const offer = WEB_SEARCH_BACKEND_OFFERS[entry.kind];
              const saved = savedIds.has(id);
              const entryDirty = !saved;
              // Two entries can share a kind (two SearXNG instances), so each
              // control names its entry by position as well as by vendor.
              const entryName = `${index + 1}. ${offer.label}`;
              return (
                <SettingsCompactRow
                  detail={
                    <div className="web-search-settings__detail">
                      {entry.address === undefined ? null : <p>Address: {entry.address}</p>}
                      {entry.kind === "searxng" ? <p>{SEARXNG_WARNING}</p> : null}
                      <label className="web-search-settings__statement">
                        <OctantCheckbox
                          checked={entry.statesZdr}
                          disabled={busy || !offer.zdr.offered}
                          onChange={() => updateEntry(id, { statesZdr: !entry.statesZdr })}
                        />
                        <span>This service keeps no record of my queries ({offer.zdr.terms})</span>
                      </label>
                      <label className="web-search-settings__statement">
                        <OctantCheckbox
                          checked={entry.statesEuProcessing}
                          disabled={busy || !offer.euProcessing.offered}
                          onChange={() =>
                            updateEntry(id, { statesEuProcessing: !entry.statesEuProcessing })
                          }
                        />
                        <span>
                          This service processes my queries only in the EU or UK (
                          {offer.euProcessing.terms})
                        </span>
                      </label>
                      <p className="web-search-settings__source">
                        Terms checked {offer.checkedOn} at {offer.source}
                      </p>
                      {offer.takesKey ? (
                        <div className="web-search-settings__key">
                          <OctantInput
                            aria-label={`${entryName} API key`}
                            autoComplete="off"
                            disabled={busy || entryDirty}
                            onChange={(event) => {
                              const value = event.currentTarget.value;
                              setKeys((current) => ({ ...current, [id]: value }));
                            }}
                            placeholder={entryDirty ? "Saving…" : "API key"}
                            type="password"
                            value={keys[id] ?? ""}
                          />
                          <OctantButton
                            disabled={busy || entryDirty || (keys[id] ?? "").trim() === ""}
                            onClick={() => void saveKey(entry, false)}
                            size="sm"
                            type="button"
                            variant="secondary"
                          >
                            Save key
                          </OctantButton>
                          <OctantButton
                            disabled={busy || entryDirty}
                            onClick={() => void saveKey(entry, true)}
                            size="sm"
                            type="button"
                            variant="ghost"
                          >
                            Remove key
                          </OctantButton>
                        </div>
                      ) : null}
                      <div className="web-search-settings__actions">
                        <OctantButton
                          aria-label={`Move ${entryName} up`}
                          disabled={busy || index === 0}
                          onClick={() => move(index, -1)}
                          size="sm"
                          type="button"
                          variant="ghost"
                        >
                          Move up
                        </OctantButton>
                        <OctantButton
                          aria-label={`Move ${entryName} down`}
                          disabled={busy || index === draft.backends.length - 1}
                          onClick={() => move(index, 1)}
                          size="sm"
                          type="button"
                          variant="ghost"
                        >
                          Move down
                        </OctantButton>
                        <OctantButton
                          aria-label={`Remove ${entryName}`}
                          disabled={busy}
                          onClick={() =>
                            replace({
                              ...draft,
                              backends: draft.backends.filter((other) => String(other.id) !== id),
                            })
                          }
                          size="sm"
                          type="button"
                          variant="ghost"
                        >
                          Remove
                        </OctantButton>
                      </div>
                    </div>
                  }
                  key={id}
                  label={entryName}
                  meta={<BackendState dirty={entryDirty} state={states.get(id)} />}
                  metaWraps
                >
                  <OctantSwitch
                    checked={entry.enabled}
                    disabled={busy}
                    label={`Use ${offer.label}`}
                    onCheckedChange={(enabled) => updateEntry(id, { enabled })}
                  />
                </SettingsCompactRow>
              );
            })
          )}
          {/* The row's sentence stays at two lines beside the form; what a
              SearXNG instance does with a query needs the card's width, so
              it is a line of the group under the row. */}
          <SettingRow
            description={
              addOffer.address === "never"
                ? `${addOffer.index}, with a key you add afterwards.`
                : addKind === "searxng"
                  ? "The address of your SearXNG service: HTTPS, or HTTP on this computer."
                  : `${addOffer.index}; give an address only if your agreement names an EU one.`
            }
            more={
              addOffer.address === "optional"
                ? `Without an address, queries go to ${addOffer.label}'s ordinary one. You add the key afterwards.`
                : undefined
            }
            focused={props.focusedSetting === "web-search-add"}
            htmlFor={`${ids}-kind`}
            label="Add a search service"
            scope="host"
            settingId="web-search-add"
          >
            {/* The service-address add form: the kind, its address when it
                has one, and Add on one line at the row's end, as every
                Settings add form is. */}
            <SettingsAddField
              error={
                addProblem === undefined ? undefined : (
                  <OctantFieldError id={addProblemId}>{addProblem.text}</OctantFieldError>
                )
              }
            >
              <OctantSelectField
                aria-label="Search service"
                className="settings-view__select window-no-drag"
                disabled={busy}
                id={`${ids}-kind`}
                onValueChange={(value) => {
                  setAddKind(value as WebSearchBackendKind);
                  // A reason about the last kind's address goes with it.
                  setAddProblem(undefined);
                }}
                options={KIND_ORDER.map((kind) => ({
                  id: kind,
                  label: WEB_SEARCH_BACKEND_OFFERS[kind].label,
                }))}
                value={addKind}
              />
              {takesAddress ? (
                <OctantInput
                  aria-describedby={addressInvalid ? addProblemId : undefined}
                  aria-invalid={addressInvalid}
                  aria-label="Service address"
                  className="settings-view__text-input"
                  disabled={busy}
                  onBlur={() => {
                    // Said when the person leaves a wrong address; an empty
                    // one stays quiet, since Add already waits for it.
                    if (addressProblem !== undefined) {
                      setAddProblem({ field: true, text: addressProblem });
                    }
                  }}
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    setAddAddress(value);
                    // A shown line follows the address and goes as soon as it
                    // is one the host takes.
                    if (addProblem === undefined) return;
                    const problem = webSearchAddressProblem(value);
                    setAddProblem(
                      problem === undefined ? undefined : { field: true, text: problem },
                    );
                  }}
                  placeholder="https://search.example"
                  type="url"
                  value={addAddress}
                />
              ) : null}
              <OctantButton
                disabled={
                  busy ||
                  draft.backends.length >= MAX_WEB_SEARCH_BACKENDS ||
                  (addOffer.address === "required" && addAddress.trim() === "")
                }
                onClick={() => void add()}
                size="sm"
                type="button"
                variant="secondary"
              >
                Add
              </OctantButton>
            </SettingsAddField>
          </SettingRow>
          {addKind === "searxng" ? <p className="setgroup-note">{SEARXNG_WARNING}</p> : null}
        </div>
        {message === undefined ? null : (
          <SettingsState kind={message.tone === "error" ? "error" : "success"}>
            {message.text}
          </SettingsState>
        )}
      </SettingsSection>
    </>
  );
}
