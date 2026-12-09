import { MAX_HOME_CARDS } from "@octant/contracts/shell";
import type { HomeWidget } from "@octant/plugin-host/home-widgets";
import { octantHomeWidgets } from "@octant/plugin-host/octant-home-widgets";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useEnvironmentCardHost } from "../../shell/environmentCardHost";
import { IconButton } from "../../shell/IconButton";
import { ENVIRONMENT_CARD_WIDTH } from "../../shell/rightUtilityDockModel";
import { usePluginHomeWidgets } from "../../theme/pluginGrounds";
import { OctantButton } from "../../ui/base/OctantButton";
import { OctantInput } from "../../ui/base/OctantInput";
import { Search, X } from "../../ui/icons";
import { HEAD_GLYPHS } from "./HomeTile";
import "./home-arrange.css";

export interface HomeWidgetGalleryProps {
  /** The ids on the board, which the gallery names as on Home rather than offering again. */
  readonly placed: ReadonlySet<string>;
  /** The name a widget's tile shows. */
  readonly nameOf: (widget: HomeWidget) => string;
  readonly onAdd: (widget: HomeWidget) => void;
  /** Its Close, and Escape while focus is inside it. */
  readonly onClose: () => void;
}

/**
 * The widgets a person can put on Home, Octant's own and then those enabled
 * plugins offer, found by name. It floats where Environment does and, like
 * it, stays open until it is closed: adding a widget leaves it open for the
 * next one. A widget already on the board says so in place of Add.
 */
export function HomeWidgetGallery(props: HomeWidgetGalleryProps) {
  const host = useEnvironmentCardHost();
  const titleId = useId();
  const searchRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const octant = useMemo(() => octantHomeWidgets(), []);
  const plugins = usePluginHomeWidgets();
  useEffect(() => {
    searchRef.current?.focus({ preventScroll: true });
  }, []);
  const needle = query.trim().toLocaleLowerCase();
  const { nameOf } = props;
  const matches = (widget: HomeWidget) =>
    needle === "" ||
    [nameOf(widget), widget.section === "plugins" ? widget.pluginName : ""].some((text) =>
      text.toLocaleLowerCase().includes(needle),
    );
  const octantShown = octant.filter(matches);
  const pluginsShown = plugins.status === "read" ? plugins.widgets.filter(matches) : [];
  const full = props.placed.size >= MAX_HOME_CARDS;
  const section = (title: string, widgets: ReadonlyArray<HomeWidget>, sentence?: string) => (
    <GallerySection
      full={full}
      nameOf={nameOf}
      onAdd={props.onAdd}
      placed={props.placed}
      title={title}
      widgets={widgets}
      {...(sentence === undefined ? {} : { sentence })}
    />
  );
  const gallery = (
    <section
      aria-labelledby={titleId}
      className="home-gallery"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
        event.preventDefault();
        props.onClose();
      }}
      style={{ width: ENVIRONMENT_CARD_WIDTH }}
    >
      <header className="home-gallery__head">
        <h2 className="home-gallery__title" id={titleId}>
          Widgets
        </h2>
        <IconButton
          className="text-muted-foreground"
          icon={X}
          label="Close widgets"
          onClick={props.onClose}
          type="button"
        />
      </header>
      <div className="home-gallery__search">
        <Search aria-hidden="true" className="home-gallery__search-glyph" size={16} />
        <OctantInput
          aria-label="Search widgets"
          className="home-gallery__search-field"
          onChange={(event) => setQuery(event.currentTarget.value)}
          placeholder="Search widgets"
          ref={searchRef}
          type="search"
          value={query}
        />
      </div>
      <div className="home-gallery__body">
        {full ? (
          <p className="home-gallery__note">
            {`Home holds ${String(MAX_HOME_CARDS)} widgets. Remove one to add another.`}
          </p>
        ) : null}
        {needle === "" ? (
          <>
            {section("Octant", octantShown)}
            {section(
              "From plugins",
              pluginsShown,
              plugins.status === "unread"
                ? "Looking for plugins' widgets…"
                : "No plugin you have on offers a widget.",
            )}
          </>
        ) : octantShown.length + pluginsShown.length === 0 ? (
          <p className="home-gallery__note">{`No widget matches “${query.trim()}”.`}</p>
        ) : (
          <>
            {octantShown.length === 0 ? null : section("Octant", octantShown)}
            {pluginsShown.length === 0 ? null : section("From plugins", pluginsShown)}
          </>
        )}
      </div>
    </section>
  );
  return host === null ? gallery : createPortal(gallery, host);
}

function GallerySection(props: {
  readonly title: string;
  readonly widgets: ReadonlyArray<HomeWidget>;
  /** Said in place of the list when it has nothing in it. */
  readonly sentence?: string;
  readonly placed: ReadonlySet<string>;
  readonly full: boolean;
  readonly nameOf: (widget: HomeWidget) => string;
  readonly onAdd: (widget: HomeWidget) => void;
}) {
  const titleId = useId();
  return (
    <div className="home-gallery__section">
      <h3 className="home-gallery__section-title" id={titleId}>
        {props.title}
      </h3>
      {props.widgets.length === 0 ? (
        <p className="home-gallery__note">{props.sentence}</p>
      ) : (
        <ul aria-labelledby={titleId} className="home-gallery__list">
          {props.widgets.map((widget) => {
            const Glyph = HEAD_GLYPHS[widget.declaration.glyph];
            const name = props.nameOf(widget);
            return (
              <li className="home-gallery__row" key={widget.id}>
                <Glyph aria-hidden="true" className="home-gallery__glyph" size={16} />
                <span className="home-gallery__name">{name}</span>
                {widget.section === "plugins" ? (
                  <span className="home-gallery__plugin">{widget.pluginName}</span>
                ) : null}
                {props.placed.has(widget.id) ? (
                  <span className="home-gallery__placed">On Home</span>
                ) : (
                  <OctantButton
                    aria-label={`Add ${name}`}
                    className="home-gallery__add"
                    disabled={props.full}
                    onClick={() => props.onAdd(widget)}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    Add
                  </OctantButton>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
