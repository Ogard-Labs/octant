import type { ExtensionHomeWidgetDeclaration } from "@octant/contracts/extensions";
import { HOME_WIDGET_READ_DESCRIPTIONS, type HomeWidgetRead } from "@octant/contracts/home-widgets";

export interface HomeWidgetTrustEntry {
  readonly id: string;
  readonly displayName: string;
  readonly read: HomeWidgetRead;
}

/**
 * Extra disclosure for reads whose tile includes Octant's own interactive
 * controls, so a person sees what controls the widget's tile exposes before
 * trusting the plugin.
 */
export function homeWidgetControlsNote(read: HomeWidgetRead): string | undefined {
  switch (read) {
    case "waiting-requests":
      return "Shows Octant's Approve, Deny, and Answer controls on its tile.";
    case "local-servers":
      return "Shows Octant's Open and Stop controls on its tile.";
    case "handovers":
      return "Shows Octant's Continue control on its tile.";
    default:
      return undefined;
  }
}

/**
 * Plain-word disclosure of what one `home-widget` component reads, shown in
 * package inspection previews and installed cards before trusting a plugin.
 */
export function HomeWidgetReview(props: { readonly declaration: ExtensionHomeWidgetDeclaration }) {
  const { read } = props.declaration;
  const description = HOME_WIDGET_READ_DESCRIPTIONS[read];
  const controls = homeWidgetControlsNote(read);
  return (
    <div className="extensions-settings__instruction-review">
      <dl className="extensions-settings__compatibility" aria-label="Home widget review">
        <div>
          <dt>Home read</dt>
          <dd>{description.label}</dd>
        </div>
        <div>
          <dt>What it reads</dt>
          <dd>{description.summary}</dd>
        </div>
      </dl>
      <p className="extensions-settings__effective">
        Data-only Home widget. It runs no code and adds no requests or polling of its own.
        {controls === undefined ? "" : ` ${controls}`}
      </p>
    </div>
  );
}

/**
 * List of Home widgets a plugin contributes and each widget's declared read,
 * shown inside trust confirmation and Library review dialogs before trusting.
 */
export function HomeWidgetTrustList(props: {
  readonly widgets: ReadonlyArray<HomeWidgetTrustEntry>;
}) {
  return (
    <ul aria-label="Home widgets" className="library-detail__list">
      {props.widgets.map((widget) => {
        const description = HOME_WIDGET_READ_DESCRIPTIONS[widget.read];
        const controls = homeWidgetControlsNote(widget.read);
        return (
          <li key={widget.id}>
            <strong>{widget.displayName}</strong> — reads {description.label} ({description.summary}
            ).{controls === undefined ? "" : ` ${controls}`}
          </li>
        );
      })}
    </ul>
  );
}
