import { decodeBrowserPageScriptNativeCommand } from "@octant/contracts/browser-page-script";
import {
  BROWSER_EDITABLE_WORLD_NAME,
  observeBrowserEditableTarget,
} from "./browserEditableObservation";
import { observeBrowserSelectPopup } from "./browserSelectObservation";
import {
  decodeHumanBrowserRequest,
  type HumanBrowserResult,
} from "@octant/contracts/browser-presentation";
import { readBrowserEditableTarget } from "./browserEditableTarget";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import {
  BROWSER_RECORDING_ENCODER_PAGE,
  BROWSER_RECORDING_ENCODER_URL,
  captureBrowserFeedbackPoint,
  pickReadsAddress,
  type BrowserFeedbackCapturePort,
} from "@octant/host-runtime";
import { chromium, type Browser, type CDPSession, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  BrowserTargetStaleError,
  createBrowserSurfaceHost,
  type BrowserSurfaceViewPort,
} from "./browserSurfaceHost";
import type { SurfaceProtocolListener } from "./browserSurfaceFrames";

/**
 * The desktop Browser's agent actions against a real Chromium page. Electron
 * is not here, so each view is a Playwright page standing in for a
 * WebContentsView: script runs in the page, and the debugger is the page's own
 * DevTools protocol session. Skipped where no Chromium is installed.
 */

const chrome = [
  process.env.OCTANT_BROWSER_EXECUTABLE,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
].find((candidate) => candidate !== undefined && existsSync(candidate));

/** Scripts the React fixture loads from two addresses, as a dev server serves them. */
const scripts: Record<string, string> = {
  "/react-runtime.js": [
    "window.stackHookCalls = 0;",
    // Formats as V8 does by default, and counts each call.
    'Error.prepareStackTrace = (error, frames) => { window.stackHookCalls += 1; return [String(error), ...frames.map((frame) => "    at " + frame.toString())].join("\\n"); };',
    'window.jsxDEV = function jsxDEV() { return new Error("react-stack"); };',
  ].join("\n"),
  "/src/Checkout.js": [
    "function CheckoutButton() {}",
    "const owner = { tag: 0, type: CheckoutButton };",
    "const stack = window.jsxDEV();",
    'document.getElementById("react-buy").__reactFiber$k3x9 = { tag: 5, _debugOwner: owner, _debugStack: stack };',
  ].join("\n"),
};

const pages: Record<string, string> = {
  "/pick-frame-same": `<!doctype html><title>Same-site frame</title><iframe title="Shop" src="/pick-frame-child" style="position:absolute;left:50px;top:50px;width:300px;height:200px;border:0"></iframe>`,
  "/pick-frame-other": `<!doctype html><title>Other-site frame</title><iframe title="Shop" src="{{other}}/pick-frame-child?token=fixture-private-token" style="position:absolute;left:50px;top:50px;width:300px;height:200px;border:0"></iframe>`,
  "/pick-frame-child": `<!doctype html><title>Shop</title><button id="frame-buy" style="position:absolute;left:20px;top:20px;width:100px;height:40px">Buy</button>`,
  "/pick-frame-signin": `<!doctype html><title>Sign-in frame</title><button id="top-help" style="position:absolute;left:20px;top:20px;width:100px;height:40px">Help</button><iframe title="Sign in" src="{{other}}/pick-frame-login" style="position:absolute;left:200px;top:20px;width:300px;height:200px;border:0"></iframe>`,
  "/pick-frame-login": `<!doctype html><title>Sign in</title><form><input name="user" value="fixture-private-user"><input type="password" name="password" value="fixture-private-password"><button>Sign in</button></form>`,
  // Development fields set by hand, as Vue 3, Svelte 5 and Svelte 4 leave them
  // on a node: Svelte 5 defines a non-enumerable field with a 1-based line,
  // Svelte 4 assigns one with a 0-based line and a `char` offset. A getter
  // counts any call: the picker lists properties and calls none.
  "/feedback-component": `<!doctype html><title>Component page</title><button id="vue-save" style="position:absolute;left:100px;top:100px;width:120px;height:50px">Save</button><span id="svelte-label" style="position:absolute;left:300px;top:100px;width:120px;height:50px;display:block">Label</span><span id="svelte4-label" style="position:absolute;left:500px;top:100px;width:120px;height:50px;display:block">Old label</span><script>window.getterCalls = 0;const type = { __name: "SaveButton", __file: "http://127.0.0.1:5173/src/components/SaveButton.vue?t=1" };Object.defineProperty(type, "name", { get() { window.getterCalls += 1; return "Trap"; } });Object.defineProperty(document.getElementById("vue-save"), "__vueParentComponent", { value: { uid: 1, type } });Object.defineProperty(document.getElementById("svelte-label"), "__svelte_meta", { value: { parent: null, loc: { file: "src/routes/+page.svelte", line: 14, column: 2 }, component: null }, enumerable: false, writable: true, configurable: true });document.getElementById("svelte4-label").__svelte_meta = { loc: { file: "src/Btn.svelte", line: 2, column: 2, char: 31 } };</script>`,
  // React 19 leaves a fiber whose creation stack is an Error; its first frame
  // lies in React's own script and the next in the component's file. The page
  // counts each time its stack hook formats a stack.
  "/feedback-react": `<!doctype html><title>React page</title><button id="react-buy" style="position:absolute;left:100px;top:100px;width:120px;height:50px">Buy</button><script src="/react-runtime.js"></script><script src="/src/Checkout.js?t=17"></script>`,
  "/feedback-rich": `<!doctype html><title>Feedback editable overflow</title><button id="feedback-save" style="position:absolute;left:100px;top:100px;width:120px;height:50px;margin:8px">Save changes</button><div contenteditable="true" style="position:absolute;left:500px;top:0;width:0;height:0"><span style="position:fixed;left:210px;top:130px">fixture-private-text</span></div>`,
  "/feedback-open": `<!doctype html><title>Feedback open overflow</title><button id="feedback-save" style="position:absolute;left:100px;top:100px;width:120px;height:50px;margin:8px">Save changes</button><div id="shadow-host" style="position:absolute;left:500px;top:0;width:0;height:0"></div><script>document.getElementById('shadow-host').attachShadow({mode:'open'}).innerHTML='<input type="text" value="fixture-private-token" style="position:fixed;left:210px;top:130px;width:30px;height:10px">';</script>`,
  "/feedback-closed": `<!doctype html><title>Feedback closed root</title><div id="feedback-container" style="position:absolute;left:100px;top:100px;width:120px;height:50px"></div><script>document.getElementById('feedback-container').attachShadow({mode:'closed'}).innerHTML='<input type="text" value="fixture-private-token">';</script>`,
  "/feedback": `<!doctype html><title>Feedback page</title><main><button id="feedback-save" style="position:absolute;left:100px;top:100px;width:120px;height:50px;color:rgb(10,20,30);margin:8px">Save changes</button></main>`,
  "/feedback-frame": `<!doctype html><title>Opaque feedback region</title><div id="feedback-container" style="position:absolute;left:10px;top:10px;width:300px;height:150px;background:white">Panel<iframe title="Opaque child" src="{{other}}/controls" style="position:absolute;left:80px;top:40px;width:160px;height:80px"></iframe></div>`,

  "/ime-editors": `<input id="a" value="private-fixture"><textarea id="b"></textarea><input id="password" type="password" value="fixture-password"><div id="custom" contenteditable="true">fixture</div><input id="readonly" readonly><script>for(const type of ['focusin','focusout'])window.addEventListener(type,event=>event.stopImmediatePropagation(),true)</script>`,
  "/login": `<!doctype html><title>Sign in</title>
    <h1>Sign in</h1>
    <label for="user">Email</label><input id="user" value="ada@example.com">
    <label for="pass">Password</label><input id="pass" type="password" value="hunter2">
    <button>Continue</button>`,
  "/controls": `<!doctype html><title>Controls</title>
    <nav id="menu" onmouseenter="document.getElementById('item').hidden = false">Menu
      <a id="item" href="/form" hidden>Open settings</a></nav>
    <label for="size">Size</label>
    <select id="size" onchange="document.title = 'Size ' + this.value">
      <option value="s">Small</option><option value="l">Large</option>
    </select>
    <div id="card" style="width:60px;height:30px" onpointerdown="window.dragging = true">Card</div>
    <div id="done" style="width:60px;height:30px;margin-top:40px" onpointerup="if (window.dragging) document.title = 'Dropped card'">Done</div>
    <form onsubmit="event.preventDefault(); document.title = 'Submitted'"><input id="keys" aria-label="Keys" onkeydown="if (event.ctrlKey) document.title = 'Chord ' + event.key"></form>
    <input id="file" type="file" onchange="document.title = 'Attached ' + this.files[0].name + ' ' + this.files[0].size">`,
  "/popups": `<!doctype html><title>Popups</title>
    <select id="size" aria-label="Size" style="width:160px" oninput="window.inputs = (window.inputs ?? 0) + 1" onchange="document.title = 'Size ' + this.value">
      <option value="s">Small</option><optgroup label="Big"><option value="l">Large</option><option value="x" disabled>Huge</option></optgroup>
    </select>
    <button id="hello" style="display:block;margin-top:40px;width:120px;height:30px" onclick="alert('Hello from the page'); document.title = 'Greeted'">Hello</button>
    <button id="tick" style="display:block;margin-top:20px;width:120px;height:30px" onclick="setTimeout(() => alert('Tick'), 50)">Tick</button>
    <button id="mark" style="display:block;margin-top:20px;width:120px;height:30px" onclick="document.title = 'Marked'">Mark</button>`,
  "/framed-file": `<!doctype html><title>Framed file</title>
    <iframe id="near" title="Near" src="/inner-file" width="400" height="80"></iframe>
    <iframe id="far" title="Far" src="{{other}}/inner-file" width="400" height="80"></iframe>`,
  "/inner-file": `<!doctype html><input id="pick" type="file" style="width:300px;height:40px" onchange="document.title = 'Picked ' + this.files[0].name">`,
  "/fields": `<!doctype html><title>Fields</title>
    <input id="mail" type="email" value="ada@example.com" style="display:block;padding:4px;border:2px solid">
    <input id="count" type="number" value="4242" style="display:block">
    <input id="secret" type="password" value="hunter2-secret" style="display:block">
    <input id="when" type="date" style="display:block">
    <div id="rich" contenteditable="true" style="width:300px;font:16px/20px sans-serif">first line<br>second line<br>third line</div>`,
  "/framed-fields": `<!doctype html><title>Framed fields</title>
    <iframe id="near" title="Near" src="/inner-fields" width="400" height="220" style="position:absolute;left:30px;top:40px;border:0"></iframe>
    <iframe id="far" title="Far" src="{{other}}/inner-fields" width="400" height="220" style="position:absolute;left:30px;top:300px;border:0"></iframe>`,
  "/inner-fields": `<!doctype html><title>Inner fields</title>
    <input id="mail" type="email" style="position:absolute;left:10px;top:20px;height:20px;padding:0;border:0">
    <input id="name" style="position:absolute;left:10px;top:60px">
    <div id="rich" contenteditable="true" style="position:absolute;left:10px;top:100px;width:200px;font:16px/20px sans-serif">one<br>two</div>
    <select id="size" style="position:absolute;left:10px;top:160px;width:120px" onchange="document.title = 'Size ' + this.value"><option value="s">Small</option><option value="l">Large</option></select>
    <button id="hello" style="position:absolute;left:200px;top:160px;width:100px;height:24px" onclick="alert('Hello from a frame'); document.title = 'Greeted'">Hello</button>`,
  "/accessible": `<!doctype html><title>Accessible</title>
    <h1>Fixture heading</h1>
    <nav aria-label="Primary"><a id="more" href="/form">Read more</a></nav>
    <label for="mail">Email</label><input id="mail" value="ada@example.com">
    <label for="secret">Password</label><input id="secret" type="password" value="hunter2-secret">
    <button id="save" style="display:block;width:120px;height:30px" onclick="document.title = 'Saved ' + document.getElementById('mail').value">Save</button>
    <input id="level" type="range" aria-label="Level" min="0" max="10" value="4">
    <div role="status" id="news"></div>
    <iframe id="near" title="Near" src="/inner-accessible" width="300" height="80" style="border:0"></iframe>
    <iframe id="far" title="Far" src="{{other}}/inner-accessible" width="300" height="80" style="border:0"></iframe>`,
  "/inner-accessible": `<!doctype html><title>Inner</title><button id="inner" style="width:100px;height:30px" onclick="parent.postMessage('inner', '*'); document.title = 'Inner pressed'">Inner button</button>`,
  "/greets": `<!doctype html><title>Greeting</title><script>alert("Welcome"); document.title = "Greeted";</script>`,
  "/slow": `<!doctype html><title>Slow</title>
    <button id="go" onclick="setTimeout(() => { const p = document.createElement('p'); p.textContent = 'Saved at last'; document.body.append(p); document.getElementById('go').disabled = true; }, 400)">Go</button>
    <button id="later" onclick="setTimeout(() => { document.title = 'Settled'; }, 150)">Later</button>
    <button id="late" onclick="setTimeout(() => alert('late news'), 800)">Late</button>
    <button id="ask" onclick="const ok = confirm('Delete everything?'); alert(ok ? 'deleted' : 'kept'); document.title = ok ? 'Deleted' : 'Kept'">Ask</button>
    <p>Width <span id="width"></span></p>
    <script>const show = () => { document.getElementById('width').textContent = String(innerWidth); }; show(); addEventListener('resize', show);</script>`,
  "/device": `<!doctype html><title>Device</title><meta name="viewport" content="width=device-width, initial-scale=1">
    <button id="tap" style="width:120px;height:48px">Tap</button>
    <p id="log"></p>
    <script>
      const log = (what) => { document.getElementById('log').textContent += what + ' '; };
      addEventListener('touchstart', () => log('touchstart'));
      document.getElementById('tap').addEventListener('click', () => log('click'));
    </script>`,
  "/html-drag": `<!doctype html><title>Drag</title>
    <div id="card" draggable="true" style="width:60px;height:30px" ondragstart="event.dataTransfer.setData('text', 'card')">Card</div>
    <div id="done" style="width:60px;height:30px;margin-top:40px" ondragover="event.preventDefault()" ondrop="event.preventDefault(); document.title = 'Dropped ' + event.dataTransfer.getData('text')">Done</div>`,
  "/downloads": `<!doctype html><title>Downloads</title>
    <a id="report" href="/dl/report.pdf">Report</a>
    <a id="program" href="/dl/notes.txt">Notes</a>`,
  "/framed": `<!doctype html><title>Framed</title>
    <iframe title="Search" src="/inner"></iframe>
    <iframe title="Elsewhere" src="{{other}}/remote" width="600" height="300" style="transform: scale(0.5); transform-origin: 0 0"></iframe>
    <shadow-card id="card"></shadow-card>
    <script>
      document.getElementById("card").attachShadow({ mode: "open" }).innerHTML = '<p><button>One</button></p><button onclick="document.title = \\'Shadow saved\\'">Shadow save</button><div><button id="deep" onclick="document.title = \\'Deep saved\\'">Deep save</button></div>';
      addEventListener("message", (event) => { document.title = String(event.data); });
    </script>`,
  "/inner": `<!doctype html><title>Inner</title>
    <label for="q">Query</label><input id="q">
    <button onclick="top.document.title = 'Found ' + document.getElementById('q').value">Find</button>`,
  "/remote": `<!doctype html><title>Remote</title>
    <label for="r">Remote query</label><input id="r">
    <button style="margin-left: 300px" onclick="parent.postMessage('Remote ' + document.getElementById('r').value, '*')">Remote find</button>`,
  "/framed-login": `<!doctype html><title>Framed sign-in</title>
    <label for="mail">Email</label><input id="mail" value="ada@example.com">
    <iframe title="Sign-in" src="{{other}}/remote-login"></iframe>`,
  "/remote-login": `<!doctype html><title>Remote sign-in</title>
    <label for="code">Password</label><input id="code" type="password" value="hunter2">`,
  "/audit": `<!doctype html><html><head><title>Audit</title>
    <style>.faint { color: #aaaaaa; background: #ffffff } .hero { background: linear-gradient(#000, #333); color: #fff }</style></head>
    <body><h1>Shop</h1><h3>Deals</h3>
    <img id="bare" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='40' height='40'/%3E">
    <img alt="" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='40' height='40'/%3E">
    <button id="icon"><svg aria-hidden="true" width="20" height="20"></svg></button>
    <button><img alt="Search" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='40' height='40'/%3E"></button>
    <button aria-label="Close">×</button>
    <button id="ghost"><span hidden>Save</span><span style="display:none">Save</span></button>
    <button id="muted"><span aria-hidden="true">Mute</span></button>
    <div inert><h2>Inactive panel</h2><h5>Skipped level</h5><button id="asleep"></button><a href="/form"></a><input></div>
    <span id="draft-label" hidden>Save draft</span><button aria-labelledby="draft-label"></button>
    <p>See <a id="empty" href="/form"></a> and our <a href="/form">deals</a> today.</p>
    <input id="unlabelled"><label for="mail">Email</label><input id="mail"><input placeholder="Search">
    <p class="faint">Faint words</p><p>Plain words</p><div class="hero">Over a gradient</div>
    <div style="opacity:0.1"><p style="color:#000;background:#fff">Ghost words</p></div>
    <div aria-hidden="true"><a href="/form">Hidden link</a><a href="/form" tabindex="-1">Skipped</a></div>
    <span id="hint">Hint</span><span id="hint">Again</span><input aria-describedby="hint" aria-label="Code">
    <div><button id="tiny-a" style="width:16px;height:16px;padding:0;border:0">A</button><button id="tiny-b" style="width:16px;height:16px;padding:0;border:0;margin-left:2px">B</button></div>
    <iframe title="Ad" srcdoc="<p>Ad</p>"></iframe></body></html>`,
  // Typed text in a rich editor, and text a shadow root's slot draws over its own backdrop.
  "/audit-private": `<!doctype html><html lang="en"><title>Private</title><body style="background:#fff">
    <h1>Notes</h1><div contenteditable aria-label="Password"><span style="color:#999;background:#fff">secret</span><h3>Typed heading</h3><span id="typed">typed name</span></div>
    <div aria-hidden="true"><a href="/form" aria-labelledby="typed">Hidden link</a></div>
    <slot-card id="dark"><span style="color:#555">Slotted words</span></slot-card>
    <slot-card id="faded"><span style="color:#000">Faded words</span></slot-card>
    <script>
      document.getElementById("dark").attachShadow({ mode: "open" }).innerHTML = '<div style="background:#000"><slot></slot></div>';
      document.getElementById("faded").attachShadow({ mode: "open" }).innerHTML = '<div style="opacity:0.5"><slot></slot></div>';
    </script></body></html>`,
  // A shadow root that draws its host's heading before its own, and its host's text over its backdrop.
  "/audit-slots": `<!doctype html><html lang="en"><title>Slots</title><body style="background:#fff">
    <h1>Shop</h1>
    <slot-panel id="panel"><h2>Summary</h2></slot-panel>
    <slot-card id="words">Host words</slot-card>
    <script>
      document.getElementById("panel").attachShadow({ mode: "open" }).innerHTML = '<slot></slot><h3>Details</h3>';
      document.getElementById("words").attachShadow({ mode: "open" }).innerHTML = '<div style="background:#000;color:#555"><slot></slot></div>';
    </script></body></html>`,
  // More touch targets than any one slice, with the only crowded pair last.
  "/audit-targets": `<!doctype html><html lang="en"><title>Targets</title><body>
    <div style="display:flex;flex-wrap:wrap;gap:8px">${'<button style="width:32px;height:32px">x</button>'.repeat(1_100)}</div>
    <div><button id="late-a" style="width:16px;height:16px;padding:0;border:0">A</button><button id="late-b" style="width:16px;height:16px;padding:0;border:0;margin-left:2px">B</button></div></body></html>`,
  // Every native control the audit names, named and unnamed, to hold against the browser's own names.
  "/audit-names": `<!doctype html><html lang="en"><title>Names</title><body>
    <input data-control id="sub" type="submit"><input data-control id="sube" type="submit" value=""><input data-control id="subs" type="submit" value=" ">
    <input data-control id="res" type="reset"><input data-control id="rese" type="reset" value="">
    <input data-control id="btn" type="button"><input data-control id="btnt" type="button" title="Tip">
    <button data-control id="b"></button><label for="bl">Labelled</label><button data-control id="bl"></button><button data-control id="bt" title="Tip"></button>
    <details><summary data-control id="sum"></summary>More</details><details><summary data-control id="sumt">Open</summary>More</details>
    <input data-control id="img" type="image" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='20' height='20'/%3E">
    <input data-control id="imgv" type="image" value="Go" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='20' height='20'/%3E">
    <img data-control id="im" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='20' height='20'/%3E">
    <img data-control id="imt" title="Tip" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='20' height='20'/%3E">
    <input data-control id="file" type="file"><label>Upload <input data-control id="filel" type="file"></label>
    <select data-control id="sel"><option>One</option></select><select data-control id="selp" placeholder="Pick"><option>One</option></select><select data-control id="selt" title="Tip"><option>One</option></select>
    <textarea data-control id="ta"></textarea><textarea data-control id="tap" placeholder="Write"></textarea>
    <input data-control id="txt"><input data-control id="txtp" placeholder="Search"><input data-control id="txtt" title="Tip">
    <input data-control id="lb" aria-labelledby="missing"><input data-control id="al" aria-label="  "><input data-control id="chk" type="checkbox">
    <a data-control id="a" href="/form"></a><a data-control id="at" href="/form" title="Tip"></a></body></html>`,
  // Text over backgrounds the browser does not paint, and over ones it paints in ways a colour cannot say.
  "/audit-paint": `<!doctype html><html lang="en"><head><title>Paint</title>
    <style>.overlay::before { content: ""; position: absolute; inset: 0; background: #000; z-index: -1 }</style></head>
    <body style="background:#fff">
    <p style="color:#000;background:#fff"><span style="display:contents;background:#000">Readable contents</span></p>
    <div style="visibility:hidden;background:#000"><p style="visibility:visible;color:#000">Readable visible</p></div>
    <p style="color:#fff;background:linear-gradient(#000, #000)">Gradient</p>
    <p style="color:transparent;background:#fff;background-clip:text;-webkit-background-clip:text">Clipped</p>
    <p class="overlay" style="position:relative;color:#fff">Pseudo backdrop</p>
    <div style="backdrop-filter:invert(1)"><p style="color:#eee">Backdrop filtered</p></div>
    <div style="-webkit-mask-image:linear-gradient(#000, transparent);mask-image:linear-gradient(#000, transparent)"><p style="color:#000">Masked</p></div>
    <p style="mix-blend-mode:difference;color:#fff">Blended</p>
    <p style="filter:invert(1);color:#fff">Filtered</p></body></html>`,
  // More elements than the audit reads, with a referenced duplicate id past the end.
  "/audit-large": `<!doctype html><html lang="en"><title>Large</title><body>
    ${"<div></div>".repeat(6_100)}
    <span id="far">Far</span><span id="far">Again</span><input aria-describedby="far" aria-label="Late"></body></html>`,
  "/perf": `<!doctype html><html lang="en"><title>Perf</title>
    <div id="above"></div>
    <h1 style="font-size:64px">Fast enough</h1>
    <img src="/pixel.svg?token=s3cret" width="300" height="200" alt="Pixel">
    <script>
      // A layout shift is only recorded for content moving from where a painted
      // frame showed it. On a loaded runner the first frame was not yet painted
      // 100ms after load, so the move recorded no shift; wait for the paint entry.
      addEventListener("load", () => new PerformanceObserver((_, observer) => {
        observer.disconnect();
        document.getElementById("above").style.height = "120px";
        const start = performance.now(); while (performance.now() - start < 150) {}
      }).observe({ type: "paint", buffered: true }));
    </script></html>`,
  "/red": `<!doctype html><title>Red</title><style>html, body { margin: 0; height: 100%; background: rgb(220, 30, 30); }</style><p>Approved</p>`,
  "/blue": `<!doctype html><title>Blue</title><style>html, body { margin: 0; height: 100%; background: rgb(30, 30, 220); }</style><p>Elsewhere</p>`,
  "/form": `<!doctype html><title>Form</title>
    <label>Name <input id="name"></label>
    <button id="save" onclick="document.title = 'Saved ' + document.getElementById('name').value">Save</button>
    <button onclick="document.getElementById('save').textContent = 'Store'">Rename save</button>`,
};

const PDF_BYTES = Buffer.from("%PDF-1.4\n1 0 obj << >> endobj\n%%EOF\n");
const ELF_BYTES = Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0]);
const attachments: Record<string, { readonly name: string; readonly body: Buffer }> = {
  "/dl/report.pdf": { name: "report.pdf", body: PDF_BYTES },
  "/dl/notes.txt": { name: "notes.txt", body: ELF_BYTES },
};

let server: Server;
let origin = "";
let browser: Browser | undefined;

// The first launch of an installed Chrome measured about 4 s on an idle Mac
// (later ones under 1 s) and a loaded hosted runner takes several times that,
// so the hook gets Playwright's own 30 s launch limit plus the server start,
// not the 10 s default.
beforeAll(async () => {
  server = createServer((request, response) => {
    const path = new URL(request.url ?? "/", "http://localhost").pathname;
    const attachment = attachments[path];
    if (attachment !== undefined) {
      response.writeHead(200, {
        "content-type": "application/octet-stream",
        "content-disposition": `attachment; filename="${attachment.name}"`,
      });
      response.end(attachment.body);
      return;
    }
    const script = scripts[path];
    if (script !== undefined) {
      response.writeHead(200, { "content-type": "text/javascript" });
      response.end(script);
      return;
    }
    if (path === "/pixel.svg") {
      response.writeHead(200, { "content-type": "image/svg+xml" });
      response.end(
        "<svg xmlns='http://www.w3.org/2000/svg' width='300' height='200'><rect width='300' height='200'/></svg>",
      );
      return;
    }
    // A frame on the server's other name is on another site, in its own process.
    const other = `http://localhost:${String((server.address() as AddressInfo).port)}`;
    if (path === "/away") {
      response.writeHead(302, { location: `${other}/blue` });
      response.end();
      return;
    }
    const body = pages[path];
    response.writeHead(body === undefined ? 404 : 200, { "content-type": "text/html" });
    response.end(body?.replaceAll("{{other}}", other) ?? "missing");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  // Electron keeps each site in its own process; Playwright turns that off
  // unless asked, and a frame on another site would then share the page's.
  if (chrome !== undefined) {
    browser = await chromium.launch({
      executablePath: chrome,
      args: ["--site-per-process", "--window-size=1600,1200"],
    });
  }
}, 45_000);

// Closing Chromium on a loaded hosted macOS runner took past the 10 s default
// (a merge-queue run timed this hook out on a tree that had just passed), as
// launching it does, so the teardown has the launch's limit. Connections the
// closed browser left open would hold `server.close` until their keep-alive
// ran out, so they are closed with it.
afterAll(async () => {
  await browser?.close();
  await new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections();
  });
}, 45_000);

/** A WebContentsView port backed by one real page. */
/** The protocol events the host listens for, from the page and from each frame target. */
const FORWARDED_EVENTS = [
  "Page.javascriptDialogOpening",
  "Page.javascriptDialogClosed",
  "Page.fileChooserOpened",
  "Runtime.executionContextCreated",
  "Runtime.executionContextDestroyed",
  "Runtime.executionContextsCleared",
] as const;

const OBSERVERS = `globalThis.octantBrowserEditable = (${observeBrowserEditableTarget.toString()})();
globalThis.octantBrowserSelect = (${observeBrowserSelectPopup.toString()})();`;

/** The observers in a world of the preload's name, from document start in every frame of a session. */
async function installBridge(session: CDPSession) {
  await session.send("Page.enable");
  await session.send("Page.addScriptToEvaluateOnNewDocument", {
    source: OBSERVERS,
    worldName: BROWSER_EDITABLE_WORLD_NAME,
    runImmediately: true,
  });
}

async function pageView(options: { readonly bridge?: boolean } = {}): Promise<{
  view: BrowserSurfaceViewPort;
  page: Page;
  /** Plays the person's key into the page, as Electron's input event does. */
  personKey: () => void;
  personPoint: (x: number, y: number) => void;
  /** Emits an event of the view's own (Electron's `did-navigate`, say) to the host. */
  contentsEvent: (event: string, ...args: ReadonlyArray<unknown>) => void;
}> {
  if (browser === undefined) throw new Error("No Chromium.");
  // An Electron view has no color scheme of its own: it follows the machine.
  const page = await (await browser.newContext({ colorScheme: null })).newPage();
  let title = "";
  let session: CDPSession | undefined;
  let attached = false;
  const inputListeners = new Set<(event: unknown, input: unknown) => void>();
  // The view emits none of its own events here; a test that needs one says so.
  const contentsListeners = new Map<string, Array<(...args: ReadonlyArray<unknown>) => void>>();
  const mouseListeners = new Set<(event: unknown, input: unknown) => void>();
  const messageListeners = new Set<
    (event: unknown, method: string, params: unknown, sessionId?: string) => void
  >();
  // Frames on another site, each with its own protocol session, as Electron's
  // debugger announces them once the host asks to attach to them.
  const frameSessions = new Map<string, CDPSession>();
  // Each debugger attachment is announced its frames afresh.
  let announced = new WeakSet<object>();
  let autoAttaching = false;
  const announce = async (frame: ReturnType<Page["mainFrame"]>) => {
    if (frame === page.mainFrame() || announced.has(frame)) return;
    // Only a frame in its own process has a session of its own.
    const child = await page
      .context()
      .newCDPSession(frame)
      .catch(() => undefined);
    if (child === undefined || announced.has(frame)) return;
    announced.add(frame);
    // Electron's preload names the observer's world in every frame; here the
    // frame's own session installs the observers into a world of that name.
    if (options.bridge === true) await installBridge(await page.context().newCDPSession(frame));
    const { targetInfo } = await child.send("Target.getTargetInfo");
    const id = `frame-${String(frameSessions.size + 1)}`;
    frameSessions.set(id, child);
    for (const method of FORWARDED_EVENTS)
      child.on(method, (params) => {
        for (const listener of messageListeners) listener({}, method, params, id);
      });
    for (const listener of messageListeners) {
      listener({}, "Target.attachedToTarget", { sessionId: id, targetInfo }, undefined);
    }
  };
  page.on("framenavigated", (frame) => {
    if (autoAttaching) void announce(frame);
  });
  if (options.bridge === true) await installBridge(await page.context().newCDPSession(page));
  // Electron applies a device change synchronously; this stand-in finishes it
  // before the page is next read, which is the same order of events.
  let deviceChange: Promise<void> = Promise.resolve();
  let deviceSessionOpened: Promise<CDPSession> | undefined;
  const deviceSession = () => {
    deviceSessionOpened ??= page.context().newCDPSession(page);
    return deviceSessionOpened;
  };
  let opening: Promise<CDPSession> | undefined;
  const openSession = async (): Promise<CDPSession> => {
    if (session !== undefined) return session;
    // Electron's debugger is one attachment: two commands sent together share it.
    if (opening !== undefined) return opening;
    opening = page.context().newCDPSession(page);
    const opened = await opening.finally(() => {
      opening = undefined;
    });
    for (const method of [...FORWARDED_EVENTS, "Page.screencastFrame"] as const)
      opened.on(method, (params) => {
        for (const listener of messageListeners) listener({}, method, params);
      });
    session = opened;
    return opened;
  };
  // Electron answers no dialog by itself here; leave each one to the host's
  // protocol session, as the app's own view would.
  page.on("dialog", () => undefined);
  const webContentsId = Math.floor(Math.random() * 1_000_000);
  let willDownload:
    | ((event: { preventDefault?: () => void }, item: unknown, contents: { id: number }) => void)
    | undefined;
  // Electron's session reports a download as an item the host gives a save
  // path; here the page's own download is the item, and the real bytes are
  // copied to that path once it finishes.
  page.on("download", (download) => {
    let prevented = false;
    const item = Object.assign(new EventEmitter(), {
      savePath: undefined as string | undefined,
      getFilename: () => download.suggestedFilename(),
      getTotalBytes: () => 0,
      getReceivedBytes: () => 0,
      setSavePath(path: string) {
        item.savePath = path;
      },
      cancel: () => void download.cancel(),
    });
    willDownload?.({ preventDefault: () => (prevented = true) }, item, { id: webContentsId });
    if (prevented || item.savePath === undefined) {
      void download.cancel();
      return;
    }
    const target = item.savePath;
    void download
      .saveAs(target)
      .then(() => item.emit("done", {}, "completed"))
      .catch(() => item.emit("done", {}, "interrupted"));
  });
  const refreshTitle = async () => {
    title = await page.evaluate(() => document.title).catch(() => title);
  };
  const view: BrowserSurfaceViewPort = {
    setBounds: () => undefined,
    setVisible: () => undefined,
    webContents: {
      id: webContentsId,
      capturePage: async () => {
        const bytes = await page.screenshot({ type: "jpeg", quality: 50 });
        return { isEmpty: () => false, toJPEG: () => bytes };
      },
      close: () => void page.close(),
      debugger: {
        attach: () => {
          attached = true;
        },
        detach: () => {
          attached = false;
          announced = new WeakSet();
          autoAttaching = false;
          void session?.detach().catch(() => undefined);
          session = undefined;
        },
        isAttached: () => attached,
        sendCommand: async (method, parameters, sessionId) => {
          if (sessionId !== undefined) {
            const child = frameSessions.get(sessionId);
            if (child === undefined) throw new Error("No such frame session.");
            return child.send(method as "Runtime.evaluate", parameters as never);
          }
          if (method === "Target.setAutoAttach") {
            // Chromium announces every frame on another site, at any depth,
            // and each one that appears later; frames already announced are
            // not announced again.
            autoAttaching = true;
            for (const frame of page.frames()) await announce(frame);
            return {};
          }
          const answer = await (
            await openSession()
          ).send(method as "Runtime.evaluate", parameters as never);
          await refreshTitle();
          return answer;
        },
        on: (_event, listener) => void messageListeners.add(listener),
        removeListener: (_event, listener) => void messageListeners.delete(listener),
      },
      // Electron's device emulation lives in the view, not in the debugger
      // session, so it has a session of its own that the host's debugger
      // attach and detach never touch.
      enableDeviceEmulation: (parameters) => {
        deviceChange = (async () => {
          await (
            await deviceSession()
          ).send("Emulation.setDeviceMetricsOverride", {
            width: parameters.viewSize.width,
            height: parameters.viewSize.height,
            deviceScaleFactor: parameters.deviceScaleFactor,
            mobile: parameters.screenPosition === "mobile",
          });
        })();
      },
      disableDeviceEmulation: () => {
        deviceChange = (async () => {
          await (await deviceSession()).send("Emulation.clearDeviceMetricsOverride");
          // Playwright sends nothing for a size it already holds.
          await page.setViewportSize({ width: 1280, height: 721 });
          await page.setViewportSize({ width: 1280, height: 720 });
        })();
      },
      executeJavaScriptInIsolatedWorld: async (_world, scripts) => {
        await deviceChange;
        const answer = await page.evaluate(scripts[0]?.code ?? "undefined");
        await refreshTitle();
        return answer;
      },
      getTitle: () => title,
      getURL: () => (page.url() === "about:blank" ? "" : page.url()),
      isDestroyed: () => page.isClosed(),
      isLoading: () => false,
      loadURL: async (url) => {
        await page.goto(url);
        await refreshTitle();
      },
      mainFrame: {
        get framesInSubtree() {
          return page.frames().map((frame) => ({
            executeJavaScript: async (code: string) => {
              await deviceChange;
              return frame.evaluate(code);
            },
          }));
        },
      },
      navigationHistory: {
        canGoBack: () => false,
        canGoForward: () => false,
        goBack: () => undefined,
        goForward: () => undefined,
      },
      on: (event: string, listener: (event: unknown, input: unknown) => void) => {
        if (event === "before-input-event") inputListeners.add(listener);
        if (event === "before-mouse-event") mouseListeners.add(listener);
        const listeners = contentsListeners.get(event) ?? [];
        listeners.push(listener as (...args: ReadonlyArray<unknown>) => void);
        contentsListeners.set(event, listeners);
      },
      reload: () => undefined,
      session: {
        on: (_event: string, listener: never) => {
          willDownload = listener;
        },
        setDevicePermissionHandler: () => undefined,
        setDisplayMediaRequestHandler: () => undefined,
        setPermissionCheckHandler: () => undefined,
        setPermissionRequestHandler: () => undefined,
      },
      setWindowOpenHandler: () => undefined,
      stop: () => undefined,
    },
  };
  return {
    view,
    page,
    personPoint: (x, y) => {
      for (const type of ["mouseDown", "mouseUp"])
        for (const listener of mouseListeners)
          listener({ preventDefault: () => undefined }, { type, button: "left", x, y });
    },
    personKey: () => {
      for (const listener of inputListeners) {
        listener({ preventDefault: () => undefined }, { type: "keyDown", key: "a" });
      }
    },
    contentsEvent: (event, ...args) => {
      for (const listener of contentsListeners.get(event) ?? []) listener(...args);
    },
  };
}

async function surface(
  path: string,
  views = 1,
  profile?: { readonly kind: "personal" },
  downloadRoot?: string,
) {
  const pool = await Promise.all(Array.from({ length: views }, () => pageView()));
  const page = pool[0]?.page;
  const view = pool[0]?.view;
  if (page === undefined || view === undefined) throw new Error("No page.");
  let next = 0;
  const encoded: string[] = [];
  // A test may hold the encoder back, so a recording stays starting meanwhile.
  let encoderHeld: Promise<void> | undefined;
  let encoderAsked = false;
  const host = createBrowserSurfaceHost({
    ...(downloadRoot === undefined ? {} : { downloadRoot }),
    openRecordingEncoder: async () => {
      encoderAsked = true;
      await encoderHeld;
      return recordingEncoder(encoded);
    },
    createView: () => {
      const created = pool[next]?.view;
      next += 1;
      if (created === undefined) throw new Error("No page left for another tab.");
      return created;
    },
  });
  const contextId = crypto.randomUUID();
  const owner = { windowId: "window-a", threadId: crypto.randomUUID() };
  await host.createContext({
    contextId,
    owner,
    policy: {
      profileMode: "isolated",
      allowedOrigins: [origin],
      credentialFieldProtection: true,
      maxConcurrentTabs: 4,
      sessionTimeoutMs: 300_000,
      ...(profile === undefined ? {} : { profile }),
    },
  });
  const opened = await host.act(contextId, {
    kind: "navigate",
    target: `${origin}${path}`,
  });
  return {
    host,
    contextId,
    page,
    opened,
    view,
    personKey: pool[0]?.personKey ?? (() => undefined),
    personPoint: pool[0]?.personPoint ?? (() => undefined),
    contentsEvent: pool[0]?.contentsEvent ?? (() => undefined),
    owner,
    encoded,
    holdEncoder: () => {
      let release = () => undefined as void;
      encoderHeld = new Promise<void>((resolve) => {
        release = resolve;
      });
      return { asked: () => encoderAsked, release };
    },
  };
}

/**
 * The recording encoder's blank page, opened as the desktop opens it: a page
 * of its own with no network but its one address. Each frame handed to the
 * encoder is added to `encoded`, so a test can look at what the video holds.
 */
async function recordingEncoder(encoded: string[]) {
  if (browser === undefined) return undefined;
  const context = await browser.newContext({ offline: true });
  await context.route("**/*", (route) =>
    route.request().url() === BROWSER_RECORDING_ENCODER_URL
      ? route.fulfill({
          status: 200,
          contentType: "text/html",
          body: BROWSER_RECORDING_ENCODER_PAGE,
        })
      : route.abort(),
  );
  const page = await context.newPage();
  await page.goto(BROWSER_RECORDING_ENCODER_URL);
  const session = await context.newCDPSession(page);
  return {
    protocol: {
      send: async (method: string, parameters?: Record<string, unknown>) => {
        const call = parameters as
          | {
              readonly functionDeclaration?: unknown;
              readonly arguments?: ReadonlyArray<{ readonly value?: unknown }>;
            }
          | undefined;
        const image = call?.arguments?.[0]?.value;
        if (
          String(call?.functionDeclaration).includes("this.encode(") &&
          typeof image === "string"
        ) {
          encoded.push(image);
        }
        return session.send(method as "Runtime.evaluate", parameters as never);
      },
    },
    close: () => void context.close().catch(() => undefined),
  };
}

/**
 * Pass the page's first screencast frame to the host and withhold every later
 * one, so the test, not the page's painting, decides which frames the host
 * sees. `looked` counts the frames the host has finished with (acknowledged).
 * `holdFirstFrame` keeps the first frame back until `release`, then hands it
 * to the listeners still registered, as a page slow to paint would.
 */
function onlyTheFirstFrame(
  view: BrowserSurfaceViewPort,
  options: { readonly holdFirstFrame?: boolean } = {},
): {
  readonly looked: () => number;
  readonly screencastStarted: () => boolean;
  readonly release: () => void;
} {
  const port = view.webContents.debugger;
  const { on, removeListener, sendCommand } = port;
  const gated = new Map<SurfaceProtocolListener, SurfaceProtocolListener>();
  // Every listener hears each message, so the gate holds back later frames,
  // not later calls: an action's dialog guard hears the first frame too.
  let first: unknown;
  let looked = 0;
  let started = false;
  let held = options.holdFirstFrame === true;
  const waiting: Array<() => void> = [];
  port.on = (event, listener) => {
    const gate: SurfaceProtocolListener = (sent, method, params, sessionId) => {
      if (method === "Page.screencastFrame") {
        first ??= params;
        if (params !== first) return;
        if (held) {
          waiting.push(() => {
            if (gated.get(listener) === gate) listener(sent, method, params, sessionId);
          });
          return;
        }
      }
      listener(sent, method, params, sessionId);
    };
    gated.set(listener, gate);
    on?.(event, gate);
  };
  port.removeListener = (event, listener) => {
    removeListener?.(event, gated.get(listener) ?? listener);
    gated.delete(listener);
  };
  port.sendCommand = async (method, parameters, sessionId) => {
    const answer = await sendCommand(method, parameters, sessionId);
    if (method === "Page.screencastFrameAck") looked += 1;
    if (method === "Page.startScreencast") started = true;
    return answer;
  };
  return {
    looked: () => looked,
    screencastStarted: () => started,
    release: () => {
      held = false;
      for (const deliver of waiting.splice(0)) deliver();
    },
  };
}

/**
 * Tell the host a main-page load started, or was redirected, as Electron does
 * before the new page commits; this stand-in view emits none by itself.
 */
function mainNavigation(
  contentsEvent: (event: string, ...args: ReadonlyArray<unknown>) => void,
  event: "did-start-navigation" | "did-redirect-navigation",
  url: string,
): void {
  contentsEvent(event, { url, isMainFrame: true, isSameDocument: false }, url, false, true);
}

/** How many screencast frames the host has finished with (acknowledged). */
function framesLooked(view: BrowserSurfaceViewPort): () => number {
  const port = view.webContents.debugger;
  const { sendCommand } = port;
  let looked = 0;
  port.sendCommand = async (method, parameters, sessionId) => {
    const answer = await sendCommand(method, parameters, sessionId);
    if (method === "Page.screencastFrameAck") looked += 1;
    return answer;
  };
  return () => looked;
}

/**
 * Hold back the screencast frames that arrive while `hold` is on, and hand
 * them to the listeners still registered on `release`, as frames the page
 * sent before a navigation but the host heard of only after it would arrive.
 */
function heldFrames(view: BrowserSurfaceViewPort): {
  readonly hold: () => void;
  readonly held: () => number;
  readonly release: () => void;
} {
  const port = view.webContents.debugger;
  const { on, removeListener } = port;
  const gated = new Map<SurfaceProtocolListener, SurfaceProtocolListener>();
  let holding = false;
  const waiting: Array<() => void> = [];
  port.on = (event, listener) => {
    const gate: SurfaceProtocolListener = (sent, method, params, sessionId) => {
      if (method === "Page.screencastFrame" && holding) {
        waiting.push(() => {
          if (gated.get(listener) === gate) listener(sent, method, params, sessionId);
        });
        return;
      }
      listener(sent, method, params, sessionId);
    };
    gated.set(listener, gate);
    on?.(event, gate);
  };
  port.removeListener = (event, listener) => {
    removeListener?.(event, gated.get(listener) ?? listener);
    gated.delete(listener);
  };
  return {
    hold: () => {
      holding = true;
    },
    held: () => waiting.length,
    release: () => {
      holding = false;
      for (const deliver of waiting.splice(0)) deliver();
    },
  };
}

/**
 * One host with two threads' contexts in the same window, each on its own real
 * page, the way two threads of a Project work at once. Views are handed out in
 * the order contexts and tabs ask for them.
 */
async function twoThreads(firstPath: string, secondPath: string) {
  const pool = await Promise.all(Array.from({ length: 4 }, () => pageView()));
  let next = 0;
  const host = createBrowserSurfaceHost({
    createView: () => {
      const created = pool[next]?.view;
      next += 1;
      if (created === undefined) throw new Error("No page left for another tab.");
      return created;
    },
  });
  const policy = {
    profileMode: "isolated" as const,
    allowedOrigins: [origin],
    credentialFieldProtection: true as const,
    maxConcurrentTabs: 4,
    sessionTimeoutMs: 300_000,
  };
  const firstOwner = { windowId: "window-a", threadId: crypto.randomUUID() };
  const secondOwner = { windowId: "window-a", threadId: crypto.randomUUID() };
  const first = crypto.randomUUID();
  const second = crypto.randomUUID();
  await host.createContext({ contextId: first, owner: firstOwner, policy });
  await host.createContext({ contextId: second, owner: secondOwner, policy });
  await host.act(first, { kind: "navigate", target: `${origin}${firstPath}` });
  await host.act(second, {
    kind: "navigate",
    target: `${origin}${secondPath}`,
  });
  const close = () => Promise.all(pool.map((entry) => entry.page.close()));
  const firstPage = pool[0]?.page;
  if (firstPage === undefined) throw new Error("No page.");
  return { host, first, second, firstOwner, secondOwner, firstPage, close };
}

/** The colour of each encoded frame's top-left pixel, decoded by the Browser. */
async function frameCorners(
  images: ReadonlyArray<string>,
): Promise<ReadonlyArray<readonly [number, number, number]>> {
  if (browser === undefined) throw new Error("No Browser.");
  const page = await browser.newPage();
  try {
    return await page.evaluate(async (frames) => {
      const corners: Array<readonly [number, number, number]> = [];
      for (const frame of frames) {
        const bytes = Uint8Array.from(atob(frame), (character) => character.charCodeAt(0));
        const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/jpeg" }));
        const canvas = new OffscreenCanvas(1, 1);
        const context = canvas.getContext("2d");
        context?.drawImage(bitmap, 0, 0);
        const [red = 0, green = 0, blue = 0] = context?.getImageData(0, 0, 1, 1).data ?? [];
        corners.push([red, green, blue]);
      }
      return corners;
    }, images);
  } finally {
    await page.close();
  }
}

function entry(
  refs: ReadonlyArray<{ readonly ref: string; readonly name: string }> | undefined,
  name: string,
) {
  const found = refs?.find((ref) => ref.name === name);
  if (found === undefined) throw new Error(`No ref named ${name}.`);
  return found as {
    readonly ref: string;
    readonly selector: string;
    readonly role: string;
    readonly name: string;
  };
}

/**
 * A real page in Stable's hidden window for a native client, attached to a
 * human presentation whose presses arrive as trusted Chromium input.
 */
async function presentedPage(path: string) {
  const { view, page } = await pageView({ bridge: true });
  let receive:
    | ((image: { getSize(): { width: number; height: number }; toJPEG(): Uint8Array }) => void)
    | undefined;
  await page.addInitScript(OBSERVERS);
  await page.goto(origin + path);
  let pointer: Promise<void> = Promise.resolve();
  const host = createBrowserSurfaceHost({
    isEmbeddedOwner: () => true,
    isOwnerWindowAvailable: () => true,
    createView: () => ({
      ...view,
      human: {
        visible: () => undefined,
        bounds: () => undefined,
        // No native view here: a text control's caret is a fixed stand-in,
        // while email, number and rich editors give their own from the page.
        caret: () => ({ x: 4, y: 4, width: 0, height: 18 }),
        frames: (listener) => {
          receive = listener;
          return () => undefined;
        },
        // The person's press arrives as trusted Chromium input, as
        // Electron's sendInputEvent delivers it.
        input: (input) => {
          if (input.type === "mouseDown")
            pointer = pointer
              .then(() => page.mouse.move(input.x, input.y))
              .then(() => page.mouse.down());
          // A release that opens a page dialog settles only once it is answered.
          if (input.type === "mouseUp") pointer = pointer.then(() => void page.mouse.up());
        },
      },
    }),
  });
  const contextId = crypto.randomUUID();
  const threadId = crypto.randomUUID();
  await host.createContext({
    contextId,
    owner: { windowId: "window-a", threadId },
    policy: {
      profileMode: "isolated",
      allowedOrigins: [origin],
      credentialFieldProtection: true,
      maxConcurrentTabs: 2,
      sessionTimeoutMs: 300_000,
    },
  });
  const attached = await host.humanPresentation(
    decodeHumanBrowserRequest({ contextId, threadId, kind: "attach" }),
    "window-a",
  );
  if (attached.status !== "attached") throw new Error("Expected a presentation");
  const send = (raw: Readonly<Record<string, unknown>>): Promise<HumanBrowserResult> =>
    host.humanPresentation(
      decodeHumanBrowserRequest({
        contextId,
        threadId,
        presentationId: attached.presentationId,
        ...raw,
      }),
      "window-a",
    );
  await send({ kind: "layout", layout: { width: 1280, height: 720, visible: true } });
  receive?.({
    getSize: () => ({ width: 1280, height: 720 }),
    toJPEG: () => new Uint8Array([1]),
  });
  await send({ kind: "frame", acknowledgement: 0 });
  const clickAt = async (at: { readonly x: number; readonly y: number }) => {
    for (const type of ["mouseDown", "mouseUp"])
      expect(
        await send({
          kind: "input",
          frameSequence: 1,
          input: { type, ...at, button: "left", clickCount: 1 },
        }),
      ).toMatchObject({ status: "accepted" });
    await pointer;
  };
  const click = async (selector: string) => {
    const box = await page.locator(selector).boundingBox();
    if (box === null) throw new Error("No element.");
    await clickAt({ x: Math.round(box.x + 10), y: Math.round(box.y + box.height / 2) });
  };
  /** The focused field as the presentation sees it, once the page has it. */
  const editor = async () => {
    let seen: HumanBrowserResult = { status: "editor-unavailable" };
    for (let attempt = 0; attempt < 20 && seen.status !== "editor"; attempt += 1) {
      seen = await send({ kind: "editor" });
      if (seen.status !== "editor") await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return seen;
  };
  const popup = async () => {
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const result = await send({ kind: "popup" });
      if (result.status === "popup") return result.popup;
    }
    throw new Error("No popup.");
  };
  return { page, host, contextId, send, click, clickAt, popup, editor };
}

// A real browser on a shared CI runner can take longer than the 5 s default.
describe.skipIf(chrome === undefined)(
  "the desktop Browser on a real page",
  { timeout: 30_000 },
  () => {
    it.each(["clear", "password", "frame", "closed-shadow"] as const)(
      "admits only a fully inspected credential-free scoped script on a real page: %s",
      async (kind) => {
        const { page, view } = await pageView();
        const site = "https://script.fixture.test/";
        const owner = { windowId: crypto.randomUUID(), threadId: crypto.randomUUID() };
        const contextId = crypto.randomUUID();
        const host = createBrowserSurfaceHost({ createView: () => view });
        try {
          await page.route(`${site}**`, (route) =>
            route.fulfill({
              contentType: "text/html",
              body: "<!doctype html><title>Script fixture</title><main>Reviewed page</main>",
            }),
          );
          await page.goto(site);
          if (kind === "password")
            await page.evaluate(() => {
              const input = document.createElement("input");
              input.type = "password";
              document.body.append(input);
            });
          if (kind === "frame")
            await page.evaluate(() => {
              document.body.append(document.createElement("iframe"));
            });
          if (kind === "closed-shadow")
            await page.evaluate(() => {
              const element = document.createElement("div");
              document.body.append(element);
              element.attachShadow({ mode: "closed" }).innerHTML = "<input type=password>";
            });
          await host.createContext({
            contextId,
            owner,
            policy: {
              profileMode: "isolated",
              allowedOrigins: [new URL(site).origin],
              credentialFieldProtection: true,
              maxConcurrentTabs: 1,
              sessionTimeoutMs: 300000,
            },
          });
          const command = (input: Record<string, unknown>) =>
            decodeBrowserPageScriptNativeCommand({
              contextId,
              owner,
              requiresClearPage: true,
              ...input,
            });
          // Keep the two-second plan alive through real browser round trips
          // on busy runners. The page-script tests advance both clocks to
          // verify that expired plans are refused.
          if (kind === "clear")
            vi.useFakeTimers({ toFake: ["performance", "setTimeout", "clearTimeout"] });
          const prepared = await host.runPageScript(
            command({
              operation: "prepare",
              source: "document.body.dataset.scopedScript='ran';42",
              expectedUrl: site,
            }),
            new AbortController().signal,
          );
          if (kind === "clear") {
            if (prepared.status !== "prepared")
              throw Error(`Preparation refused: ${JSON.stringify(prepared)}`);
            expect(
              await host.runPageScript(
                command({ operation: "execute", planId: prepared.planId }),
                new AbortController().signal,
              ),
            ).toMatchObject({ status: "completed", valueJson: "42" });
            expect(await page.evaluate(() => document.body.dataset.scopedScript)).toBe("ran");
          } else {
            expect(prepared).toMatchObject({
              status: "refused",
              reason: "credential-or-frame-protected",
              effect: "none",
            });
            expect(await page.evaluate(() => document.body.dataset.scopedScript)).toBeUndefined();
          }
        } finally {
          if (kind === "clear") vi.useRealTimers();
          await host.closeAll();
          await page.context().close();
        }
      },
    );

    it("fills only the reviewed top document's login fields and requires a separate submit without hiding page callbacks", async () => {
      const { page, view } = await pageView();
      const site = "https://login.fixture.test";
      const owner = { windowId: "window-fill", threadId: crypto.randomUUID() };
      const contextId = crypto.randomUUID();
      const host = createBrowserSurfaceHost({ createView: () => view });
      try {
        await page.route(`${site}/**`, (route) =>
          route.fulfill({
            contentType: "text/html",
            body: `<!doctype html><form method="post" action="/session"><label>Email<input name="email" autocomplete="username"></label><label>Password<input type="password" name="password" autocomplete="current-password"></label><button type="submit">Sign in</button></form><p id="reflection"></p><script>document.querySelector('input[type=password]').addEventListener('input', event => { document.getElementById('reflection').textContent = event.target.value; }); document.querySelector('form').addEventListener('submit', event => { event.preventDefault(); document.title = 'MFA required'; });</script>`,
          }),
        );
        await page.goto(site);
        const protocol = view.webContents.debugger;
        protocol.attach("1.3");
        view.webContents.executeJavaScriptInIsolatedWorld = async (_world, scripts) => {
          const tree = (await protocol.sendCommand("Page.getFrameTree")) as {
            frameTree: { frame: { id: string } };
          };
          const world = (await protocol.sendCommand("Page.createIsolatedWorld", {
            frameId: tree.frameTree.frame.id,
            worldName: "octant-login-fixture",
          })) as { executionContextId: number };
          const result = (await protocol.sendCommand("Runtime.evaluate", {
            contextId: world.executionContextId,
            expression: scripts[0]?.code,
            returnByValue: true,
            awaitPromise: true,
          })) as { result?: { value?: unknown }; exceptionDetails?: unknown };
          if (result.exceptionDetails !== undefined)
            throw new Error("Fixture isolated operation failed.");
          return result.result?.value;
        };
        await host.createContext({
          contextId,
          owner,
          policy: {
            profileMode: "isolated",
            profile: { kind: "private" },
            allowedOrigins: [site],
            credentialFieldProtection: true,
            maxConcurrentTabs: 1,
            sessionTimeoutMs: 300_000,
          },
        });
        const plan = await host.prepareCredentialFill(contextId, owner, site);
        expect(plan.status).toBe("prepared");
        if (plan.status !== "prepared") throw new Error("Expected login form");
        expect(await host.reserveCredentialFill(contextId, owner, plan.planId, [site])).toEqual({
          status: "reserved",
        });
        await expect(host.act(contextId, { kind: "snapshot" })).rejects.toThrow(
          /credential fill holds observations/,
        );
        expect(
          await host.commitCredentialFill(contextId, owner, plan.planId, {
            username: "fixture-user",
            password: "fixture-private",
          }),
        ).toEqual({ status: "filled", effect: "completed" });
        expect(await page.locator("input[name=email]").inputValue()).toBe("fixture-user");
        expect(await page.locator("input[type=password]").inputValue()).toBe("fixture-private");
        expect(await page.locator("#reflection").textContent()).toBe("fixture-private");
        expect(await page.evaluate(() => "octantLoginPlans" in globalThis)).toBe(false);
        expect(await page.title()).not.toBe("MFA required");
        expect(
          await host.submitCredentialFill(
            contextId,
            owner,
            plan.planId,
            new Date(Date.now() + 180_000).toISOString(),
          ),
        ).toEqual({
          status: "authentication-required",
          effect: "completed",
        });
        expect(await page.title()).toBe("MFA required");
        expect(
          await host.submitCredentialFill(
            contextId,
            owner,
            plan.planId,
            new Date(Date.now() + 180_000).toISOString(),
          ),
        ).toEqual({
          status: "authentication-required",
          effect: "completed",
        });
        const changed = await host.prepareCredentialFill(contextId, owner, site);
        if (changed.status !== "prepared") throw new Error("Expected second form review");
        await page
          .locator("input[type=password]")
          .evaluate((input) => input.setAttribute("autocomplete", "new-password"));
        expect(await host.reserveCredentialFill(contextId, owner, changed.planId, [site])).toEqual({
          status: "refused",
        });
        expect(
          await host.commitCredentialFill(contextId, owner, changed.planId, {
            username: "never",
            password: "never",
          }),
        ).toEqual({ status: "cancelled", effect: "none" });
      } finally {
        await host.closeAll();
        await page.context().close();
      }
    });

    it("offers a person's select list and page alert to the presentation and applies the answers", async () => {
      const { page, host, contextId, send, click, popup } = await presentedPage("/popups");
      try {
        await click("#size");
        const list = await popup();
        expect(list).toMatchObject({
          kind: "select",
          selectedIndex: 0,
          options: [
            { label: "Small", disabled: false },
            { label: "Large", disabled: false, group: "Big" },
            { label: "Huge", disabled: true, group: "Big" },
          ],
        });
        expect(
          await send({
            kind: "popup-answer",
            popupId: list.id,
            answer: { kind: "select", index: 2 },
          }),
        ).toEqual({ status: "refused" });
        await click("#size");
        const again = await popup();
        expect(
          await send({
            kind: "popup-answer",
            popupId: again.id,
            answer: { kind: "select", index: 1 },
          }),
        ).toEqual({ status: "accepted" });
        expect(await page.title()).toBe("Size l");
        expect(await page.evaluate(() => (window as { inputs?: number }).inputs)).toBe(1);

        await click("#hello");
        const alert = await popup();
        expect(alert).toMatchObject({
          kind: "dialog",
          dialog: "alert",
          message: "Hello from the page",
        });
        expect(
          await send({
            kind: "popup-answer",
            popupId: alert.id,
            answer: { kind: "dialog", accept: true },
          }),
        ).toEqual({ status: "accepted" });
        await expect.poll(() => page.evaluate(() => document.title)).toBe("Greeted");
        host.closeContext(contextId);
      } finally {
        await page.context().close();
      }
    });

    it("answers a person's timer dialog by policy when an agent action starts, and the action completes", async () => {
      const { page, host, contextId, send, click, popup } = await presentedPage("/popups");
      try {
        await click("#tick");
        const tick = await popup();
        expect(tick).toMatchObject({ kind: "dialog", dialog: "alert", message: "Tick" });
        const observed = await host.act(contextId, { kind: "snapshot" });
        expect(observed.dialogs).toEqual([
          { type: "alert", message: "Tick", answer: "accepted", answeredBy: "rule" },
        ]);
        const mark = entry(observed.snapshotRefs, "Mark");
        const clicked = await host.act(contextId, {
          kind: "click",
          target: mark.selector,
          expected: { role: mark.role, name: mark.name, url: `${origin}/popups` },
        });
        expect(clicked.title).toBe("Marked");
        expect(await send({ kind: "popup" })).toEqual({ status: "idle" });
        expect(
          await send({
            kind: "popup-answer",
            popupId: tick.id,
            answer: { kind: "dialog", accept: true },
          }),
        ).toEqual({ status: "refused" });
        host.closeContext(contextId);
      } finally {
        await page.context().close();
      }
    });

    it("never offers the person a select list an agent's click opened", async () => {
      const { page, host, contextId, send, click, popup } = await presentedPage("/popups");
      try {
        // The person pressed just now, elsewhere on the page.
        await click("#mark");
        const observed = await host.act(contextId, { kind: "snapshot" });
        const size = entry(observed.snapshotRefs, "Size");
        await host.act(contextId, {
          kind: "click",
          target: size.selector,
          expected: { role: size.role, name: size.name, url: `${origin}/popups` },
        });
        expect(await send({ kind: "popup" })).toEqual({ status: "idle" });
        // The person's own press on the same list still opens it.
        await click("#size");
        expect(await popup()).toMatchObject({ kind: "select" });
        host.closeContext(contextId);
      } finally {
        await page.context().close();
      }
    });

    it("holds a file chooser in a frame on the page's own site and in a frame on another site", async () => {
      const { page, host, contextId, send, popup } = await presentedPage("/framed-file");
      try {
        await page.waitForFunction(() => document.querySelectorAll("iframe").length === 2);
        await new Promise((resolve) => setTimeout(resolve, 300));
        const press = async (frame: "#near" | "#far") => {
          const box = await page.locator(frame).boundingBox();
          if (box === null) throw new Error("No frame.");
          for (const type of ["mouseDown", "mouseUp"])
            await send({
              kind: "input",
              frameSequence: 1,
              input: {
                type,
                x: Math.round(box.x + 40),
                y: Math.round(box.y + 25),
                button: "left",
                clickCount: 1,
              },
            });
        };
        await press("#near");
        const chooser = await popup();
        expect(chooser).toMatchObject({ kind: "file", multiple: false });
        await send({ kind: "popup-dismiss", popupId: chooser.id });
        // A frame on another site is its own protocol target, held in its own session.
        await press("#far");
        const far = await popup();
        expect(far).toMatchObject({ kind: "file", multiple: false });
        const folder = await mkdtemp(join(tmpdir(), "octant-frame-file-"));
        try {
          const chosen = join(folder, "notes.txt");
          await writeFile(chosen, "notes");
          expect(
            await send({
              kind: "popup-answer",
              popupId: far.id,
              answer: { kind: "file", paths: [chosen] },
            }),
          ).toEqual({ status: "accepted" });
          const inner = page.frames().find((frame) => frame.url().startsWith("http://localhost:"));
          await expect.poll(() => inner?.title()).toBe("Picked notes.txt");
        } finally {
          await rm(folder, { recursive: true, force: true });
        }
        host.closeContext(contextId);
      } finally {
        await page.context().close();
      }
    });

    it("mirrors a page's headings, links, fields and frames, and presses a mirrored button as the person", async () => {
      const { page, host, contextId, send } = await presentedPage("/accessible");
      try {
        await page.waitForFunction(() => document.querySelectorAll("iframe").length === 2);
        await page.frameLocator("#far").locator("#inner").waitFor();
        await page.frameLocator("#near").locator("#inner").waitFor();
        let mirror: Extract<HumanBrowserResult, { status: "accessibility" }>["update"] | undefined;
        type Mirrored = Extract<typeof mirror, { kind: "full" }>["nodes"][number];
        let nodes: ReadonlyArray<Mirrored> = [];
        for (let attempt = 0; attempt < 10; attempt += 1) {
          const result = await send({ kind: "accessibility", revision: 0 });
          if (result.status === "accessibility" && result.update.kind === "full") {
            mirror = result.update;
            nodes = result.update.nodes;
            if (nodes.filter((node) => node.name === "Inner button").length === 2) break;
          }
          await new Promise((resolve) => setTimeout(resolve, 200));
        }
        if (mirror === undefined) throw new Error("No mirror.");
        const named = (name: string) =>
          nodes.find((node) => node.name === name && node.role !== "text");
        expect(named("Fixture heading")).toMatchObject({ role: "heading", level: 1 });
        expect(named("Read more")).toMatchObject({ role: "link" });
        expect(named("Primary")).toMatchObject({ role: "navigation" });
        expect(named("Email")).toMatchObject({ role: "textbox", value: "ada@example.com" });
        expect(named("Password")).toMatchObject({ role: "textbox", secure: true });
        expect(named("Password")?.value).toBeUndefined();
        expect(JSON.stringify(nodes)).not.toContain("hunter2");
        expect(JSON.stringify(nodes)).not.toContain("/form");
        expect(named("Level")).toMatchObject({
          role: "slider",
          valueNow: 4,
          valueMin: 0,
          valueMax: 10,
        });
        const save = named("Save");
        expect(save).toMatchObject({ role: "button", focusable: true });
        const box = await page.locator("#save").boundingBox();
        expect(save?.bounds?.x).toBeCloseTo(box?.x ?? -1, 0);
        expect(save?.bounds?.y).toBeCloseTo(box?.y ?? -1, 0);
        // Both frames' buttons travel, in the top page's coordinates.
        const inner = nodes.filter((node) => node.name === "Inner button");
        expect(inner).toHaveLength(2);
        for (const [index, frame] of (["#near", "#far"] as const).entries()) {
          const frameBox = await page.locator(frame).boundingBox();
          expect(inner[index]?.bounds?.y).toBeGreaterThanOrEqual((frameBox?.y ?? 0) - 1);
          expect(inner[index]?.bounds?.y).toBeLessThan(
            (frameBox?.y ?? 0) + (frameBox?.height ?? 0),
          );
        }

        // Nothing changed: the held-open ask answers idle.
        expect(await send({ kind: "accessibility", revision: mirror.revision })).toEqual({
          status: "idle",
        });

        const act = (nodeId: string | undefined, action: Record<string, unknown>) =>
          send({ kind: "accessibility-action", revision: mirror?.revision ?? 1, nodeId, action });
        expect(await act(save?.id, { action: "press" })).toEqual({ status: "accepted" });
        await expect.poll(() => page.title()).toBe("Saved ada@example.com");
        expect(await act(named("Password")?.id, { action: "set-value", value: "x" })).toEqual({
          status: "refused",
        });
        expect(
          await act(named("Email")?.id, { action: "set-value", value: "grace@example.com" }),
        ).toEqual({
          status: "accepted",
        });
        expect(await page.locator("#mail").inputValue()).toBe("grace@example.com");
        expect(await act(inner[1]?.id, { action: "press" })).toEqual({ status: "accepted" });
        await expect
          .poll(() =>
            page
              .frameLocator("#far")
              .locator("body")
              .evaluate(() => document.title),
          )
          .toBe("Inner pressed");

        // While an agent action holds the page, the mirror's actions are refused.
        const waiting = host.act(contextId, {
          kind: "wait",
          waitFor: {
            conditions: [{ kind: "text", text: "Released", present: true }],
            match: "all",
            timeoutMs: 10_000,
          },
        });
        await new Promise((resolve) => setTimeout(resolve, 100));
        expect(await act(save?.id, { action: "press" })).toEqual({ status: "refused" });
        await page.evaluate(() => {
          document.getElementById("news")?.append("Released");
        });
        await waiting;
        host.closeContext(contextId);
      } finally {
        await page.context().close();
      }
    });

    it("presents email, number and rich editors with their caret and a password field by identity alone", async () => {
      const { page, host, contextId, send, editor } = await presentedPage("/fields");
      try {
        await page.locator("#mail").focus();
        const mail = await editor();
        if (mail.status !== "editor") throw new Error("No email editor.");
        const box = await page.locator("#mail").boundingBox();
        expect(Object.keys(mail.editor).sort()).toEqual(["caret", "id"]);
        // The caret sits at the start of the field's text box, inside its border and padding.
        expect("caret" in mail.editor && mail.editor.caret.x).toBeCloseTo((box?.x ?? 0) + 6, 0);
        expect(JSON.stringify(mail)).not.toContain("ada@example.com");

        await page.locator("#count").focus();
        const count = await editor();
        if (count.status !== "editor") throw new Error("No number editor.");
        expect(count).toMatchObject({ status: "editor", editor: { caret: { width: 0 } } });
        // The editor's id is random hex and spelled the field's digits once
        // ("21154242-86ed-…"), failing this check with no value shown. The
        // value must be absent from everything but the id.
        expect(JSON.stringify({ ...count.editor, id: "" })).not.toContain("4242");

        await page.locator("#secret").focus();
        const secret = await editor();
        if (secret.status !== "editor") throw new Error("No password editor.");
        expect(secret.editor).toEqual({ id: expect.any(String), secure: true });
        expect(JSON.stringify(secret)).not.toMatch(/hunter2|selection|caret/);
        // A password field never composes through Nightly's input context.
        expect(
          await send({
            kind: "composition",
            composition: { phase: "begin", editorId: secret.editor.id },
          }),
        ).toEqual({ status: "refused" });
        expect(await page.locator("#secret").inputValue()).toBe("hunter2-secret");

        await page.locator("#when").focus();
        expect(await send({ kind: "editor" })).toEqual({ status: "editor-unavailable" });
        host.closeContext(contextId);
      } finally {
        await page.context().close();
      }
    });

    it("places a rich editor's caret on its own line and composes there", async () => {
      const { page, host, contextId, send, editor } = await presentedPage("/fields");
      try {
        const caretAt = async (line: number) => {
          await page.evaluate((index) => {
            const rich = document.getElementById("rich");
            const text = Array.from(rich?.childNodes ?? []).filter((node) => node.nodeType === 3)[
              index
            ];
            if (rich === null || text === undefined) throw new Error("No line.");
            rich.focus();
            const range = document.createRange();
            range.setStart(text, 2);
            range.collapse(true);
            document.getSelection()?.removeAllRanges();
            document.getSelection()?.addRange(range);
          }, line);
          const seen = await editor();
          if (seen.status !== "editor" || !("caret" in seen.editor))
            throw new Error("No rich caret.");
          return seen.editor;
        };
        const first = await caretAt(0);
        const third = await caretAt(2);
        const box = await page.locator("#rich").boundingBox();
        expect(third.caret.y - first.caret.y).toBeCloseTo(40, 0);
        expect(first.caret.y).toBeGreaterThanOrEqual((box?.y ?? 0) - 1);
        // One line high, never the editor's whole selection or box.
        expect(third.caret.height).toBeLessThanOrEqual(21);
        expect(third.id).toBe(first.id);
        const started = await send({
          kind: "composition",
          composition: { phase: "begin", editorId: third.id },
        });
        if (started.status !== "composition-started") throw new Error("Composition refused.");
        expect(
          await send({
            kind: "composition",
            composition: {
              phase: "update",
              compositionId: started.compositionId,
              text: "に",
              selectionStart: 1,
              selectionEnd: 1,
            },
          }),
        ).toEqual({ status: "accepted" });
        expect(
          await send({
            kind: "composition",
            composition: { phase: "commit", compositionId: started.compositionId, text: "に" },
          }),
        ).toEqual({ status: "accepted" });
        await expect
          .poll(() => page.locator("#rich").innerText())
          .toBe("first line\nsecond line\nthにird line");
        host.closeContext(contextId);
      } finally {
        await page.context().close();
      }
    });

    it("follows the person's focus into a frame on the page's site and one on another site", async () => {
      const { page, host, contextId, send, clickAt, popup, editor } =
        await presentedPage("/framed-fields");
      try {
        await page.waitForFunction(() => document.querySelectorAll("iframe").length === 2);
        await expect.poll(() => page.frames().length).toBe(3);
        await new Promise((resolve) => setTimeout(resolve, 300));
        for (const [selector, site] of [
          ["#near", origin],
          ["#far", "http://localhost:"],
        ] as const) {
          const inner = page
            .frames()
            .find((frame) => frame.url().startsWith(site) && frame !== page.mainFrame());
          const owner = await page.locator(selector).boundingBox();
          if (inner === undefined || owner === null) throw new Error("No frame.");
          await inner.waitForSelector("#mail");

          await inner.locator("#mail").focus();
          const mail = await editor();
          if (mail.status !== "editor" || !("caret" in mail.editor))
            throw new Error("No frame email editor.");
          // Moved by where the frame sits in the page.
          expect(mail.editor.caret.x).toBeCloseTo(owner.x + 10, 0);
          expect(mail.editor.caret.y).toBeCloseTo(owner.y + 20, 0);

          await inner.locator("#name").focus();
          const name = await editor();
          if (name.status !== "editor") throw new Error("No frame text editor.");
          expect(name.editor).toMatchObject({ selectionStart: 0, selectionEnd: 0 });
          expect(name.editor.id).not.toBe(mail.editor.id);
          const started = await send({
            kind: "composition",
            composition: { phase: "begin", editorId: name.editor.id },
          });
          if (started.status !== "composition-started") throw new Error("Composition refused.");
          expect(
            await send({
              kind: "composition",
              composition: { phase: "commit", compositionId: started.compositionId, text: "frame" },
            }),
          ).toEqual({ status: "accepted" });
          await expect.poll(() => inner.locator("#name").inputValue()).toBe("frame");

          await inner.evaluate(() => {
            const rich = document.getElementById("rich");
            const second = rich?.childNodes[2];
            if (rich === null || second === undefined) throw new Error("No line.");
            rich.focus();
            const range = document.createRange();
            range.setStart(second, 1);
            range.collapse(true);
            document.getSelection()?.removeAllRanges();
            document.getSelection()?.addRange(range);
          });
          const rich = await editor();
          if (rich.status !== "editor" || !("caret" in rich.editor))
            throw new Error("No frame rich editor.");
          // A line box starts within a pixel or two of its line's top.
          expect(Math.abs(rich.editor.caret.y - (owner.y + 120))).toBeLessThanOrEqual(3);

          await clickAt({ x: Math.round(owner.x + 30), y: Math.round(owner.y + 170) });
          const list = await popup();
          expect(list).toMatchObject({ kind: "select", selectedIndex: 0 });
          if (list.kind !== "select") throw new Error("No select list.");
          expect(list.anchor.x).toBeCloseTo(owner.x + 10, 0);
          expect(
            await send({
              kind: "popup-answer",
              popupId: list.id,
              answer: { kind: "select", index: 1 },
            }),
          ).toEqual({ status: "accepted" });
          await expect.poll(() => inner.evaluate(() => document.title)).toBe("Size l");

          await clickAt({ x: Math.round(owner.x + 240), y: Math.round(owner.y + 172) });
          const greeting = await popup();
          expect(greeting).toMatchObject({
            kind: "dialog",
            dialog: "alert",
            message: "Hello from a frame",
          });
          expect(
            await send({
              kind: "popup-answer",
              popupId: greeting.id,
              answer: { kind: "dialog", accept: true },
            }),
          ).toEqual({ status: "accepted" });
          // Playwright's own title read can go stale after a frame dialog.
          await expect.poll(() => inner.evaluate(() => document.title)).toBe("Greeted");
          await inner.evaluate(() => {
            document.title = "Inner fields";
          });
        }
        host.closeContext(contextId);
      } finally {
        await page.context().close();
      }
    });

    it("observes a fresh editable incarnation after A to B to A without exporting field contents", async () => {
      const { view, page } = await pageView();
      try {
        await page.addInitScript(
          `globalThis.octantBrowserEditable = (${observeBrowserEditableTarget.toString()})();`,
        );
        await page.goto(origin + "/ime-editors");
        const read = () =>
          readBrowserEditableTarget(view.webContents.executeJavaScriptInIsolatedWorld);
        const readAvailable = async () => {
          let observed: Awaited<ReturnType<typeof read>>;
          // Each sample still fails closed at the production deadline. Like the
          // viewer, retry transient unavailability on a busy protocol transport.
          await expect
            .poll(async () => (observed = await read()), { timeout: 5_000 })
            .toBeDefined();
          return observed;
        };
        await page.locator("#a").focus();
        const first = await readAvailable();
        expect(first).toBeDefined();
        expect(JSON.stringify(first)).not.toContain("private-fixture");
        await page.locator("#b").focus();
        await page.locator("#a").focus();
        const next = await readAvailable();
        expect(next?.id).not.toBe(first?.id);
        await page.locator("#password").focus();
        const secret = await readAvailable();
        expect(secret).toMatchObject({ kind: "secure" });
        expect(JSON.stringify(secret)).not.toContain("fixture-password");
        await page.locator("#custom").focus();
        const custom = await readAvailable();
        expect(custom).toMatchObject({ kind: "rich", caret: { width: 0 } });
        expect(JSON.stringify(custom)).not.toContain("fixture");
        await page.locator("#readonly").focus();
        expect(await read()).toBeUndefined();
        expect(observeBrowserEditableTarget.toString()).not.toMatch(
          /\.value\b|textContent|innerText/,
        );
        await page.evaluate(() => {
          document.open();
          document.write('<input id="a">');
          document.close();
        });
        await page.locator("#a").focus();
        expect(await read()).toBeUndefined();
      } finally {
        await page.close();
      }
    });

    it("reads a snapshot with refs and names a password field without its value", async () => {
      const { host, contextId, page } = await surface("/login");
      const observed = await host.act(contextId, { kind: "snapshot" });
      expect(observed.snapshot).toMatch(/- textbox "Password" \[ref=e\d+\] protected$/m);
      expect(observed.snapshot).not.toContain("hunter2");
      expect(observed.snapshot).not.toContain("ada@example.com");
      expect(observed.screenshotDataUrl).toBeUndefined();
      expect(entry(observed.snapshotRefs, "Continue").role).toBe("button");
      await page.close();
    });

    it("reads and acts inside a frame on this site, a frame on another site, and an open shadow root", async () => {
      const { host, contextId, page } = await surface("/framed");
      await page.waitForFunction(() => document.querySelectorAll("iframe").length === 2);
      await new Promise((resolve) => setTimeout(resolve, 300));
      const observed = await host.act(contextId, { kind: "snapshot" });
      expect(observed.snapshot).toMatch(/^- iframe "Search"$/m);
      expect(observed.snapshot).toMatch(/^ {2}- textbox "Query" \[ref=e\d+\]$/m);
      expect(observed.snapshot).toMatch(/^- iframe "Elsewhere"$/m);
      expect(observed.snapshot).toMatch(/^ {2}- button "Remote find" \[ref=e\d+\]$/m);
      expect(observed.snapshot).toMatch(/- button "Shadow save" \[ref=e\d+\]/);
      const act = (kind: "click" | "type", name: string, value?: string) => {
        const found = entry(observed.snapshotRefs, name);
        return host.act(contextId, {
          kind,
          target: found.selector,
          ...(value === undefined ? {} : { value }),
          expected: { role: found.role, name: found.name, url: `${origin}/framed` },
        });
      };
      await act("type", "Query", "Ada");
      expect((await act("click", "Find")).title).toBe("Found Ada");
      await act("type", "Remote query", "Grace");
      await act("click", "Remote find");
      await page.waitForFunction(() => document.title === "Remote Grace");
      expect((await act("click", "Shadow save")).title).toBe("Shadow saved");
      expect((await act("click", "Deep save")).title).toBe("Deep saved");
      await page.close();
    });

    it("protects a credential field in a frame on another site and withholds every value", async () => {
      const { host, contextId, page } = await surface("/framed-login");
      await new Promise((resolve) => setTimeout(resolve, 500));
      const observed = await host.act(contextId, { kind: "snapshot" });
      expect(observed.snapshot).toMatch(/^ {2}- textbox "Password" \[ref=e\d+\] protected$/m);
      expect(observed.snapshot).not.toContain("hunter2");
      expect(observed.snapshot).not.toContain("ada@example.com");
      const password = entry(observed.snapshotRefs, "Password");
      await expect(
        host.act(contextId, { kind: "type", target: password.selector, value: "guess" }),
      ).rejects.toThrow(/credential field/);
      expect((await host.inspectTarget(contextId, password.selector)).sensitive).toBe(true);
      await page.close();
    });

    it("leaves out a frame on another site from a signed-in page", async () => {
      const { host, contextId, page } = await surface("/framed", 1, { kind: "personal" });
      await new Promise((resolve) => setTimeout(resolve, 500));
      const observed = await host.act(contextId, { kind: "snapshot" });
      expect(observed.snapshot).toMatch(/^ {2}- textbox "Query" \[ref=e\d+\]$/m);
      expect(observed.snapshot).toMatch(/^- iframe "http:\/\/localhost:\d+" not included$/m);
      expect(observed.snapshot).not.toContain("Remote find");
      await page.close();
    });

    it("acts on a ref's element and refuses one the page no longer matches", async () => {
      const { host, contextId, page } = await surface("/form");
      const observed = await host.act(contextId, { kind: "snapshot" });
      const save = entry(observed.snapshotRefs, "Save");
      const name = entry(observed.snapshotRefs, "Name");
      await host.act(contextId, {
        kind: "type",
        target: name.selector,
        value: "Ada",
        expected: { role: name.role, name: name.name, url: `${origin}/form` },
      });
      const clicked = await host.act(contextId, {
        kind: "click",
        target: save.selector,
        expected: { role: save.role, name: save.name, url: `${origin}/form` },
      });
      expect(clicked.title).toBe("Saved Ada");
      const rename = entry(observed.snapshotRefs, "Rename save");
      await host.act(contextId, { kind: "click", target: rename.selector });
      await expect(
        host.act(contextId, {
          kind: "click",
          target: save.selector,
          expected: { role: save.role, name: save.name, url: `${origin}/form` },
        }),
      ).rejects.toThrow(/changed since the snapshot/);
      await page.close();
    });

    it("holds an agent key or click once the person has typed, and frees it after a snapshot, keeping their text", async () => {
      const { host, contextId, page, personKey } = await surface("/form");
      const before = await host.act(contextId, { kind: "snapshot" });
      const name = entry(before.snapshotRefs, "Name");
      await page.fill("#name", "Grace");
      personKey();
      await expect(
        host.act(contextId, { kind: "type", target: name.selector, value: "Ada" }),
      ).rejects.toBeInstanceOf(BrowserTargetStaleError);
      expect(await page.inputValue("#name")).toBe("Grace");
      // Reading is allowed, and a snapshot makes the page actable again.
      await host.act(contextId, { kind: "extract-text" });
      await host.act(contextId, { kind: "snapshot" });
      await host.act(contextId, { kind: "type", target: "#name", value: "Ada" });
      expect(await page.inputValue("#name")).toContain("Ada");
      await page.close();
    });

    it("takes no picture and returns no text after an action unless the call asks", async () => {
      const { host, contextId, page } = await surface("/form");
      const clicked = await host.act(contextId, {
        kind: "click",
        target: "#save",
      });
      expect(clicked.screenshotDataUrl).toBeUndefined();
      expect(clicked.extractedText).toBeUndefined();
      expect(clicked.contentHash).toMatch(/^[0-9a-f]{64}$/);
      const asked = await host.act(contextId, {
        kind: "click",
        target: "#save",
        include: ["screenshot", "text", "snapshot"],
      });
      expect(asked.screenshotDataUrl).toMatch(/^data:image\/jpeg;base64,/);
      expect(asked.extractedText).toContain("Save");
      expect(asked.snapshot).toMatch(/- button "Save" \[ref=e\d+\]/);
      const pictured = await host.act(contextId, { kind: "screenshot" });
      expect(pictured.screenshotDataUrl).toMatch(/^data:image\/jpeg;base64,/);
      expect(pictured.extractedText).toBeUndefined();
      const preview = await host.peek(contextId);
      expect(preview.screenshotDataUrl).toMatch(/^data:image\/jpeg;base64,/);
      await page.close();
    });

    it("hovers, chooses an option, drags, presses chords and Enter, and uploads a file", async () => {
      const { host, contextId, page } = await surface("/controls");
      await host.act(contextId, { kind: "hover", target: "#menu" });
      expect(await page.isVisible("#item")).toBe(true);
      expect(
        (
          await host.act(contextId, {
            kind: "select",
            target: "#size",
            value: "Large",
          })
        ).title,
      ).toBe("Size l");
      await expect(
        host.act(contextId, { kind: "select", target: "#size", value: "Huge" }),
      ).rejects.toThrow(/no option/);
      expect(
        (
          await host.act(contextId, {
            kind: "drag",
            target: "#card",
            destination: "#done",
          })
        ).title,
      ).toBe("Dropped card");
      await host.act(contextId, { kind: "click", target: "#keys" });
      expect((await host.act(contextId, { kind: "press", value: "Control+B" })).title).toBe(
        "Chord b",
      );
      expect((await host.act(contextId, { kind: "press", value: "Enter" })).title).toBe(
        "Submitted",
      );
      const folder = await mkdtemp(join(tmpdir(), "octant-upload-"));
      try {
        await writeFile(join(folder, "notes.txt"), "hello");
        const sent = await host.act(contextId, {
          kind: "upload",
          target: "#file",
          files: [join(folder, "notes.txt")],
        });
        expect(sent.title).toBe("Attached notes.txt 5");
      } finally {
        await rm(folder, { recursive: true, force: true });
      }
      await page.close();
    });

    it("opens, lists, switches, and closes the agent's tabs inside the allowed origin", async () => {
      const { host, contextId, page } = await surface("/form", 3);
      const opened = await host.act(contextId, {
        kind: "tab-open",
        target: `${origin}/login`,
      });
      expect(opened.tabs).toEqual([
        { tabId: "t1", url: `${origin}/form`, title: "Form", active: false },
        { tabId: "t2", url: `${origin}/login`, title: "Sign in", active: true },
      ]);
      expect((await host.act(contextId, { kind: "tab-select", tabId: "t1" })).title).toBe("Form");
      const closed = await host.act(contextId, {
        kind: "tab-close",
        tabId: "t2",
      });
      expect(closed.tabs).toEqual([
        { tabId: "t1", url: `${origin}/form`, title: "Form", active: true },
      ]);
      await expect(host.act(contextId, { kind: "tab-close", tabId: "t1" })).rejects.toThrow(
        /only tab/,
      );
      await expect(
        host.act(contextId, {
          kind: "tab-open",
          target: "https://example.com/",
        }),
      ).rejects.toThrow(/allowlist/);
      await page.close();
    });

    it("drags so a page listening for HTML drag and drop sees the drop too", async () => {
      const { host, contextId, page } = await surface("/html-drag");
      const dragged = await host.act(contextId, {
        kind: "drag",
        target: "#card",
        destination: "#done",
      });
      expect(dragged.title).toBe("Dropped card");
      await page.close();
    });

    it("records the agent's actions as a WebM video and lets the debugger go when the recording ends", async () => {
      const { host, contextId, page, view } = await surface("/controls");
      await host.act(contextId, { kind: "record-start" });
      // The recording holds the attachment between actions, as an emulation does.
      expect(view.webContents.debugger.isAttached()).toBe(true);
      await host.act(contextId, { kind: "select", target: "#size", value: "l" });
      await host.act(contextId, { kind: "hover", target: "#menu" });
      const stopped = await host.act(contextId, { kind: "record-stop" });
      expect(view.webContents.debugger.isAttached()).toBe(false);
      const recording = stopped.recording;
      if (recording?.status !== "recorded") throw new Error(`not recorded: ${recording?.status}`);
      expect(recording.frames).toBeGreaterThanOrEqual(1);
      expect(recording.dataUrl.startsWith("data:video/webm;base64,")).toBe(true);
      const bytes = Buffer.from(recording.dataUrl.split(",")[1] ?? "", "base64");
      expect([...bytes.subarray(0, 4)]).toEqual([0x1a, 0x45, 0xdf, 0xa3]);
      expect(bytes.includes(Buffer.from("V_VP9")) || bytes.includes(Buffer.from("V_VP8"))).toBe(
        true,
      );
      // A stop with nothing running is empty, not an error.
      expect((await host.act(contextId, { kind: "record-stop" })).recording).toEqual({
        status: "empty",
      });
      await page.close();
    });

    it("ends a recording where the person takes the view to a site the thread did not approve", async () => {
      const { host, contextId, page, view, contentsEvent, encoded } = await surface("/red");
      const other = `http://localhost:${String((server.address() as AddressInfo).port)}`;
      const looked = framesLooked(view);
      await host.act(contextId, { kind: "record-start" });
      await expect.poll(looked, { timeout: 10_000 }).toBeGreaterThan(0);
      // The person takes the agent's own view to another site and back.
      mainNavigation(contentsEvent, "did-start-navigation", `${other}/blue`);
      await page.goto(`${other}/blue`);
      mainNavigation(contentsEvent, "did-start-navigation", `${origin}/red`);
      await page.goto(`${origin}/red`);
      const stopped = await host.act(contextId, { kind: "record-stop" });
      const recording = stopped.recording;
      if (recording?.status !== "recorded") throw new Error(`not recorded: ${recording?.status}`);
      expect(recording).toMatchObject({ truncated: "unapproved-page", url: `${origin}/red` });
      const corners = await frameCorners(encoded);
      expect(corners.length).toBe(recording.frames);
      expect(corners.some(([red, , blue]) => red > 180 && blue < 80)).toBe(true);
      expect(corners.filter(([red, , blue]) => blue > 180 && red < 80)).toEqual([]);
      await page.close();
    });

    it("keeps no frame of another site that reaches the host after the view came back", async () => {
      const { host, contextId, page, view, contentsEvent, encoded } = await surface("/red");
      const other = `http://localhost:${String((server.address() as AddressInfo).port)}`;
      const frames = heldFrames(view);
      const ended: string[] = [];
      host.onRecordingEnded((_context, reason) => ended.push(reason));
      await host.act(contextId, { kind: "record-start" });
      // Every frame from here on reaches the host only once the view is back
      // on the approved page, as frames still in flight at that moment would.
      frames.hold();
      mainNavigation(contentsEvent, "did-start-navigation", `${other}/blue`);
      await page.goto(`${other}/blue`);
      await expect
        .poll(() => frames.held() > 0 || ended.length > 0, { timeout: 10_000 })
        .toBe(true);
      mainNavigation(contentsEvent, "did-start-navigation", `${origin}/red`);
      await page.goto(`${origin}/red`);
      frames.release();
      const stopped = await host.act(contextId, { kind: "record-stop" });
      const recording = stopped.recording;
      if (recording?.status !== "recorded") throw new Error(`not recorded: ${recording?.status}`);
      const corners = await frameCorners(encoded);
      expect(corners.filter(([red, , blue]) => blue > 180 && red < 80)).toEqual([]);
      expect(corners.some(([red, , blue]) => red > 180 && blue < 80)).toBe(true);
      expect(recording).toMatchObject({ truncated: "unapproved-page", url: `${origin}/red` });
      expect(ended).toEqual(["unapproved-page"]);
      await page.close();
    });

    it("ends a recording the person took to a site the thread did not approve while it was starting", async () => {
      const { host, contextId, page, contentsEvent, encoded, holdEncoder } = await surface("/red");
      const other = `http://localhost:${String((server.address() as AddressInfo).port)}`;
      const ended: string[] = [];
      host.onRecordingEnded((_context, reason) => ended.push(reason));
      const encoder = holdEncoder();
      const starting = host.act(contextId, { kind: "record-start" });
      await expect.poll(encoder.asked, { timeout: 10_000 }).toBe(true);
      // While the recording is still starting, the person goes to another
      // site and back; the way back is a load between approved pages.
      mainNavigation(contentsEvent, "did-start-navigation", `${other}/blue`);
      await page.goto(`${other}/blue`);
      mainNavigation(contentsEvent, "did-start-navigation", `${origin}/red`);
      await page.goto(`${origin}/red`);
      encoder.release();
      await starting;
      await host.act(contextId, { kind: "record-stop" });
      expect(ended).toEqual(["unapproved-page"]);
      const corners = await frameCorners(encoded);
      expect(corners.filter(([red, , blue]) => blue > 180 && red < 80)).toEqual([]);
      await page.close();
    });

    it("ends a recording started while the page was already loading a site the thread did not approve", async () => {
      const { host, contextId, page, contentsEvent } = await surface("/red");
      const other = `http://localhost:${String((server.address() as AddressInfo).port)}`;
      const ended: string[] = [];
      host.onRecordingEnded((_context, reason) => ended.push(reason));
      // The load has started and not yet committed: the address still reads
      // as the approved page.
      mainNavigation(contentsEvent, "did-start-navigation", `${other}/blue`);
      await host.act(contextId, { kind: "record-start" });
      await host.act(contextId, { kind: "record-stop" });
      expect(ended).toEqual(["unapproved-page"]);
      await page.close();
    });

    it("ends a recording when an approved address redirects to a site the thread did not approve", async () => {
      const { host, contextId, page, contentsEvent, encoded } = await surface("/red");
      const other = `http://localhost:${String((server.address() as AddressInfo).port)}`;
      await host.act(contextId, { kind: "record-start" });
      // The load starts on the approved origin; only its redirect leaves it.
      mainNavigation(contentsEvent, "did-start-navigation", `${origin}/away`);
      mainNavigation(contentsEvent, "did-redirect-navigation", `${other}/blue`);
      await page.goto(`${origin}/away`);
      expect(page.url()).toBe(`${other}/blue`);
      // The stop acts on the page, which it does only on an approved one.
      mainNavigation(contentsEvent, "did-start-navigation", `${origin}/red`);
      await page.goto(`${origin}/red`);
      const stopped = await host.act(contextId, { kind: "record-stop" });
      const recording = stopped.recording;
      if (recording?.status !== "recorded") throw new Error(`not recorded: ${recording?.status}`);
      expect(recording).toMatchObject({ truncated: "unapproved-page", url: `${origin}/red` });
      const corners = await frameCorners(encoded);
      expect(corners.filter(([red, , blue]) => blue > 180 && red < 80)).toEqual([]);
      await page.close();
    });

    it("outside Strict keeps every frame of the recorded tab, another site's too", async () => {
      const { host, contextId, page, contentsEvent, encoded } = await surface("/red");
      const other = `http://localhost:${String((server.address() as AddressInfo).port)}`;
      await host.act(contextId, {
        kind: "record-start",
        recording: { frameRate: 30, checksFrames: false },
      });
      await page.waitForTimeout(600);
      // The person takes the agent's own view to another site and back.
      mainNavigation(contentsEvent, "did-start-navigation", `${other}/blue`);
      await page.goto(`${other}/blue`);
      await page.waitForTimeout(900);
      mainNavigation(contentsEvent, "did-start-navigation", `${origin}/red`);
      await page.goto(`${origin}/red`);
      await page.waitForTimeout(600);
      const stopped = await host.act(contextId, { kind: "record-stop" });
      const recording = stopped.recording;
      if (recording?.status !== "recorded") throw new Error(`not recorded: ${recording?.status}`);
      expect(recording.truncated).toBeUndefined();
      const corners = await frameCorners(encoded);
      expect(corners.some(([red, , blue]) => red > 180 && blue < 80)).toBe(true);
      expect(corners.some(([red, , blue]) => blue > 180 && red < 80)).toBe(true);
      await page.close();
    });

    it("ends a recording when another tab comes to the front, under the recorded tab's address", async () => {
      const { host, contextId, page, view, encoded } = await surface("/red", 2);
      await host.act(contextId, { kind: "record-start" });
      await page.waitForTimeout(600);
      await host.act(contextId, { kind: "tab-open", target: `${origin}/blue` });
      await page.waitForTimeout(600);
      const stopped = await host.act(contextId, { kind: "record-stop", include: ["text"] });
      // The observation is of the tab in front; the recording is of the one it started on.
      expect(stopped.url).toBe(`${origin}/blue`);
      const recording = stopped.recording;
      if (recording?.status !== "recorded") throw new Error(`not recorded: ${recording?.status}`);
      expect(recording).toMatchObject({
        truncated: "tab-changed",
        url: `${origin}/red`,
        title: "Red",
      });
      const corners = await frameCorners(encoded);
      expect(corners.filter(([red, , blue]) => blue > 180 && red < 80)).toEqual([]);
      expect(view.webContents.debugger.isAttached()).toBe(false);
      await page.close();
    });

    it("keeps a recording a resize cut short under the page it showed, not the one the tab moved to", async () => {
      const { host, contextId, page, view } = await surface("/red");
      try {
        // The host sees the page's first frame and no other, so no frame of
        // the new size can tell it about the resize: the resize itself must.
        const frames = onlyTheFirstFrame(view);
        await host.act(contextId, { kind: "record-start" });
        await expect.poll(frames.looked, { timeout: 10_000 }).toBe(1);
        await host.act(contextId, { kind: "resize", viewport: { width: 390, height: 844 } });
        await host.act(contextId, { kind: "navigate", target: `${origin}/blue` });
        const stopped = await host.act(contextId, { kind: "record-stop" });
        expect(stopped.url).toBe(`${origin}/blue`);
        expect(stopped.recording).toMatchObject({
          status: "recorded",
          frames: 1,
          truncated: "viewport-changed",
          url: `${origin}/red`,
          title: "Red",
        });
      } finally {
        await page.close();
      }
    });

    it("keeps the page's first frame of a recording that a resize ends right after it starts", async () => {
      const { host, contextId, page, view } = await surface("/red");
      try {
        // The page's first frame is held until the screencast has started;
        // the call's first step is a resize.
        const frames = onlyTheFirstFrame(view, { holdFirstFrame: true });
        const starting = host.act(contextId, { kind: "record-start" });
        await expect.poll(frames.screencastStarted, { timeout: 10_000 }).toBe(true);
        frames.release();
        await starting;
        await host.act(contextId, { kind: "resize", viewport: { width: 390, height: 844 } });
        const stopped = await host.act(contextId, { kind: "record-stop" });
        expect(stopped.recording).toMatchObject({
          status: "recorded",
          frames: 1,
          truncated: "viewport-changed",
          url: `${origin}/red`,
          title: "Red",
        });
      } finally {
        await page.close();
      }
    });

    it("keeps recording across a resize that changes no size", async () => {
      const { host, contextId, page } = await surface("/red");
      try {
        // A bare resize on a page with nothing emulated.
        await host.act(contextId, { kind: "record-start" });
        await host.act(contextId, { kind: "resize" });
        const unemulated = await host.act(contextId, { kind: "record-stop" });
        expect(unemulated.recording).toMatchObject({ status: "recorded" });
        expect(unemulated.recording).not.toHaveProperty("truncated");
        // The size the page was already given.
        await host.act(contextId, { kind: "resize", viewport: { width: 390, height: 844 } });
        await host.act(contextId, { kind: "record-start" });
        await host.act(contextId, { kind: "resize", viewport: { width: 390, height: 844 } });
        const same = await host.act(contextId, { kind: "record-stop" });
        expect(same.recording).toMatchObject({ status: "recorded" });
        expect(same.recording).not.toHaveProperty("truncated");
      } finally {
        await page.close();
      }
    });

    it("ends a recording at a resize to the size the page had before it navigated", async () => {
      const { host, contextId, page, view, contentsEvent } = await surface("/red");
      try {
        await host.act(contextId, { kind: "resize", viewport: { width: 390, height: 844 } });
        await host.act(contextId, { kind: "navigate", target: `${origin}/blue` });
        // A new document may be in a new renderer that holds no emulation.
        contentsEvent("did-navigate", {}, `${origin}/blue`);
        // Only the first frame reaches the host, so only the resize can cut.
        const frames = onlyTheFirstFrame(view);
        await host.act(contextId, { kind: "record-start" });
        await expect.poll(frames.looked, { timeout: 10_000 }).toBe(1);
        await host.act(contextId, { kind: "resize", viewport: { width: 390, height: 844 } });
        const stopped = await host.act(contextId, { kind: "record-stop" });
        expect(stopped.recording).toMatchObject({
          status: "recorded",
          truncated: "viewport-changed",
          url: `${origin}/blue`,
          title: "Blue",
        });
      } finally {
        await page.close();
      }
    });

    it("stops waiting for the page's first frame when the start is cancelled", async () => {
      const { host, contextId, page, view } = await surface("/red");
      try {
        const frames = onlyTheFirstFrame(view, { holdFirstFrame: true });
        const cancel = new AbortController();
        let settled = false;
        const starting = host
          .act(contextId, { kind: "record-start" }, cancel.signal)
          .catch(() => undefined)
          .finally(() => (settled = true));
        await expect.poll(frames.screencastStarted, { timeout: 10_000 }).toBe(true);
        cancel.abort();
        // Well inside the two seconds a start waits for a first frame.
        await expect.poll(() => settled, { timeout: 1_000 }).toBe(true);
        await starting;
        frames.release();
        await host.act(contextId, { kind: "record-stop" });
      } finally {
        await page.close();
      }
    });

    it("withholds a recording of a page that holds a credential field", async () => {
      const { host, contextId, page } = await surface("/login");
      await host.act(contextId, { kind: "record-start" });
      await host.act(contextId, { kind: "hover", target: "button" });
      const stopped = await host.act(contextId, { kind: "record-stop" });
      expect(stopped.recording).toEqual({ status: "withheld" });
      await page.close();
    });

    it("emulates a phone, touch, and a color scheme on the agent's view and restores all three", async () => {
      const { host, contextId, page } = await surface("/device");
      // The page's color scheme follows the machine, so it is read, not assumed.
      const baseline = (await host.act(contextId, { kind: "resize" })).emulation;
      expect(baseline).toMatchObject({ width: 1280, touch: false });
      const phone = await host.act(contextId, {
        kind: "resize",
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 3,
        mobile: true,
        touch: true,
        colorScheme: "dark",
      });
      expect(phone.emulation).toEqual({
        width: 390,
        height: 844,
        deviceScaleFactor: 3,
        touch: true,
        colorScheme: "dark",
      });
      expect(await page.evaluate(() => matchMedia("(prefers-color-scheme: dark)").matches)).toBe(
        true,
      );
      // The touch and color scheme outlive the action's own debugger attach.
      const tapped = await host.act(contextId, {
        kind: "click",
        target: "#tap",
        include: ["text"],
      });
      expect(tapped.extractedText).toMatch(/touchstart click/);
      expect(tapped.emulation).toBeUndefined();
      const light = await host.act(contextId, {
        kind: "resize",
        colorScheme: "light",
      });
      expect(light.emulation).toMatchObject({
        width: 390,
        touch: true,
        colorScheme: "light",
      });
      const restored = await host.act(contextId, { kind: "resize" });
      expect(restored.emulation).toEqual(baseline);
      expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(false);
      await page.close();
    });

    it("audits a page's accessibility with the fixed reader, finding each planted problem and no clean element", async () => {
      const { host, contextId, page } = await surface("/audit");
      const read = async () => {
        const observed = await host.act(contextId, { kind: "audit", auditKind: "accessibility" });
        if (observed.audit?.kind !== "accessibility") throw new Error("No accessibility audit.");
        return { observed, reading: observed.audit.reading };
      };
      const { observed, reading } = await read();
      expect(observed.url).toBe(`${origin}/audit`);
      const count = (rule: string) => reading.found.find((entry) => entry.rule === rule)?.count;
      expect(Object.fromEntries(reading.found.map((entry) => [entry.rule, entry.count]))).toEqual({
        "image-alt": 1,
        "button-name": 3,
        "link-name": 1,
        "field-name": 1,
        "heading-order": 1,
        "document-lang": 1,
        "duplicate-id-aria": 1,
        "focusable-hidden": 1,
        "color-contrast": 1,
      });
      const finding = (rule: string) => reading.findings.find((each) => each.rule === rule);
      expect(finding("image-alt")?.selector).toBe("#bare");
      // Text hidden inside a button names nothing; a hidden labelledby target does.
      expect(
        reading.findings.filter((each) => each.rule === "button-name").map((each) => each.selector),
      ).toEqual(["#icon", "#ghost", "#muted"]);
      expect(finding("link-name")?.selector).toBe("#empty");
      expect(finding("field-name")?.selector).toBe("#unlabelled");
      expect(finding("heading-order")?.detail).toEqual({ level: 3, previousLevel: 1 });
      expect(finding("duplicate-id-aria")?.detail).toEqual({ id: "hint", count: 2 });
      expect(finding("focusable-hidden")?.name).toBe("Hidden link");
      expect(finding("color-contrast")).toMatchObject({
        text: "Faint words",
        detail: { ratio: 2.32, required: 4.5, foreground: "#aaaaaa", background: "#ffffff" },
      });
      // The gradient, and the text inside a nearly transparent container.
      expect(reading.contrastNotMeasured).toBe(2);
      expect(reading.frames).toBe(1);
      expect(reading.touch).toBe(false);
      expect(count("target-size")).toBeUndefined();
      // On a touch device the crowded small buttons are found as well.
      await host.act(contextId, {
        kind: "resize",
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 3,
        mobile: true,
        touch: true,
      });
      const touched = await read();
      expect(touched.reading.touch).toBe(true);
      expect(
        touched.reading.findings
          .filter((each) => each.rule === "target-size")
          .map((each) => each.selector),
      ).toEqual(expect.arrayContaining(["#tiny-a", "#tiny-b"]));
      await host.act(contextId, { kind: "resize" });
      await page.close();
    });

    it("withholds the text typed into an editable field from findings, and judges slotted text against the slot's backdrop", async () => {
      const { host, contextId, page } = await surface("/audit-private");
      const observed = await host.act(contextId, { kind: "audit", auditKind: "accessibility" });
      if (observed.audit?.kind !== "accessibility") throw new Error("No accessibility audit.");
      const { reading } = observed.audit;
      const written = JSON.stringify(reading.findings);
      expect(written).not.toContain("secret");
      expect(written).not.toContain("Typed heading");
      expect(written).not.toContain("typed name");
      expect(
        reading.findings.filter((each) => each.rule === "color-contrast").map((each) => each.text),
      ).toEqual([undefined, "Slotted words"]);
      expect(reading.findings.find((each) => each.text === "Slotted words")?.detail).toMatchObject({
        foreground: "#555555",
        background: "#000000",
      });
      // A label taken from typed text is skipped; the link's own text names it.
      expect(reading.findings.find((each) => each.rule === "focusable-hidden")?.name).toBe(
        "Hidden link",
      );
      expect(reading.findings.find((each) => each.rule === "heading-order")).toMatchObject({
        role: "heading",
        detail: { level: 3, previousLevel: 1 },
      });
      // The text drawn through the half-transparent slot.
      expect(reading.contrastNotMeasured).toBe(1);
      await page.close();
    });

    it("reads a shadow root's slotted heading where the slot draws it, and judges a host's text in the slot's colours", async () => {
      const { host, contextId, page } = await surface("/audit-slots");
      const observed = await host.act(contextId, { kind: "audit", auditKind: "accessibility" });
      if (observed.audit?.kind !== "accessibility") throw new Error("No accessibility audit.");
      const { reading } = observed.audit;
      // h1, then the slotted h2, then the shadow root's h3: no level is skipped.
      expect(reading.findings.filter((each) => each.rule === "heading-order")).toEqual([]);
      expect(reading.findings.filter((each) => each.rule === "color-contrast")).toEqual([
        expect.objectContaining({
          text: "Host words",
          detail: expect.objectContaining({ foreground: "#555555", background: "#000000" }),
        }),
      ]);
      expect(reading.truncated).toBe(false);
      await page.close();
    });

    it("checks the spacing of every touch target the audit reads, past the first thousand", async () => {
      const { host, contextId, page } = await surface("/audit-targets");
      await host.act(contextId, {
        kind: "resize",
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 3,
        mobile: true,
        touch: true,
      });
      const observed = await host.act(contextId, { kind: "audit", auditKind: "accessibility" });
      if (observed.audit?.kind !== "accessibility") throw new Error("No accessibility audit.");
      const { reading } = observed.audit;
      expect(reading.touch).toBe(true);
      expect(reading.truncated).toBe(false);
      expect(
        reading.findings.filter((each) => each.rule === "target-size").map((each) => each.selector),
      ).toEqual(["#late-a", "#late-b"]);
      await host.act(contextId, { kind: "resize" });
      await page.close();
    });

    it("finds an unnamed control exactly where the browser computes no accessible name", async () => {
      const { host, contextId, page } = await surface("/audit-names");
      const observed = await host.act(contextId, { kind: "audit", auditKind: "accessibility" });
      if (observed.audit?.kind !== "accessibility") throw new Error("No accessibility audit.");
      const naming = new Set(["button-name", "link-name", "field-name", "image-alt"]);
      const flagged = observed.audit.reading.findings
        .filter((each) => naming.has(each.rule))
        .map((each) => each.selector.replace(/^#/, ""));
      const cdp = await page.context().newCDPSession(page);
      const { root } = await cdp.send("DOM.getDocument", { depth: -1 });
      const { nodeIds } = await cdp.send("DOM.querySelectorAll", {
        nodeId: root.nodeId,
        selector: "[data-control]",
      });
      const unnamed: string[] = [];
      for (const nodeId of nodeIds) {
        const { node } = await cdp.send("DOM.describeNode", { nodeId });
        const id = node.attributes?.[(node.attributes?.indexOf("id") ?? 0) + 1] ?? "";
        const { nodes } = await cdp.send("Accessibility.getPartialAXTree", {
          nodeId,
          fetchRelatives: false,
        });
        const name: unknown = nodes[0]?.name?.value;
        if (typeof name !== "string" || name.trim() === "") unnamed.push(id);
      }
      await cdp.detach();
      // The browser's own "Submit" for an image button and "Choose File" for a
      // file field name the action, not the image or the field, so the audit
      // still asks the author for one.
      expect(flagged.toSorted()).toEqual([...unnamed, "img", "file"].toSorted());
      expect(unnamed.toSorted()).toEqual(
        [
          "sube",
          "subs",
          "rese",
          "btn",
          "b",
          "sum",
          "im",
          "sel",
          "selp",
          "ta",
          "txt",
          "lb",
          "al",
          "chk",
          "a",
        ].toSorted(),
      );
      await page.close();
    });

    it("measures text only against a background the browser paints, and counts the rest as not measured", async () => {
      const { host, contextId, page } = await surface("/audit-paint");
      const observed = await host.act(contextId, { kind: "audit", auditKind: "accessibility" });
      if (observed.audit?.kind !== "accessibility") throw new Error("No accessibility audit.");
      const { reading } = observed.audit;
      // A `display: contents` or hidden wrapper paints nothing behind the readable text.
      expect(reading.findings.filter((each) => each.rule === "color-contrast")).toEqual([]);
      // The gradient, the clipped, pseudo-element, backdrop-filtered, masked,
      // blended, and filtered text.
      expect(reading.contrastNotMeasured).toBe(7);
      await page.close();
    });

    it("audits only the elements it reads on a page larger than its bound", async () => {
      const { host, contextId, page } = await surface("/audit-large");
      const observed = await host.act(contextId, { kind: "audit", auditKind: "accessibility" });
      if (observed.audit?.kind !== "accessibility") throw new Error("No accessibility audit.");
      expect(observed.audit.reading.truncated).toBe(true);
      expect(observed.audit.reading.found).toEqual([]);
      await page.close();
    });

    it("audits a page's load from the browser's own record without reloading it", async () => {
      const { host, contextId, page, view } = await surface("/perf");
      await page.waitForFunction(() => document.getElementById("above")?.style.height === "120px");
      await new Promise((resolve) => setTimeout(resolve, 200));
      const marker = await page.evaluate(() => {
        Reflect.set(window, "auditMarker", "kept");
        return performance.timeOrigin;
      });
      const observed = await host.act(contextId, { kind: "audit", auditKind: "performance" });
      if (observed.audit?.kind !== "performance") throw new Error("No performance audit.");
      const { reading, counters } = observed.audit;
      expect(reading.navigation?.responseStart).toBeGreaterThan(0);
      expect(reading.firstContentfulPaint).toBeGreaterThan(0);
      expect(reading.largestContentfulPaint?.startTime).toBeGreaterThan(0);
      expect(reading.longTasks?.some((task) => task.duration >= 150)).toBe(true);
      expect(reading.layoutShifts?.some((shift) => shift.value > 0)).toBe(true);
      expect(reading.resources.map((resource) => resource.url)).toContain(
        `${origin}/pixel.svg?token=s3cret`,
      );
      expect(counters).toMatchObject({ status: "read", domNodes: expect.any(Number) });
      // The same document: nothing navigated or reloaded it.
      expect(
        await page.evaluate(() => [Reflect.get(window, "auditMarker"), performance.timeOrigin]),
      ).toEqual(["kept", marker]);
      // Someone else's developer tools: the timeline is still read, the counters are not.
      view.webContents.debugger.attach("1.3");
      const held = await host.act(contextId, { kind: "audit", auditKind: "performance" });
      expect(held.audit).toMatchObject({
        kind: "performance",
        counters: { status: "unavailable" },
        reading: { firstContentfulPaint: expect.any(Number) },
      });
      expect(view.webContents.debugger.isAttached()).toBe(true);
      await page.close();
    });

    it("forgets touch the page lost when its debugger attachment was dropped", async () => {
      const { host, contextId, page, view } = await surface("/device");
      await host.act(contextId, { kind: "resize", touch: true });
      // Developer tools opening on the view replace the agent's attachment.
      view.webContents.debugger.detach();
      // This stand-in ends the protocol session asynchronously; Electron's is immediate.
      await new Promise((resolve) => setTimeout(resolve, 300));
      const clicked = await host.act(contextId, {
        kind: "click",
        target: "#tap",
        include: ["text"],
      });
      expect(clicked.extractedText).toMatch(/click/);
      expect(clicked.extractedText).not.toMatch(/touchstart/);
      const again = await host.act(contextId, { kind: "resize", touch: true });
      expect(again.emulation).toMatchObject({ touch: true });
      await host.act(contextId, { kind: "resize" });
      expect(view.webContents.debugger.isAttached()).toBe(false);
      await page.close();
    });

    it("leaves device emulation alone when someone else's developer tools hold the page", async () => {
      const { host, contextId, page, view } = await surface("/device");
      // Someone else's debugger: attached before the agent's action begins.
      view.webContents.debugger.attach("1.3");
      await expect(host.act(contextId, { kind: "resize", touch: true })).rejects.toThrow(
        /already in use/,
      );
      await expect(host.act(contextId, { kind: "resize", colorScheme: "dark" })).rejects.toThrow(
        /already in use/,
      );
      expect(view.webContents.debugger.isAttached()).toBe(true);
      expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(false);
      // A size needs no debugger, so it still applies.
      const sized = await host.act(contextId, {
        kind: "resize",
        viewport: { width: 600, height: 800 },
      });
      expect(sized.emulation).toMatchObject({ width: 600 });
      await page.close();
    });

    it("waits for conditions, settles after an action, answers dialogs, and resizes", async () => {
      const { host, contextId, page } = await surface("/slow");
      await host.act(contextId, { kind: "click", target: "#go" });
      await host.act(contextId, {
        kind: "wait",
        waitFor: {
          conditions: [
            { kind: "text", text: "Saved at last", present: true },
            { kind: "element", target: "#go", state: "disabled" },
          ],
          match: "all",
          timeoutMs: 5_000,
        },
      });
      await expect(
        host.act(contextId, {
          kind: "wait",
          waitFor: {
            conditions: [{ kind: "text", text: "Never there", present: true }],
            match: "all",
            timeoutMs: 300,
          },
        }),
      ).rejects.toThrow(/timed out after 300 ms/);
      expect((await host.act(contextId, { kind: "click", target: "#later" })).title).toBe(
        "Settled",
      );
      const asked = await host.act(contextId, {
        kind: "click",
        target: "#ask",
      });
      expect(asked.title).toBe("Kept");
      expect(asked.dialogs).toEqual([
        { type: "confirm", message: "Delete everything?", answer: "dismissed", answeredBy: "rule" },
        { type: "alert", message: "kept", answer: "accepted", answeredBy: "rule" },
      ]);
      const narrow = await host.act(contextId, {
        kind: "resize",
        viewport: { width: 390, height: 844 },
        include: ["text"],
      });
      expect(narrow.extractedText).toContain("Width 390");
      const restored = await host.act(contextId, {
        kind: "resize",
        include: ["text"],
      });
      expect(restored.extractedText).toContain("Width 1280");
      await page.close();
    });

    it("answers a dialog the very first page raises as it loads, and one a new tab raises", async () => {
      const { host, contextId, page, opened } = await surface("/greets", 3);
      expect(opened.dialogs).toEqual([
        { type: "alert", message: "Welcome", answer: "accepted", answeredBy: "rule" },
      ]);
      expect(opened.title).toBe("Greeted");
      const tabs = await host.act(contextId, {
        kind: "tab-open",
        target: `${origin}/greets`,
      });
      expect(tabs.dialogs).toEqual([
        { type: "alert", message: "Welcome", answer: "accepted", answeredBy: "rule" },
      ]);
      expect(tabs.tabs?.[1]).toMatchObject({ title: "Greeted", active: true });
      await page.close();
    });

    it("lets two threads' pages work at once: one waits on its page while the other acts", async () => {
      const { host, first, second, firstPage, close } = await twoThreads("/slow", "/form");
      const finished: string[] = [];
      // The first thread waits for text that only appears once the test says so,
      // after the second thread has finished. If the host held one action at a
      // time across surfaces, the second thread's actions would queue behind
      // this wait and the test would stall to its timeout.
      const waiting = host
        .act(first, {
          kind: "wait",
          waitFor: {
            conditions: [{ kind: "text", text: "Released", present: true }],
            match: "all",
            timeoutMs: 20_000,
          },
        })
        .then((observed) => (finished.push("first-wait"), observed));
      // Behind the wait on its own page, the first thread's next action queues.
      const queued = host
        .act(first, { kind: "extract-text" })
        .then((observed) => (finished.push("first-queued"), observed));

      await host.act(second, { kind: "type", target: "#name", value: "Ada" });
      const saved = await host.act(second, { kind: "click", target: "#save" });
      finished.push("second-done");
      expect(saved.title).toBe("Saved Ada");
      expect(finished).toEqual(["second-done"]);

      await firstPage.evaluate(() => {
        const note = document.createElement("p");
        note.textContent = "Released";
        document.body.append(note);
      });
      await waiting;
      const afterQueue = await queued;
      expect(finished).toEqual(["second-done", "first-wait", "first-queued"]);
      // Each action reached its own page, never the other's.
      expect(afterQueue.url).toBe(`${origin}/slow`);
      expect(afterQueue.extractedText).toContain("Released");
      expect((await host.act(second, { kind: "extract-text" })).url).toBe(`${origin}/form`);
      await close();
    });

    it("interleaves actions of two pages without crossing them", async () => {
      const { host, first, second, close } = await twoThreads("/controls", "/form");
      const rounds = Array.from({ length: 4 }, (_, round) => round);
      const results = await Promise.all(
        rounds.flatMap((round) => [
          host.act(first, {
            kind: "select",
            target: "#size",
            value: round % 2 === 0 ? "Large" : "Small",
          }),
          host.act(second, { kind: "click", target: "#save" }),
        ]),
      );
      const own = (observed: { readonly url?: string }, path: string) =>
        observed.url === `${origin}${path}`;
      expect(results.filter((observed) => own(observed, "/controls"))).toHaveLength(4);
      expect(results.filter((observed) => own(observed, "/form"))).toHaveLength(4);
      // Each page kept its own actions in the order they were asked.
      expect((await host.act(first, { kind: "extract-text" })).title).toBe("Size s");
      expect((await host.act(second, { kind: "extract-text" })).title).toBe("Saved");
      await close();
    });

    it("keeps each context's tabs to its own thread, however a tab id is guessed", async () => {
      const { host, first, second, firstOwner, secondOwner, close } = await twoThreads(
        "/slow",
        "/form",
      );
      await host.act(first, { kind: "tab-open", target: `${origin}/other` });
      const firstTabs = (await host.act(first, { kind: "tab-list" })).tabs ?? [];
      expect(firstTabs).toHaveLength(2);
      const frontBefore = firstTabs.find((tab) => tab.active)?.tabId;

      // The second thread has one tab. The first thread's second tab is none of its.
      expect((await host.act(second, { kind: "tab-list" })).tabs).toHaveLength(1);
      await expect(host.act(second, { kind: "tab-select", tabId: "t2" })).rejects.toThrow();
      await expect(host.act(second, { kind: "tab-close", tabId: "t2" })).rejects.toThrow();
      // The first thread's real, host-side tab id is no tab of the second.
      const hostTabId = host.state(first).tabs?.[0]?.tabId;
      await expect(
        host.tabCommand(second, secondOwner, {
          kind: "select",
          tabId: hostTabId ?? "x",
        }),
      ).rejects.toThrow(/unknown/);
      // A tab command names its owner: the first thread's owner is no owner of the second.
      await expect(host.tabCommand(second, firstOwner, { kind: "open" })).rejects.toThrow(
        /does not own/,
      );

      expect((await host.act(second, { kind: "tab-list" })).tabs).toHaveLength(1);
      const firstAfter = (await host.act(first, { kind: "tab-list" })).tabs ?? [];
      expect(firstAfter).toHaveLength(2);
      expect(firstAfter.find((tab) => tab.active)?.tabId).toBe(frontBefore);
      await close();
    });

    it("reports a dialog answered during an action that then failed with the next answer", async () => {
      const { host, contextId, page } = await surface("/slow");
      await host.act(contextId, { kind: "click", target: "#late" });
      await expect(
        host.act(contextId, {
          kind: "wait",
          waitFor: {
            conditions: [{ kind: "text", text: "Never there", present: true }],
            match: "all",
            timeoutMs: 2_000,
          },
        }),
      ).rejects.toThrow(/timed out/);
      const next = await host.act(contextId, { kind: "extract-text" });
      expect(next.dialogs).toEqual([
        { type: "alert", message: "late news", answer: "accepted", answeredBy: "rule" },
      ]);
      await page.close();
    });

    describe("downloads", () => {
      it("blocks a download the page starts unless an agent action holds it", async () => {
        const root = await mkdtemp(join(tmpdir(), "octant-desktop-downloads-"));
        const { host, contextId, page } = await surface("/downloads", 1, undefined, root);
        const observed = await host.act(contextId, { kind: "snapshot" });
        const report = entry(observed.snapshotRefs, "Report");
        // Without "hold", as when the switch is off or the person drives: blocked.
        const blocked = await host.act(contextId, { kind: "click", target: report.selector });
        expect(blocked.downloads).toBeUndefined();
        // After the action ended, the page starting one is blocked as well.
        await page.evaluate(() => document.getElementById("report")?.click());
        await new Promise((resolve) => setTimeout(resolve, 500));
        expect(host.claimDownload(contextId, "d1")).toBeUndefined();
        await page.close();
        await rm(root, { recursive: true, force: true });
      });

      it("holds a download during an agent action, with its real bytes, and discards it", async () => {
        const root = await mkdtemp(join(tmpdir(), "octant-desktop-downloads-"));
        const { host, contextId, page } = await surface("/downloads", 1, undefined, root);
        const observed = await host.act(contextId, { kind: "snapshot" });
        const clicked = await host.act(contextId, {
          kind: "click",
          target: entry(observed.snapshotRefs, "Report").selector,
          downloads: "hold",
        });
        expect(clicked.downloads).toEqual([
          {
            state: "held",
            downloadId: "d1",
            name: "report.pdf",
            sizeBytes: PDF_BYTES.length,
            mediaType: "application/pdf",
          },
        ]);
        const path = host.claimDownload(contextId, "d1");
        expect(path?.startsWith(root)).toBe(true);
        expect(readFileSync(path ?? "")).toEqual(PDF_BYTES);
        // Reported once.
        const next = await host.act(contextId, { kind: "extract-text" });
        expect(next.downloads).toBeUndefined();
        await host.discardDownload(contextId, "d1");
        expect(existsSync(path ?? "")).toBe(false);
        expect(host.claimDownload(contextId, "d1")).toBeUndefined();
        await page.close();
        await rm(root, { recursive: true, force: true });
      });

      it("deletes what a context holds when it closes", async () => {
        const root = await mkdtemp(join(tmpdir(), "octant-desktop-downloads-"));
        const { host, contextId, page } = await surface("/downloads", 1, undefined, root);
        const observed = await host.act(contextId, { kind: "snapshot" });
        await host.act(contextId, {
          kind: "click",
          target: entry(observed.snapshotRefs, "Notes").selector,
          downloads: "hold",
        });
        const path = host.claimDownload(contextId, "d1");
        expect(existsSync(path ?? "")).toBe(true);
        await host.closeAll();
        expect(existsSync(path ?? "")).toBe(false);
        await page.close().catch(() => undefined);
        await rm(root, { recursive: true, force: true });
      });
    });

    describe("picking inside frames", () => {
      const pickAt = async (path: string, x: number, y: number, readsSignInPages = false) => {
        const f = await surface(path);
        f.host.attach(
          f.contextId,
          f.owner,
          {
            contentView: { addChildView: () => undefined, removeChildView: () => undefined },
            isDestroyed: () => false,
            webContents: { send: () => undefined },
          },
          { x: 0, y: 0, ...(f.page.viewportSize() ?? { width: 1280, height: 720 }) },
        );
        try {
          f.host.setPointSelection(f.contextId, f.owner, true, crypto.randomUUID(), true);
          f.personPoint(x, y);
          const selected = f.host.state(f.contextId).pointSelection;
          if (selected?.status !== "selected") throw Error("Host point receipt missing");
          return await f.host.describePoint(
            f.contextId,
            selected.point,
            new AbortController().signal,
            selected.selectionId,
            true,
            readsSignInPages ? { readsSignInPages: true } : undefined,
          );
        } finally {
          await f.host.closeAll();
          await f.page.close();
        }
      };

      it("picks a button inside a same-site frame", async () => {
        const result = await pickAt("/pick-frame-same", 120, 90);
        expect(result).toMatchObject({
          status: "described",
          element: { selector: "#frame-buy" },
          markup: { html: '<button id="frame-buy">Buy</button>' },
          frameUrl: `${origin}/pick-frame-child`,
        });
      });

      it("picks a button inside a frame on another site", async () => {
        const result = await pickAt("/pick-frame-other", 120, 90);
        expect(result).toMatchObject({
          status: "described",
          element: { selector: "#frame-buy" },
          frameUrl: expect.stringMatching(
            /^http:\/\/localhost:\d+\/pick-frame-child\?token=redacted$/,
          ),
        });
      });

      it("picks a button on a page whose frame holds a sign-in field and adds no field value", async () => {
        // Under Strict (no skip asked for), the sign-in field still refuses the read.
        expect(await pickAt("/pick-frame-signin", 70, 40)).toEqual({
          status: "unavailable",
          reason: "observation-paused",
        });
        const top = await pickAt("/pick-frame-signin", 70, 40, true);
        expect(top).toMatchObject({ status: "described", element: { selector: "#top-help" } });
        const inFrame = await pickAt("/pick-frame-signin", 260, 60, true);
        expect(inFrame).toMatchObject({ status: "described" });
        for (const result of [top, inFrame])
          expect(JSON.stringify(result)).not.toMatch(/fixture-private-(?:user|password)/);
      });
    });

    it("names the component and source of a picked element and never calls a page getter", async () => {
      const f = await surface("/feedback-component");
      try {
        f.host.attach(
          f.contextId,
          f.owner,
          {
            contentView: { addChildView: () => undefined, removeChildView: () => undefined },
            isDestroyed: () => false,
            webContents: { send: () => undefined },
          },
          { x: 0, y: 0, ...(f.page.viewportSize() ?? { width: 1280, height: 720 }) },
        );
        const pick = async (x: number, y: number) => {
          f.host.setPointSelection(f.contextId, f.owner, true, crypto.randomUUID());
          f.personPoint(x, y);
          const selected = f.host.state(f.contextId).pointSelection;
          if (selected?.status !== "selected") throw Error("Host point receipt missing");
          return f.host.describePoint(
            f.contextId,
            selected.point,
            new AbortController().signal,
            selected.selectionId,
            true,
            { componentRead: { propertyReads: 32, depth: 8 } },
          );
        };
        expect(await pick(160, 125)).toMatchObject({
          status: "described",
          component: {
            framework: "vue",
            name: "SaveButton",
            source: { file: "/src/components/SaveButton.vue" },
          },
        });
        expect(await pick(360, 125)).toMatchObject({
          status: "described",
          component: {
            framework: "svelte",
            name: "+page",
            source: { file: "src/routes/+page.svelte", line: 14, column: 3 },
          },
        });
        expect(await pick(560, 125)).toMatchObject({
          status: "described",
          component: {
            framework: "svelte",
            name: "Btn",
            source: { file: "src/Btn.svelte", line: 3, column: 3 },
          },
        });
        expect(await f.page.evaluate(() => Reflect.get(window, "getterCalls"))).toBe(0);
      } finally {
        await f.host.closeAll();
        await f.page.close();
      }
    });

    /** Pick the fixture's React button twice, as one person might. */
    const pickReactTwice = async (f: Awaited<ReturnType<typeof surface>>) => {
      f.host.attach(
        f.contextId,
        f.owner,
        {
          contentView: { addChildView: () => undefined, removeChildView: () => undefined },
          isDestroyed: () => false,
          webContents: { send: () => undefined },
        },
        { x: 0, y: 0, ...(f.page.viewportSize() ?? { width: 1280, height: 720 }) },
      );
      const pick = async () => {
        f.host.setPointSelection(f.contextId, f.owner, true, crypto.randomUUID());
        f.personPoint(160, 125);
        const selected = f.host.state(f.contextId).pointSelection;
        if (selected?.status !== "selected") throw Error("Host point receipt missing");
        return f.host.describePoint(
          f.contextId,
          selected.point,
          new AbortController().signal,
          selected.selectionId,
          true,
          { componentRead: { propertyReads: 32, depth: 8 } },
        );
      };
      return [await pick(), await pick()] as const;
    };

    it("names a React component and runs the page's stack hook at most once per fiber", async () => {
      const f = await surface("/feedback-react");
      try {
        const expected = {
          status: "described",
          component: {
            framework: "react",
            name: "CheckoutButton",
            source: { file: "/src/Checkout.js", line: 3, column: 22 },
          },
        };
        for (const picked of await pickReactTwice(f)) expect(picked).toMatchObject(expected);
        expect(
          await f.page.evaluate(() => Reflect.get(window, "stackHookCalls")),
        ).toBeLessThanOrEqual(1);
      } finally {
        await f.host.closeAll();
        await f.page.close();
      }
    });

    it("reads a React component's file and line from its stack text when no frames were recorded", async () => {
      // The desktop attaches its debugger only for a read, so the page made its
      // error with no debugger recording stacks. Playwright records from a
      // page's first script, so this Chrome loads the page on its own and the
      // shared capture sequence attaches over the raw protocol afterwards.
      // Every wait shares one deadline well inside the test's own, so the
      // cleanup below always runs.
      const deadline = AbortSignal.timeout(20_000);
      const bounded = <T>(work: Promise<T>) =>
        new Promise<T>((resolve, reject) => {
          const expire = () => reject(new Error("The unrecorded-stack Chrome did not answer."));
          if (deadline.aborted) expire();
          deadline.addEventListener("abort", expire, { once: true });
          work.then(resolve, reject).finally(() => deadline.removeEventListener("abort", expire));
        });
      const pause = () => bounded(new Promise((resolve) => setTimeout(resolve, 50)));
      const profile = await mkdtemp(join(tmpdir(), "octant-unrecorded-stack-"));
      const started = spawn(
        chrome ?? "",
        [
          "--headless=new",
          // As Playwright starts the harness's Chrome.
          "--no-sandbox",
          "--remote-debugging-port=0",
          `--user-data-dir=${profile}`,
          "--no-first-run",
          "--no-default-browser-check",
          "--window-size=1280,720",
          `${origin}/feedback-react`,
        ],
        { stdio: ["ignore", "ignore", "pipe"] },
      );
      // A spawn that fails emits `error` and never `exit`.
      const ended = new Promise<void>((resolve) => {
        started.once("exit", () => resolve());
        started.once("error", () => resolve());
      });
      let socket: WebSocket | undefined;
      try {
        const address = await bounded(
          new Promise<string>((resolve, reject) => {
            let output = "";
            started.stderr.on("data", (chunk: Buffer) => {
              output += chunk.toString();
              // Only Chrome's own whole line: a chunk can end partway through it.
              const found = /DevTools listening on (ws:\/\/\S+)\r?\n/.exec(output);
              if (found?.[1] !== undefined) resolve(found[1]);
            });
            void ended.then(() => reject(new Error("Chrome exited before listening.")));
          }),
        );
        const opened = new WebSocket(address);
        socket = opened;
        await bounded(
          new Promise((resolve, reject) => {
            opened.addEventListener("open", resolve, { once: true });
            opened.addEventListener("error", reject, { once: true });
          }),
        );
        let id = 0;
        const replies = new Map<number, (reply: Record<string, unknown>) => void>();
        opened.addEventListener("message", (event) => {
          const reply = JSON.parse(String(event.data)) as Record<string, unknown>;
          const settle = typeof reply.id === "number" ? replies.get(reply.id) : undefined;
          if (typeof settle === "function") settle(reply);
        });
        const raw = (method: string, params: object = {}, sessionId?: string) =>
          bounded(
            new Promise<Record<string, unknown>>((resolve, reject) => {
              id += 1;
              replies.set(id, (reply) =>
                reply.error === undefined
                  ? resolve((reply.result ?? {}) as Record<string, unknown>)
                  : reject(new Error(JSON.stringify(reply.error))),
              );
              opened.send(
                JSON.stringify({
                  id,
                  method,
                  params,
                  ...(sessionId === undefined ? {} : { sessionId }),
                }),
              );
            }),
          );
        let target: string | undefined;
        while (target === undefined) {
          const { targetInfos } = (await raw("Target.getTargets")) as {
            targetInfos: ReadonlyArray<{ type: string; url: string; targetId: string }>;
          };
          target = targetInfos.find(
            (info) => info.type === "page" && info.url.endsWith("/feedback-react"),
          )?.targetId;
          if (target === undefined) await pause();
        }
        const { sessionId } = (await raw("Target.attachToTarget", {
          targetId: target,
          flatten: true,
        })) as { sessionId: string };
        const page = async (expression: string) =>
          (
            (await raw("Runtime.evaluate", { expression, returnByValue: true }, sessionId))
              .result as { value?: unknown }
          ).value;
        // The target names the address it is loading before that document
        // commits, and the blank document before it is already "complete".
        // Wait for the fixture's own document to finish loading; a call the
        // commit cuts off answers an error, and is asked again.
        const ready = () =>
          page(
            'location.pathname === "/feedback-react" && document.readyState === "complete"',
          ).catch((error: unknown) => {
            if (deadline.aborted) throw error;
            return false;
          });
        while ((await ready()) !== true) await pause();
        const viewport = (await page("[innerWidth, innerHeight]")) as [number, number];
        const port: BrowserFeedbackCapturePort = {
          send: (method, parameters, session) =>
            raw(method, parameters ?? {}, session ?? sessionId),
          sensitive: async () => false,
          current: () => true,
          admits: pickReadsAddress,
          digest: (value) => createHash("sha256").update(value).digest("hex"),
        };
        const point = { x: 160 / viewport[0], y: 125 / viewport[1] };
        for (let pick = 0; pick < 2; pick += 1) {
          const picked = await captureBrowserFeedbackPoint(port, point, deadline, true, {
            propertyReads: 32,
            depth: 8,
          });
          expect(picked).toMatchObject({
            status: "described",
            component: {
              framework: "react",
              name: "CheckoutButton",
              source: { file: "/src/Checkout.js", line: 3 },
            },
          });
          // Only the file and line come from the text.
          expect(picked.status === "described" && picked.component?.source?.column).toBeUndefined();
        }
        expect(await page("window.stackHookCalls")).toBeLessThanOrEqual(1);
      } finally {
        socket?.close();
        // Ask Chrome to quit, then force it after five seconds.
        const settled = (ms: number) =>
          Promise.race([
            ended.then(() => true),
            new Promise<boolean>((resolve) => setTimeout(() => resolve(false), ms)),
          ]);
        started.kill("SIGTERM");
        if (!(await settled(5_000))) {
          started.kill("SIGKILL");
          await settled(5_000);
        }
        await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      }
    }, 60_000);

    it.each([
      "/feedback",
      "/feedback-frame",
      "/feedback-closed",
      "/feedback-open",
      "/feedback-rich",
      "/login",
    ])("captures bounded feedback context/crop against a real page: %s", async (path) => {
      const f = await surface(path);
      try {
        // Use the real content viewport rather than Playwright's emulated window
        // size; a native view's declared bounds must match the captured document.
        const sizing = await f.page.context().newCDPSession(f.page);
        await sizing.send("Emulation.clearDeviceMetricsOverride");
        await sizing.send("Page.captureScreenshot", {
          format: "jpeg",
          captureBeyondViewport: false,
        });
        const metrics = await sizing.send("Page.getLayoutMetrics");
        const viewport = {
          width: metrics.cssVisualViewport.clientWidth,
          height: metrics.cssVisualViewport.clientHeight,
        };
        await sizing.detach();
        f.host.attach(
          f.contextId,
          f.owner,
          {
            contentView: { addChildView: () => undefined, removeChildView: () => undefined },
            isDestroyed: () => false,
            webContents: { send: () => undefined },
          },
          { x: 0, y: 0, ...viewport },
        );
        f.host.setPointSelection(f.contextId, f.owner, true, crypto.randomUUID());
        f.personPoint(path === "/feedback-frame" ? 20 : 160, path === "/feedback-frame" ? 20 : 125);
        const selected = f.host.state(f.contextId).pointSelection;
        if (selected?.status !== "selected") throw Error("Host point receipt missing");
        const result = await f.host.describePoint(
          f.contextId,
          selected.point,
          new AbortController().signal,
          selected.selectionId,
        );
        if (path === "/login") {
          expect(result).toEqual({ status: "unavailable", reason: "observation-paused" });
          return;
        }
        if (result.status !== "described")
          throw Error(`Real point capture refused: ${JSON.stringify(result)}`);
        expect(result.element.context?.captureId).toMatch(/^[a-f0-9]{64}$/);
        expect(result.element.context?.viewport).toEqual(viewport);
        expect(result.element.context?.omissions).toContain("form-values-excluded");
        if (path === "/feedback-open" || path === "/feedback-rich") {
          expect(result.element.selector).toBe("#feedback-save");
          expect(result.cropDataUrl).toBeUndefined();
          expect(
            result.element.context?.omissions.some((reason) => reason.startsWith("crop-withheld")),
          ).toBe(true);
          expect(JSON.stringify(result)).not.toContain("fixture-private-");
        } else if (path === "/feedback-frame" || path === "/feedback-closed") {
          expect(result.element.selector).toBe("#feedback-container");
          expect(result.cropDataUrl).toBeUndefined();
          expect(result.element.context?.omissions).toContain(
            "crop-withheld-for-uninspected-region",
          );
        } else {
          expect(result.element.selector).toBe("#feedback-save");
          expect(result.element.text).toBe("Save changes");
          // A note's read carries no markup; only the element picker asks for it.
          expect(result.markup).toBeUndefined();
          f.host.setPointSelection(f.contextId, f.owner, true, crypto.randomUUID());
          f.personPoint(160, 125);
          const picking = f.host.state(f.contextId).pointSelection;
          if (picking?.status !== "selected") throw Error("Host point receipt missing");
          const picked = await f.host.describePoint(
            f.contextId,
            picking.point,
            new AbortController().signal,
            picking.selectionId,
            true,
          );
          if (picked.status !== "described") throw Error("Real element pick refused");
          expect(picked.markup).toEqual({
            html: '<button id="feedback-save">Save changes</button>',
            truncated: false,
          });
          expect(result.element.context?.styles).toContainEqual({
            property: "color",
            value: "rgb(10, 20, 30)",
          });
          expect(result.cropDataUrl).toMatch(/^data:image\/jpeg;base64,/);
        }
      } finally {
        await f.host.closeAll();
        await f.page.close();
      }
    });
  },
);
