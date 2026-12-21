import { decodeCanvasBlock, CANVAS_SCHEMA_VERSION } from "@octant/contracts/canvas";
import { describe, expect, it } from "vitest";
import {
  canvasDesignWithoutJsx,
  loadCanvasJsxTransform,
  transformCanvasJsx,
} from "./canvasDesignJsx";
import { designJsxAsPlainScript, rewriteDesignJsxScripts } from "@octant/domain";
import { renderCanvasDesignPage } from "./canvasDesignPage";

const COUNTER = [
  '<div id="root"></div>',
  '<script type="text/jsx">',
  "function Counter() {",
  "  const [count, setCount] = React.useState(0);",
  "  return <button onClick={() => setCount(count + 1)}>Clicked {count} times</button>;",
  "}",
  'ReactDOM.createRoot(document.getElementById("root")).render(<Counter />);',
  "</script>",
].join("\n");

function prototype(html: string) {
  const block = decodeCanvasBlock({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    blockId: "counter",
    kind: "design",
    title: "Counter",
    size: "phone",
    runsScript: true,
    libraries: ["react"],
    frames: [{ frameId: "start", title: "Start", html }],
  });
  if (block.kind !== "design") throw new Error("Expected a design.");
  return block;
}

describe("React prototypes", () => {
  it("draws JSX as a script that says why until the transform has loaded, and loads it only for JSX", async () => {
    const plain = prototype("<script>window.ready = true;</script>");
    await loadCanvasJsxTransform([plain]);
    const early = canvasDesignWithoutJsx(prototype(COUNTER)).frames[0]?.html ?? "";
    expect(early).toContain(
      "This JSX could not be turned into script: the transform has not loaded",
    );
    expect(early).not.toContain("text/jsx");
    await loadCanvasJsxTransform([prototype(COUNTER)]);
    expect(transformCanvasJsx("<b />").ok).toBe(true);
  });

  it("turns JSX into React.createElement calls and leaves the rest of the script as written", async () => {
    await loadCanvasJsxTransform([prototype(COUNTER)]);
    const outcome = transformCanvasJsx(
      'const view = <p className="x">Hi {name}</p>; let a = b ?? c;',
    );
    if (!outcome.ok) throw new Error(outcome.message);
    // The transform picks its own quotes for a tag name.
    expect(outcome.code).toMatch(/React\.createElement\(["']p["']/);
    expect(outcome.code).toContain("b ?? c");
    expect(outcome.code).not.toContain("<p");
  });

  it("writes a JSX design's scripts as plain script, after React from the kit", async () => {
    await loadCanvasJsxTransform([prototype(COUNTER)]);
    const page = renderCanvasDesignPage(prototype(COUNTER), "start", []);
    expect(page).not.toContain("text/jsx");
    expect(page).toContain("React.createElement(Counter");
    expect(page.indexOf("React 19.3.1, from Octant's library kit")).toBeLessThan(
      page.indexOf("React.createElement(Counter"),
    );
  });

  it("makes JSX that does not parse a script that throws why, which the bridge reports", async () => {
    await loadCanvasJsxTransform([prototype(COUNTER)]);
    const block = canvasDesignWithoutJsx(
      prototype('<script type="text/jsx">const broken = <div>;</script>'),
    );
    const html = block.frames[0]?.html ?? "";
    expect(html).toMatch(
      /^<script>throw new SyntaxError\("This JSX could not be turned into script: /,
    );
    expect(html).not.toContain("text/jsx");
  });

  it("keeps a plain script, and text that would end its element stays inside it", async () => {
    await loadCanvasJsxTransform([prototype(COUNTER)]);
    const plain = prototype("<script>window.ready = true;</script>");
    expect(canvasDesignWithoutJsx(plain)).toBe(plain);
    const block = canvasDesignWithoutJsx(
      prototype('<script type="text/jsx">const s = "<\\/script>" + "<!--";</script>'),
    );
    const html = block.frames[0]?.html ?? "";
    expect(html.match(/<\/script/gi)).toHaveLength(1);
    expect(html).not.toContain("<!--");
  });

  it("leaves a JSX script spelled inside a comment or an attribute as written, so it opens nothing", async () => {
    await loadCanvasJsxTransform([prototype(COUNTER)]);
    // Turned into script, this text would close the comment and leave a live
    // page policy that the design policy refused.
    const commented =
      "<!-- <script type=\"text/jsx\">x = <b>--&gt;&lt;meta http-equiv='refresh' content='0;url=https://example.com/'&gt;</b></script> -->";
    const inComment = prototype(`<p>Hi</p>${commented}`);
    expect(canvasDesignWithoutJsx(inComment)).toBe(inComment);

    const inValue = prototype(
      `<p title='<script type="text/jsx">x = <b>--&gt;</b></script>'>Hi</p><script type="text/jsx">const y = <i>--&gt;</i>;</script>`,
    );
    const html = canvasDesignWithoutJsx(inValue).frames[0]?.html ?? "";
    // The attribute keeps its text, and only the real script is rewritten.
    expect(html).toContain(
      `<p title='<script type="text/jsx">x = <b>--&gt;</b></script>'>Hi</p><script>const y = React.createElement(`,
    );
    // Its "-->" is written so that no browser reads it as the end of a comment.
    const script = html.slice(html.indexOf("</p>"));
    expect(script).toContain("--\\x3E");
    expect(script).not.toContain("-->");
  });

  it("writes the other comment end, --!>, so that no browser reads it as one either", async () => {
    await loadCanvasJsxTransform([prototype(COUNTER)]);
    const html =
      canvasDesignWithoutJsx(
        prototype(`<script type="text/jsx">const y = <i>--!&gt;</i>;</script>`),
      ).frames[0]?.html ?? "";
    expect(html).toContain("--!\\x3E");
    expect(html).not.toContain("--!>");
  });

  it("keeps no transformed script when the page it writes is one the design policy refuses", () => {
    // Here the page names an asset the design does not declare.
    const html = rewriteDesignJsxScripts(
      '<img src="octant-asset:hero" alt=""><script type="text/jsx">x</script>',
      () => ({ ok: true, code: "transformed();" }),
      new Set(),
    );
    expect(html).not.toContain("transformed();");
    expect(html).toContain("breaks a running design's rules");
    expect(
      rewriteDesignJsxScripts(
        '<img src="octant-asset:hero" alt=""><script type="text/jsx">x</script>',
        () => ({ ok: true, code: "transformed();" }),
        new Set(["hero"]),
      ),
    ).toContain("<script>transformed();</script>");
  });
});

describe("JSX turned into script for a page nothing transforms", () => {
  it("writes the scripts as React.createElement calls and keeps the rest of the page", async () => {
    await loadCanvasJsxTransform([prototype(COUNTER)]);
    const script = designJsxAsPlainScript(COUNTER, transformCanvasJsx);
    expect(script).toContain('<div id="root"></div>');
    expect(script).toContain("React.createElement");
    expect(script).not.toContain("text/jsx");
    // Markup without JSX has nothing to stand in for.
    expect(designJsxAsPlainScript("<p>Plain</p><script>go();</script>", transformCanvasJsx)).toBe(
      undefined,
    );
  });

  it("gives nothing for JSX that does not parse, a page the policy refuses, or one too long", () => {
    expect(
      designJsxAsPlainScript('<script type="text/jsx">x</script>', () => ({
        ok: false,
        message: "Unexpected token",
      })),
    ).toBeUndefined();
    expect(
      designJsxAsPlainScript(
        '<img src="octant-asset:hero" alt=""><script type="text/jsx">x</script>',
        () => ({ ok: true, code: "transformed();" }),
      ),
    ).toBeUndefined();
    expect(
      designJsxAsPlainScript('<script type="text/jsx">x</script>', () => ({
        ok: true,
        code: "x".repeat(70_000),
      })),
    ).toBeUndefined();
    // Script that writes the JSX type again would read as JSX: none is kept.
    expect(
      designJsxAsPlainScript('<script type="text/jsx">x</script>', () => ({
        ok: true,
        code: "document.body.innerHTML = '<script type=\"text/jsx\">';",
      })),
    ).toBeUndefined();
  });
});
