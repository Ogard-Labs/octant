/**
 * The waiting count on a browser tab's icon, standing in for the desktop
 * app's dock badge. Above zero it replaces the page's icons with one drawn
 * icon; at zero the page's own icons come back.
 */
const BADGE_ATTRIBUTE = "data-octant-tab-badge";
let original: ReadonlyArray<HTMLLinkElement> | undefined;
let shownCount = 0;

function iconLinks(): ReadonlyArray<HTMLLinkElement> {
  return Array.from(document.head.querySelectorAll<HTMLLinkElement>('link[rel~="icon"]'));
}

export function tabBadgeLabel(count: number): string {
  return count > 9 ? "9+" : String(count);
}

function drawBadge(count: number): string | undefined {
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 64;
  const context = canvas.getContext("2d");
  if (context === null) return undefined;
  // The theme's danger colour, as an unread badge reads; a canvas needs a
  // concrete colour, so a theme that names none falls back to plain red.
  const danger = getComputedStyle(document.documentElement)
    .getPropertyValue("--octant-danger-text")
    .trim();
  context.fillStyle = danger === "" ? "red" : danger;
  context.beginPath();
  context.arc(32, 32, 30, 0, Math.PI * 2);
  context.fill();
  context.fillStyle = "white";
  context.font = "bold 34px system-ui, sans-serif";
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(tabBadgeLabel(count), 32, 34);
  return canvas.toDataURL("image/png");
}

export function setBrowserTabBadge(count: number): void {
  if (typeof document === "undefined") return;
  try {
    const next = Math.max(0, Math.floor(count));
    if (next === shownCount) return;
    if (next === 0) {
      restore();
      return;
    }
    const image = drawBadge(next);
    if (image === undefined) return;
    if (original === undefined) {
      original = iconLinks().filter((link) => !link.hasAttribute(BADGE_ATTRIBUTE));
      for (const link of original) link.remove();
    }
    let badge = document.head.querySelector<HTMLLinkElement>(`link[${BADGE_ATTRIBUTE}]`);
    if (badge === null) {
      badge = document.createElement("link");
      badge.rel = "icon";
      badge.type = "image/png";
      badge.setAttribute(BADGE_ATTRIBUTE, "");
      document.head.append(badge);
    }
    badge.href = image;
    shownCount = next;
  } catch {
    // The count on the tab is a convenience; the Inbox still lists everything.
  }
}

function restore(): void {
  document.head.querySelector(`link[${BADGE_ATTRIBUTE}]`)?.remove();
  for (const link of original ?? []) document.head.append(link);
  original = undefined;
  shownCount = 0;
}
