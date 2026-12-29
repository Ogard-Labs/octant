import { strict as assert } from "node:assert";
import type { CanvasDesignBlock } from "@octant/contracts";
import { CANVAS_DESIGN_BRIDGE_CHANNEL } from "@octant/contracts/canvas";
import { chromium } from "playwright-core";
import { canvasDesignPageHeaders, renderCanvasDesignPage } from "./canvasDesignPage";

/** Open the saved page with the same sandbox and response policy as a running visual. */
export async function exerciseSavedSlider(block: CanvasDesignBlock, executablePath: string) {
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    const context = await browser.newContext({ serviceWorkers: "block" });
    context.setDefaultTimeout(5_000);
    const parent = "https://octant.invalid/thread";
    const visual = "https://octant.invalid/visual";
    const externalRequests: string[] = [];
    const page = renderCanvasDesignPage(block, "page", []);
    await context.route("**/*", (route) => {
      const url = route.request().url();
      if (url === parent)
        return route.fulfill({
          contentType: "text/html",
          body: '<button id="stop" type="button">Stop</button><iframe id="visual" style="width:100%;border:0" height="640" sandbox="allow-scripts" src="/visual"></iframe><script>document.querySelector("#stop").onclick = () => document.querySelector("#visual")?.remove();</script>',
        });
      if (url === visual)
        return route.fulfill({
          headers: canvasDesignPageHeaders("text/html; charset=utf-8"),
          body: page,
        });
      externalRequests.push(url);
      return route.abort();
    });
    for (const width of [390, 728]) {
      const tab = await context.newPage();
      await tab.setViewportSize({ width, height: 720 });
      await tab.emulateMedia({ colorScheme: width === 390 ? "dark" : "light" });
      await tab.goto(parent);
      const visualFrame = tab.frameLocator("iframe");
      const slider = visualFrame.locator('input[type="range"]').first();
      await slider.waitFor({ state: "visible" });
      const before = await visualFrame.locator("body").innerText();
      const start = await slider.inputValue();
      await slider.press("Home");
      if ((await slider.inputValue()) === start) await slider.press("End");
      assert.ok((await slider.inputValue()) !== start, "The saved slider did not move");
      const frame = tab.frame({ url: visual });
      assert.ok(frame);
      await frame.waitForFunction((original) => document.body.innerText !== original, before);
      const chosen = await slider.inputValue();
      const editedText = await visualFrame.locator("body").innerText();
      const scheme = width === 390 ? "light" : "dark";
      await tab.evaluate(
        (message) => document.querySelector("iframe")?.contentWindow?.postMessage(message, "*"),
        {
          channel: CANVAS_DESIGN_BRIDGE_CHANNEL,
          type: "theme",
          scheme,
          tokens: [["--oct-fg", "rebeccapurple"]],
        },
      );
      await frame.waitForFunction(
        (next) =>
          document.documentElement.style.colorScheme === next &&
          document.documentElement.style.getPropertyValue("--oct-fg") === "rebeccapurple",
        scheme,
      );
      assert.equal(await slider.inputValue(), chosen, "Switching theme reset the slider");
      // Resizing the active viewport between narrow and wide must keep the edited value.
      const alternateWidth = width === 390 ? 728 : 390;
      await tab.setViewportSize({ width: alternateWidth, height: 720 });
      assert.equal(await slider.inputValue(), chosen, "Resizing the viewport reset the slider");
      assert.equal(
        await visualFrame.locator("body").innerText(),
        editedText,
        "Resizing the viewport reset the rendered output",
      );
      // Stopping removes the running frame and ends interaction cleanly.
      await tab.click("#stop");
      await tab.waitForFunction(() => document.querySelector("iframe") === null);
      assert.equal(tab.frame({ url: visual }), null, "Stopped visual frame stayed attached");
      await tab.close();
    }
    assert.deepEqual(externalRequests, [], "Offline visual made unexpected external requests");
  } finally {
    await browser.close();
  }
}
