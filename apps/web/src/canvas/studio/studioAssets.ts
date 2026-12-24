import type { MiniatureSection } from "../CanvasMiniature";

/**
 * What the Assets panel inserts. Page sections are written with the frame
 * kit's section classes and tokens alone, so they take the design's look;
 * icons are the app's own drawings as inline SVG, which a static frame may
 * hold. Nothing here loads anything or runs script.
 */
export interface StudioSectionPattern {
  readonly id: MiniatureSection;
  readonly label: string;
  readonly html: string;
}

export const STUDIO_SECTION_PATTERNS: ReadonlyArray<StudioSectionPattern> = [
  {
    id: "hero",
    label: "Hero",
    html: '<section class="oct-section oct-hero"><h1 class="oct-hero__title">One clear promise</h1><p class="oct-lede">One sentence on who it is for and what changes for them.</p><div class="oct-hero__actions"><span class="oct-button oct-button--primary">Get started</span><span class="oct-button">See how it works</span></div></section>',
  },
  {
    id: "features",
    label: "Feature grid",
    html: '<section class="oct-section"><div class="oct-features"><div class="oct-feature"><h3 class="oct-feature__title">Fast</h3><p>What it does, in a line.</p></div><div class="oct-feature"><h3 class="oct-feature__title">Clear</h3><p>What it does, in a line.</p></div><div class="oct-feature"><h3 class="oct-feature__title">Yours</h3><p>What it does, in a line.</p></div></div></section>',
  },
  {
    id: "testimonial",
    label: "Testimonial",
    html: '<section class="oct-section"><figure class="oct-testimonial"><blockquote>“A sentence a real customer said about what changed.”</blockquote><figcaption>Name, role at company</figcaption></figure></section>',
  },
  {
    id: "pricing",
    label: "Pricing",
    html: '<section class="oct-section"><div class="oct-pricing"><div class="oct-plan"><h3>Starter</h3><div class="oct-plan__price">Free</div><p>For trying it out.</p></div><div class="oct-plan oct-plan--featured"><h3>Team</h3><div class="oct-plan__price">$12</div><p>Per person, per month.</p></div><div class="oct-plan"><h3>Company</h3><div class="oct-plan__price">Talk to us</div><p>For larger rollouts.</p></div></div></section>',
  },
  {
    id: "faq",
    label: "Questions",
    html: '<section class="oct-section"><div class="oct-faq"><details><summary>A question people ask first?</summary><p>A short, direct answer.</p></details><details><summary>A second question?</summary><p>A short, direct answer.</p></details></div></section>',
  },
  {
    id: "footer",
    label: "Footer",
    html: '<footer class="oct-site-footer"><span>© Company</span><span>Privacy · Terms · Contact</span></footer>',
  },
];

/** The size an inserted icon is drawn at in the frame. */
export const STUDIO_ICON_SIZE = 32;

const PATH_ATTRIBUTES_KEPT = new Set(["d", "fill-rule", "clip-rule"]);

/**
 * An icon the app draws, as inline SVG markup for a frame: its paths only,
 * drawn in the frame's current colour at a fixed size. Anything the drawing
 * carries beyond paths (a class, a title, a handler) is left behind.
 */
export function studioIconMarkup(svg: Element, label: string): string | undefined {
  if (svg.tagName.toLowerCase() !== "svg") return undefined;
  const viewBox = svg.getAttribute("viewBox");
  if (viewBox === null || !/^[\d.\s-]+$/.test(viewBox)) return undefined;
  const paths: string[] = [];
  for (const path of Array.from(svg.querySelectorAll("path"))) {
    const attributes: string[] = [];
    for (const attribute of Array.from(path.attributes)) {
      const name = attribute.name.toLowerCase();
      if (!PATH_ATTRIBUTES_KEPT.has(name)) continue;
      if (name === "d" && !/^[MmLlHhVvCcSsQqTtAaZz\d.,\s-]+$/.test(attribute.value)) {
        return undefined;
      }
      if (name !== "d" && !/^(?:evenodd|nonzero)$/.test(attribute.value)) continue;
      attributes.push(`${name}="${attribute.value}"`);
    }
    if (attributes.some((attribute) => attribute.startsWith("d="))) {
      paths.push(`<path ${attributes.join(" ")}/>`);
    }
  }
  if (paths.length === 0) return undefined;
  const name = label.replace(/[<>&"]/g, "");
  return `<svg viewBox="${viewBox}" width="${String(STUDIO_ICON_SIZE)}" height="${String(STUDIO_ICON_SIZE)}" fill="currentColor" role="img" aria-label="${name}">${paths.join("")}</svg>`;
}
