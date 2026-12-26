import type { SiteOpening } from "../sites/openSite";

/** A small page standing in for a dev server's, since a sample workspace has no computer to load it from. */
const SAMPLE_PAGE = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Field notes</title>
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; font: 16px/1.5 -apple-system, system-ui, sans-serif; color: #1f2328; background: #fbfaf7; }
  header { padding: 28px 20px 12px; }
  h1 { margin: 0; font-size: 28px; letter-spacing: -0.02em; }
  p { margin: 6px 0 0; color: #5b6168; }
  ul { list-style: none; margin: 12px 0 0; padding: 0 20px 24px; display: grid; gap: 12px; }
  li { padding: 16px; border-radius: 14px; background: #fff; border: 1px solid #e7e3da; }
  strong { display: block; }
  button { margin: 0 20px 32px; padding: 12px 18px; border: 0; border-radius: 12px; font: inherit; font-weight: 600; color: #fff; background: #2f6f57; }
  @media (prefers-color-scheme: dark) {
    body { color: #eceae4; background: #16181a; }
    p { color: #a3a8ad; }
    li { background: #1f2225; border-color: #2d3135; }
  }
</style>
<header><h1>Field notes</h1><p>Three walks saved this week.</p></header>
<ul>
  <li><strong>Harbour loop</strong>6.2 km, light rain</li>
  <li><strong>North ridge</strong>11.4 km, clear</li>
  <li><strong>Old mill path</strong>3.8 km, fog until ten</li>
</ul>
<button type="button" onclick="this.textContent = 'Walk added'">Add a walk</button>
</html>`;

/** Opens the sample page in place of a site; nothing listens and nothing is sent. */
export async function openSampleSite(serverPort: number): Promise<SiteOpening> {
  return {
    status: "opened",
    site: {
      serverPort,
      pageOrigin: "about:blank",
      entryUrl: () => "about:blank",
      sample: SAMPLE_PAGE,
      close: () => undefined,
    },
  };
}
