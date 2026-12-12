import { useState } from "react";
import {
  CONNECTOR_CATEGORY_LABEL,
  searchConnectorCatalog,
  type ConnectorCategory,
} from "@octant/domain";
import { SettingsSection } from "../settings/primitives";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";
import { Search } from "../ui/icons";
import type { LibraryItem } from "./libraryModel";
import { ConnectionStatus } from "./ServerConnections";

const HIDDEN_KEY = "octant.connectors.hidden";
const CATEGORIES: ReadonlyArray<ConnectorCategory> = ["popular", "developer-tools", "business"];

export interface ConnectorsViewProps {
  readonly items: ReadonlyArray<LibraryItem>;
  readonly disabled: boolean;
  readonly onOpenConnector: (item: LibraryItem) => void;
}

export function ConnectorsView(props: ConnectorsViewProps) {
  const [query, setQuery] = useState("");
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => readHidden());
  const [showHidden, setShowHidden] = useState(false);
  const matching = searchConnectorCatalog(query);
  const listed = showHidden ? matching : matching.filter((entry) => !hidden.has(entry.id));
  const hiddenCount = matching.length - matching.filter((entry) => !hidden.has(entry.id)).length;

  const hide = (id: string) => {
    const next = new Set(hidden);
    next.add(id);
    setHidden(next);
    writeHidden(next);
  };
  const showAll = () => {
    setHidden(new Set());
    writeHidden(new Set());
    setShowHidden(false);
  };

  return (
    <SettingsSection
      className="extensions-settings__section"
      description="Find a service to set up or manage."
      title="Connectors"
    >
      <div className="extensions-settings__body">
        <div className="extensions-settings__search">
          <Search aria-hidden="true" className="icon" size={16} />
          <OctantInput
            aria-label="Search connectors"
            className="extensions-settings__search-input"
            onChange={(event) => setQuery(event.currentTarget.value)}
            placeholder="Search connectors"
            value={query}
          />
          {hiddenCount > 0 || showHidden ? (
            <OctantButton
              onClick={() => (showHidden ? showAll() : setShowHidden(true))}
              size="sm"
              type="button"
              variant="ghost"
            >
              {showHidden ? "Show all again" : `Show hidden (${hiddenCount})`}
            </OctantButton>
          ) : null}
        </div>
        {CATEGORIES.map((category) => {
          const entries = listed.filter((entry) => entry.category === category);
          if (entries.length === 0) return null;
          return (
            <section aria-label={CONNECTOR_CATEGORY_LABEL[category]} key={category}>
              <h3 className="connectors__category">{CONNECTOR_CATEGORY_LABEL[category]}</h3>
              <ul className="connectors">
                {entries.map((entry) => {
                  const item = props.items.find((candidate) => candidate.connectorId === entry.id);
                  if (item === undefined) return null;
                  const isHidden = hidden.has(entry.id);
                  const action = item.packageRef === undefined ? "Connect" : "Manage";
                  return (
                    <li
                      className="connectors__row"
                      data-hidden={isHidden ? "true" : "false"}
                      key={entry.id}
                    >
                      <span className="connectors__text">
                        <span className="connectors__name">{item.name}</span>
                        <span className="connectors__detail">{item.summary}</span>
                        {item.connection === undefined ? null : (
                          <ConnectionStatus connection={item.connection} />
                        )}
                      </span>
                      <span className="connectors__actions">
                        <OctantButton
                          aria-label={`${action} ${item.name}`}
                          disabled={props.disabled}
                          onClick={() => props.onOpenConnector(item)}
                          size="sm"
                          type="button"
                          variant="outline"
                        >
                          {action}
                        </OctantButton>
                        {isHidden ? null : (
                          <OctantButton
                            aria-label={`Hide ${item.name}`}
                            onClick={() => hide(entry.id)}
                            size="sm"
                            type="button"
                            variant="ghost"
                          >
                            Hide
                          </OctantButton>
                        )}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
        {listed.length === 0 ? (
          <p className="extensions-settings__state" role="status">
            No connector matches.
          </p>
        ) : null}
      </div>
    </SettingsSection>
  );
}

function readHidden(): ReadonlySet<string> {
  try {
    const raw = globalThis.localStorage?.getItem(HIDDEN_KEY);
    const parsed: unknown = raw === null || raw === undefined ? [] : JSON.parse(raw);
    return new Set(
      Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [],
    );
  } catch {
    return new Set();
  }
}

function writeHidden(ids: ReadonlySet<string>): void {
  try {
    globalThis.localStorage?.setItem(HIDDEN_KEY, JSON.stringify([...ids]));
  } catch {
    // A browser that refuses storage simply forgets the hidden set.
  }
}
