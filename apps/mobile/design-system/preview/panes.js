/* The window: a list, the page opened from it, a thread's side panes, and the
   controls. A wide window shows them side by side, a narrow one the opened page
   or its list. Folding only changes what is on screen: every list and page
   keeps its place, draft and attachments. */

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) =>
  String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
const clamp = (n, low, high) => Math.min(high, Math.max(low, n));

const phone = $(".phone");
const viewport = $("#viewport");
const tabbarEl = $("#tabbar");

viewport.innerHTML = `
  <div class="shell">
    <section class="list-col" id="list-col"></section>
    <section class="stage-col" id="stage-col"></section>
    <button class="scrim" data-toggle-list aria-label="Hide sidebar"></button>
    <aside class="insp-col" id="insp-col" aria-label="Views and panes"></aside>
    <nav class="controls" id="controls" aria-label="Places"></nav>
  </div>
  <div class="device-layer" id="device-layer"></div>`;

const listCol = $("#list-col");
const stageCol = $("#stage-col");

/* ---------- frames ---------- */

/* Label, width, height, and the safe area at the top, right and bottom, in
   points. Each stands for a kind of window, not for one device. */
const FRAMES = {
  phone: { upright: ["Upright", 402, 874, [62, 0, 34]] },
  ipad: {
    landscape: ["Landscape", 1210, 834, [24, 0, 20]],
    portrait: ["Portrait", 834, 1210, [24, 0, 20]],
  },
  android: { upright: ["Upright", 412, 915, [24, 0, 24]] },
  duo: {
    folded: ["Folded", 466, 669, [0, 84, 21]],
    unfolded: ["Unfolded", 951, 669, [0, 84, 21]],
    upright: ["Unfolded, upright", 669, 951, [82, 0, 34]],
  },
  androidfold: {
    folded: ["Folded", 412, 915, [36, 0, 24]],
    unfolded: ["Unfolded", 852, 883, [36, 0, 24]],
  },
};
const orOwn = (table, key, fallback) => (Object.hasOwn(table, key ?? "") ? key : fallback);

let deviceMode = orOwn(FRAMES, localStorage.getItem("octant-mock-device"), "phone");
let posture = localStorage.getItem("octant-mock-posture");
const postures = () => FRAMES[deviceMode];
const settlePosture = () => {
  posture = orOwn(postures(), posture, Object.keys(postures())[0]);
};
settlePosture();
const isAndroid = () => deviceMode === "android" || deviceMode === "androidfold";

/* ---------- places and pages ---------- */

const PLACES = [
  { key: "threads", label: "Threads", icon: "messages-square" },
  { key: "inbox", label: "Inbox", icon: "inbox" },
  { key: "prs", label: "Pull requests", icon: "git-pull-request" },
  { key: "bots", label: "Bots", icon: "bot" },
];
let botsOn = localStorage.getItem("octant-mock-bots") === "1";
const visiblePlaces = () => PLACES.filter((p) => p.key !== "bots" || botsOn);

/* Each place keeps one list. Threads and Inbox share a desk, so the open thread
   stays when the list beside it changes. Settings lies over any of them. */
let place = "threads";
const lists = {};
const desks = { threads: [], prs: [], bots: [], over: [] };
const deskOf = (key) => desks[key === "inbox" ? "threads" : key];
const OVER = new Set(["settings", "computer", "pair"]);
const CONVERSATIONS = new Set(["thread", "pr", "bot"]);
const HOME_OF = new Map([
  ["thread", "threads"],
  ["pr", "prs"],
  ["bot", "bots"],
]);

/* What the stage shows in a wide window while nothing is open on it. */
const GROUND_OF = { threads: "overview", inbox: "overview", prs: "no-pr", bots: "no-bot" };
const grounds = {};

let deviceRoute = null;
let listHidden = false;
let drawerOpen = false;
let sidePanes = false;
let listWidth = null;

const DEVICE_PAGES = new Set(["lock", "homescreen", "android-notification"]);

function parseRoute(hash) {
  const h = (hash || "").replace(/^#\/?/, "") || "threads";
  const [name, arg] = h.split("/");
  return { name, arg, route: arg ? `${name}/${arg}` : name };
}
const isPlace = (r) => PLACES.some((p) => p.key === parseRoute(r).name);
const isDevicePage = (r) => DEVICE_PAGES.has(parseRoute(r).name);

/* Every page over the list, the one on top last. */
const stackNow = () => [...deskOf(place), ...desks.over];
const topPage = () => stackNow().at(-1);
const kindOf = (s) => (s ? parseRoute(s.route).name : null);
const allPages = () => Object.values(desks).flat();
const allScreens = () => [...Object.values(lists), ...Object.values(grounds), ...allPages()];
const screenOf = (el) => {
  const node = el.closest(".screen");
  return allScreens().find((s) => s.el === node);
};

/* ---------- window shape ---------- */

/* The app's own column rules (src/navigation/columns.ts), for this frame. */
let win = {};
function measure() {
  const [, w, h, [top, right, bottom]] = postures()[posture];
  const wide = w >= 640;
  const inStrip = top === 0 && right >= 72;
  const inspecting = wide && w >= 980 && sidePanes && kindOf(topPage()) === "thread";
  const inspector = inspecting ? Math.round(clamp(w * 0.3, 300, 380)) : 0;
  const controls = inStrip ? right : 72 - (inspecting ? 0 : 8) + right;
  const room = w - controls - inspector;
  const overlays = wide && room < 660;
  const most = Math.min(480, room - (overlays ? 48 : 360));
  const wanted = listWidth ?? Math.min(clamp(w * 0.32, 300, 380), overlays ? w : room * 0.4);
  return {
    w,
    h,
    top,
    right,
    bottom,
    wide,
    inStrip,
    inspector,
    controls,
    overlays,
    most,
    list: Math.min(most, Math.max(300, Math.round(wanted))),
    head: wide && !isAndroid() ? Math.max(top, 16) : top,
    foot: Math.max(bottom + 8, 16),
  };
}
const inspectorFits = () => win.wide && win.w >= 980;

/* The frame shrinks to stand beside the panel in a small browser window. */
let zoom = 1;
function fitFrame() {
  const whole = win.w + 22;
  const beside = window.innerWidth - 340;
  zoom = whole <= beside ? 1 : beside >= 700 ? beside / whole : (window.innerWidth - 48) / whole;
  zoom = Math.min(1, zoom);
  phone.style.zoom = zoom;
}
/* A point in the browser window as a point in the frame. */
function inFrame(x, y) {
  const r = phone.getBoundingClientRect();
  return [(x - r.left) / zoom, (y - r.top) / zoom];
}

/* ---------- scroll position ---------- */

/* Text reflows when a column changes width, so the place is kept as the first
   visible item and how far into it the person had read, not as pixels. It holds
   until they scroll: a tall window may show the whole page, and the next one
   still opens where they were. */
const ANCHORS =
  ".transcript > *, .md > *, .trow, .notif-row, .prrow, .ghead, .shelf, .tiles, .set-row, .set-head, .prbody > *, .filecard";

function readPlace(s) {
  const sc = s.el.querySelector(":scope > .scroll");
  if (!sc || !sc.clientHeight) return;
  if (s.place && s.restoredTo === sc.scrollTop) return;
  if (sc.scrollTop < 1) {
    s.place = { start: true };
    return;
  }
  const atEnd = sc.scrollHeight - sc.scrollTop - sc.clientHeight < 4;
  if (atEnd && ["thread", "bot"].includes(kindOf(s))) {
    s.place = { end: true };
    return;
  }
  const top = sc.getBoundingClientRect().top;
  for (const el of sc.querySelectorAll(ANCHORS)) {
    if (el.matches(".md")) continue;
    const r = el.getBoundingClientRect();
    if (!r.height || r.bottom <= top + 1) continue;
    const into = top - r.top;
    s.place = { el, gap: into > 0 ? 0 : -into, read: into > 0 ? into / r.height : 0 };
    return;
  }
}

function restorePlace(s) {
  const sc = s.el.querySelector(":scope > .scroll");
  if (!sc || !sc.clientHeight || !s.place) return;
  const { start, end, el, gap, read } = s.place;
  if (start) sc.scrollTop = 0;
  else if (end) sc.scrollTop = sc.scrollHeight;
  else if (el.isConnected) {
    const r = el.getBoundingClientRect();
    const top = sc.getBoundingClientRect().top;
    sc.scrollTop += (r.top - top - (gap - read * r.height)) / zoom;
  }
  s.restoredTo = sc.scrollTop;
}

/* Change the layout and leave every list and page where the person was. */
function relayout(change = () => {}) {
  allScreens().forEach(readPlace);
  const active = document.activeElement;
  const caret = active?.matches?.(".composer input")
    ? [active.selectionStart, active.selectionEnd]
    : null;
  change();
  layoutWindow();
  if (caret && active.isConnected && active !== document.activeElement) {
    active.focus({ preventScroll: true });
    active.setSelectionRange(...caret);
  }
  allScreens().forEach(restorePlace);
}

/* ---------- layout ---------- */

function keepList(key) {
  if (lists[key]) return;
  lists[key] = { route: key, el: buildScreen(key) };
  listCol.appendChild(lists[key].el);
}
function keepGround(name) {
  if (grounds[name]) return;
  grounds[name] = { route: name, el: buildScreen(name) };
  stageCol.prepend(grounds[name].el);
}

/* A page that leads back somewhere says so. In a wide window the list beside a
   thread is the way back, so its header holds the sidebar's button instead. */
function hasBack(s, at) {
  const kind = kindOf(s);
  if (!win.wide) return s.route !== "settings";
  return (
    desks.over.includes(s) || kind === "list" || (at > 0 && !["new", "overview"].includes(kind))
  );
}

function layoutWindow() {
  win = measure();
  const stack = stackNow();
  const page = stack.at(-1);
  const kind = kindOf(page);
  if (!win.overlays) drawerOpen = false;
  const listShown = !win.wide ? !page : win.overlays ? drawerOpen : !listHidden;
  const barShown = !win.wide && !deviceRoute && !CONVERSATIONS.has(kind) && kind !== "new";

  const states = {
    wide: win.wide,
    narrow: !win.wide,
    "status-side": win.inStrip,
    android: isAndroid(),
    overlays: win.overlays,
    "list-shown": listShown,
    "has-insp": win.inspector > 0,
    "has-bar": barShown,
    "on-device-page": !!deviceRoute,
  };
  for (const [name, on] of Object.entries(states)) phone.classList.toggle(name, on);
  for (const name of ["w", "h", "top", "right", "bottom", "head", "foot", "list", "inspector"])
    phone.style.setProperty(`--${name}`, `${win[name]}px`);
  phone.style.setProperty("--controls", `${win.wide ? win.controls : 0}px`);
  fitFrame();

  keepList(place);
  for (const s of Object.values(lists)) {
    s.el.hidden = s.route !== place;
    s.el.classList.toggle("under", !win.wide && stack.length > 0);
  }
  listCol.inert = !listShown;

  const ground = win.wide && !page ? GROUND_OF[place] : null;
  if (ground) keepGround(ground);
  for (const s of Object.values(grounds)) s.el.hidden = s.route !== ground;

  for (const s of allPages()) {
    const at = stack.indexOf(s);
    const depth = at < 0 ? Infinity : stack.length - 1 - at;
    s.el.hidden = depth > (win.wide ? 0 : 1);
    s.el.inert = depth > 0;
    s.el.classList.toggle("under", depth === 1);
    s.el.classList.toggle("has-back", hasBack(s, at));
  }
  stageCol.inert = win.wide ? drawerOpen : !page;

  for (const b of $$("[data-toggle-list]", stageCol))
    b.setAttribute("aria-label", listShown ? "Hide sidebar" : "Show sidebar");
  markOpenRow();
  markStrips();
  renderControls();
  renderInspector();
  renderTabbar(barShown);
}

/* Redraw a strip of buttons only when it changed, and leave the keyboard on the
   button it was on. */
function draw(el, html) {
  if (el.drawn === html) return;
  const at = $$("button", el).indexOf(document.activeElement);
  el.innerHTML = html;
  el.drawn = html;
  if (at >= 0) $$("button", el)[at]?.focus({ preventScroll: true });
}

/* The row whose page is open beside the list. */
function markOpenRow() {
  const open = win.wide && deskOf(place).findLast((s) => CONVERSATIONS.has(kindOf(s)));
  for (const row of $$("[data-row]", listCol))
    row.classList.toggle("selected", !!open && row.dataset.row === open.route);
}

/* A strip of words fades at its edge while more of them lie past it. */
function markStrips() {
  for (const strip of $$(".strip", viewport))
    strip.classList.toggle("more", strip.scrollWidth - strip.clientWidth - strip.scrollLeft > 4);
}

function placeButtonsHTML() {
  const current = kindOf(desks.over[0]) === "settings" ? "settings" : place;
  const waiting = threadsIn("needs").length;
  return [...visiblePlaces(), { key: "settings", label: "Settings", icon: "settings" }]
    .map(({ key, label, icon }) => {
      const badge = key === "inbox" && waiting > 0;
      return `<button class="placebtn" data-tab="${key}" title="${label}"
        aria-label="${badge ? `${label}, ${waiting} waiting` : label}"
        ${key === current ? 'aria-current="page"' : ""}>${I(icon, "s22")}${badge ? `<span class="badge">${waiting}</span>` : ""}</button>`;
    })
    .join("");
}

function renderControls() {
  const el = $("#controls");
  el.hidden = !win.wide;
  if (!win.wide) return;
  const panes = inspectorFits() && kindOf(topPage()) === "thread";
  draw(
    el,
    `
    <div class="ctl-top">
      <button class="round" data-new aria-label="New thread" title="New thread">${I("square-pen", "s21")}</button>
      <button class="round" data-menu="more" aria-haspopup="menu" aria-label="More" title="More">${I("more-horizontal", "s21")}</button>
      ${panes ? `<button class="round" data-side-panes aria-pressed="${sidePanes}" aria-label="Views and panes" title="Views and panes">${I("layout-grid", "s21")}</button>` : ""}
    </div>
    <div class="capsule">${placeButtonsHTML()}</div>`,
  );
}

function renderTabbar(shown) {
  tabbarEl.hidden = !shown;
  if (!shown) return;
  draw(
    tabbarEl,
    `
    <nav class="capsule" aria-label="Places">${placeButtonsHTML()}</nav>
    <button class="round" data-new aria-label="New thread" title="New thread">${I("square-pen", "s22")}</button>`,
  );
}

function renderInspector() {
  const el = $("#insp-col");
  el.hidden = !win.inspector;
  const { route } = win.inspector ? topPage() : {};
  if (el.of === route) return;
  el.of = route;
  el.innerHTML = !route
    ? ""
    : `
    <header class="insp-head"><h2>Views and panes</h2>
      <button class="round small" data-side-panes aria-label="Close views and panes">${I("x", "s16")}</button>
    </header>
    <div class="insp-body panes-host">${inspectorHTML()}</div>`;
}

/* ---------- on-screen keyboard ---------- */

let keyboardOn = false;
const KEY_ROWS = ["qwertyuiop", "asdfghjkl", "zxcvbnm"];
$("#keyboard").innerHTML =
  KEY_ROWS.map(
    (row) =>
      `<div class="kb-row">${[...row].map((k) => `<span class="key">${k}</span>`).join("")}</div>`,
  ).join("") + `<div class="kb-row"><span class="key wide-key">space</span></div>`;

function syncKeyboard() {
  const show = keyboardOn && !!document.activeElement?.matches?.(".composer input");
  if (phone.classList.contains("kb-open") === show) return;
  relayout(() => phone.classList.toggle("kb-open", show));
}

/* ---------- history ---------- */

/* The browser's Back works as the system Back. Each entry keeps what was open,
   and what the entry below it had open, so an in-app Back that leads there
   steps onto it instead of leaving a second copy for the browser to pass. */
const snapshot = () => ({
  place,
  device: deviceRoute,
  desks: Object.fromEntries(
    Object.entries(desks).map(([key, desk]) => [key, desk.map((s) => s.route)]),
  ),
});
const sameState = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const address = () => `#/${deviceRoute ?? topPage()?.route ?? place}`;
let lastState = null;

function writeState(at, below, method) {
  history[method]({ at, below }, "", address());
  lastState = at;
}
/* After a step forward. */
function record() {
  const now = snapshot();
  if (!sameState(lastState, now)) writeState(now, lastState, "pushState");
}
/* After a step back. */
function stepBack() {
  const now = snapshot();
  const below = history.state?.below ?? null;
  if (below && sameState(below, now)) {
    lastState = now;
    history.back();
  } else writeState(now, below, "replaceState");
}

function restoreState(at) {
  lastState = at;
  if (sameState(at, snapshot())) return;
  relayout(() => {
    place = at.place;
    deviceRoute = at.device;
    for (const [key, desk] of Object.entries(desks)) {
      const wanted = at.desks[key];
      const kept = desk.findIndex((s, i) => s.route !== wanted[i]);
      if (kept >= 0) dropPages(desk, kept);
      for (const r of wanted.slice(desk.length)) addPage(desk, r);
    }
  });
  drawDevicePage();
}
window.addEventListener("popstate", (e) => {
  if (e.state?.at) restoreState(e.state.at);
});
/* A link in the panel, or an address typed by hand. */
window.addEventListener("hashchange", () => {
  if (history.state?.at) return;
  const below = lastState;
  openAddress(location.hash);
  writeState(snapshot(), below, "replaceState");
});

/* ---------- navigation ---------- */

function addPage(desk, route) {
  const s = { route, el: buildScreen(route) };
  stageCol.appendChild(s.el);
  desk.push(s);
  watchDock(s);
  restoreDraft(s);
  return s;
}

/* Close a desk's pages from one on up. In a narrow window they slide away. */
function dropPages(desk, from = 0) {
  for (const s of desk.splice(from)) {
    s.observer?.disconnect();
    s.el.inert = true;
    if (win.wide || s.el.hidden) {
      s.el.remove();
      continue;
    }
    s.el.classList.add("leaving");
    setTimeout(() => s.el.remove(), 280);
  }
}

function showPage(desk, route) {
  const s = addPage(desk, route);
  if (!win.wide) {
    s.el.classList.add("entering");
    void s.el.offsetWidth;
    s.el.classList.remove("entering");
  }
  layoutWindow();
  if (["thread", "bot"].includes(kindOf(s))) {
    const sc = $(".scroll", s.el);
    sc.scrollTop = sc.scrollHeight;
  }
  if (kindOf(s) === "thread") markRead(threadById(parseRoute(route).arg));
}

/* Open a page. From a list it takes the stage, from another page it lies over
   that one, and an address on its own first shows the list it belongs to. */
function openPage(route, from = null) {
  const { name } = parseRoute(route);
  hideDevicePage();
  if (win.wide && name === "overview") {
    relayout(() => {
      dropPages(desks.over);
      dropPages(deskOf(place));
      drawerOpen = false;
    });
    return;
  }
  const onPage = !!from?.closest("#stage-col") && stackNow().length > 0;
  relayout(() => {
    drawerOpen = false;
    if (!OVER.has(name)) dropPages(desks.over);
    const home = HOME_OF.get(name);
    if (!onPage && home && deskOf(place) !== desks[home]) place = home;
  });
  const desk = OVER.has(name) ? desks.over : deskOf(place);
  const at = desk.findIndex((s) => s.route === route);
  if (at >= 0) {
    relayout(() => dropPages(desk, at + 1));
    return;
  }
  if (!onPage && !OVER.has(name) && name !== "new" && win.wide) dropPages(desk);
  allScreens().forEach(readPlace);
  showPage(desk, route);
  allScreens()
    .filter((s) => s !== topPage())
    .forEach(restorePlace);
}

function openPlace(key) {
  hideDevicePage();
  if (key === "settings") {
    relayout(() => {
      drawerOpen = false;
      if (desks.over[0]?.route === "settings") dropPages(desks.over, 1);
      else dropPages(desks.over);
    });
    if (!desks.over.length) showPage(desks.over, "settings");
    return;
  }
  relayout(() => {
    const again = key === place && !desks.over.length;
    dropPages(desks.over);
    place = key;
    if (win.wide) {
      if (win.overlays) drawerOpen = !(again && drawerOpen);
      else listHidden = false;
    } else if (again || !CONVERSATIONS.has(kindOf(deskOf(key).at(-1)))) dropPages(deskOf(key));
  });
}

function openRow(route, from) {
  openPage(route, from);
  record();
}

function openAddress(hash) {
  const { name, route } = parseRoute(hash);
  if (isDevicePage(route)) showDevicePage(route);
  else if (isPlace(route)) openPlace(name === "bots" && !botsOn ? "threads" : name);
  else openPage(SCREEN_BUILDERS.has(name) ? route : "overview");
}
function go(hash) {
  openAddress(hash);
  record();
}

function goBack() {
  const desk = desks.over.length ? desks.over : deskOf(place);
  if (!desk.length) return;
  relayout(() => dropPages(desk, desk.length - 1));
  stepBack();
}

/* The list's own button: it slides over the page where both do not fit. */
function toggleList() {
  relayout(() => {
    if (win.overlays) drawerOpen = !drawerOpen;
    else listHidden = !listHidden;
  });
}

function setFrame(change) {
  relayout(() => {
    change();
    settlePosture();
    listWidth = null;
    localStorage.setItem("octant-mock-device", deviceMode);
    localStorage.setItem("octant-mock-posture", posture);
    phone.dataset.device = deviceMode;
    phone.dataset.posture = posture;
  });
  syncDeviceUI();
}
const setDeviceMode = (mode) => setFrame(() => (deviceMode = mode));
const setPosture = (next) => setFrame(() => (posture = next));

/* ---------- device pages (Lock Screen, Home Screen, notification) ---------- */

function drawDevicePage() {
  $("#device-layer").replaceChildren(...(deviceRoute ? [buildScreen(deviceRoute)] : []));
}
function showDevicePage(route) {
  deviceRoute = route;
  drawDevicePage();
  layoutWindow();
}
function hideDevicePage() {
  if (!deviceRoute) return;
  deviceRoute = null;
  drawDevicePage();
  layoutWindow();
}

/* ---------- the message box ---------- */

/* The conversation ends above the message box, however tall it grows, and a
   person at its end stays there. */
function watchDock(s) {
  const dock = s.el.querySelector(".composer");
  if (!dock) return;
  const reserve = () => s.el.style.setProperty("--dock-h", `${dock.offsetHeight}px`);
  s.observer = new ResizeObserver(() => {
    if (!dock.offsetHeight) return;
    readPlace(s);
    reserve();
    restorePlace(s);
  });
  reserve();
  s.observer.observe(dock);
}
