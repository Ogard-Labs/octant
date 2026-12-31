/* Octant's mobile design preview: clickable screens in vanilla JS. */

/* ============================== data ============================== */

const COMPUTERS = {
  studio: { name: "Studio Mac", status: "connected", sub: "Ready" },
  devbox: { name: "Devbox", status: "stale", sub: "Last seen 2h ago" },
};

/* A Project's mark is its letters on its own colour. */
const PROJECTS = {
  octant: { letters: "OC", hue: "teal" },
  "octant-site": { letters: "OS", hue: "orange" },
};

/* status is what the thread's own turn is doing: working, waiting (on the
   person, with ask saying for what), failed, or finished. unread, pinned,
   snoozed and settled are separate facts about it. Every count and list below
   reads these. */
const THREADS = [
  {
    id: "sync",
    title: "Speed up the sync worker",
    computer: "studio",
    project: "octant",
    branch: "perf/sync-worker",
    status: "working",
    elapsed: "2m",
  },
  {
    id: "pairing",
    title: "Fix flaky pairing test",
    computer: "studio",
    project: "octant",
    branch: "fix/pairing-flake",
    pull: 2855,
    status: "waiting",
    ask: "approval",
    elapsed: "12m",
  },
  {
    id: "botsplan",
    title: "Plan the Bots tab",
    computer: "studio",
    project: "octant",
    status: "waiting",
    ask: "question",
    elapsed: "22m",
  },
  {
    id: "s2",
    title: "Triage crash reports from 0.1",
    computer: "studio",
    project: "octant",
    status: "failed",
    elapsed: "26m",
  },
  {
    id: "ipad",
    title: "Add iPad split view",
    computer: "studio",
    project: "octant",
    branch: "feature/ipad-split",
    status: "working",
    elapsed: "44m",
  },
  {
    id: "payload",
    title: "Review the push payload proposal",
    computer: "studio",
    project: "octant",
    branch: "feature/push-payload",
    pull: 2864,
    status: "finished",
    unread: true,
    elapsed: "1h",
  },
  {
    id: "s9",
    title: "Write release notes for 0.1",
    computer: "studio",
    project: null,
    status: "finished",
    unread: true,
    elapsed: "1h",
  },
  {
    id: "release",
    title: "Write release notes for 0.2",
    computer: "devbox",
    project: null,
    status: "working",
    elapsed: "2h",
  },
  {
    id: "s8",
    title: "Polish empty states",
    computer: "studio",
    project: "octant-site",
    status: "finished",
    elapsed: "5h",
  },
  {
    id: "tokens",
    title: "Migrate theme tokens to CSS variables",
    computer: "devbox",
    project: "octant",
    branch: "theme/css-tokens",
    pull: 2851,
    status: "finished",
    settled: true,
    elapsed: "5h",
  },
  {
    id: "s1",
    title: "Audit accessibility labels in settings",
    computer: "studio",
    project: "octant",
    status: "finished",
    settled: true,
    elapsed: "1d",
  },
  {
    id: "s3",
    title: "Draft the 0.1 changelog",
    computer: "studio",
    project: "octant-site",
    status: "finished",
    settled: true,
    elapsed: "2d",
  },
  {
    id: "s4",
    title: "Port settings search to mobile",
    computer: "studio",
    project: "octant",
    status: "finished",
    settled: true,
    elapsed: "2d",
  },
  {
    id: "s5",
    title: "Spike: offline queue replay",
    computer: "devbox",
    project: "octant",
    status: "finished",
    settled: true,
    elapsed: "3d",
  },
  {
    id: "s6",
    title: "Review onboarding copy",
    computer: "studio",
    project: "octant-site",
    status: "finished",
    settled: true,
    elapsed: "4d",
  },
  {
    id: "s7",
    title: "Fix dock resize jitter",
    computer: "studio",
    project: "octant",
    pull: 2790,
    status: "finished",
    settled: true,
    elapsed: "4d",
  },
];

const threadById = (id) => THREADS.find((t) => t.id === id) || THREADS[0];
const compName = (id) => COMPUTERS[id].name;
const isConnected = (t) => COMPUTERS[t.computer].status === "connected";

/* The panel's "Nothing waiting" state, for the empty lists. */
let emptyCounts = false;

/* One place decides what a thread's state is, in the words and the ink its row
   draws. The groups, the counts, Inbox and the previews outside the app all
   read it, so a number and the rows behind it cannot disagree. A computer that
   has gone offline reports nothing, so its last-known turn is not Working. */
function threadState(t) {
  if (t.settled) return { group: "settled" };
  if (t.snoozed) return { group: "snoozed", icon: "clock", word: "Wakes tomorrow" };
  if (emptyCounts) return { group: "idle" };
  if (t.status === "waiting")
    return t.ask === "approval"
      ? { group: "needs", ink: "asking", icon: "shield", word: "Approval" }
      : { group: "needs", ink: "asking", icon: "message-circle-question", word: "Input" };
  if (t.status === "working" && isConnected(t))
    return { group: "working", ink: "working", word: "Working" };
  if (t.status === "failed")
    return { group: "idle", ink: "failed", icon: "circle-x", word: "Failed" };
  if (t.status === "finished" && t.unread)
    return { group: "finished", ink: "finished", icon: "circle-check", word: "Finished" };
  return { group: "idle" };
}
const threadsIn = (key) => THREADS.filter((t) => threadState(t).group === key);

const COUNTS = {
  needs: {
    label: "Needs you",
    icon: "inbox",
    ink: "asking",
    empty: "Nothing needs you right now.",
  },
  working: {
    label: "Working",
    icon: "circle-play",
    ink: "working",
    empty: "No thread is working.",
  },
  finished: {
    label: "Finished",
    icon: "circle-check",
    ink: "finished",
    empty: "No finished turns waiting.",
  },
};

/* Groups run down the list; shelves stand at its foot, for what needs no look. */
const GROUPS = [
  { key: "pinned", label: "Pinned" },
  { key: "needs", label: "Needs you" },
  { key: "finished", label: "Finished" },
  { key: "idle", label: "Idle" },
];
const SHELVES = [
  { key: "working", label: "Working" },
  { key: "snoozed", label: "Snoozed" },
  { key: "settled", label: "Settled" },
];

/* What the host answers when a thread cannot be settled or snoozed. */
function restRefusal(t, action) {
  if (!isConnected(t)) return `${compName(t.computer)} is offline`;
  if (t.status === "waiting") return "The agent is waiting on you. Answer it first.";
  if (t.status === "working" && action === "settle")
    return "A turn is running. Settle it when it finishes.";
  return null;
}

/* A host preference, so the phone shows it and does not change it. */
const SETTLES_WHEN_DONE = { studio: true, devbox: false };

const BOTS = [
  {
    id: "navigator",
    name: "Navigator",
    role: "What should I keep an eye on for you today?",
    lead: true,
    g1: "var(--blue)",
    g2: "var(--purple)",
    glyph: "star",
  },
  {
    id: "bugscout",
    name: "Bug Scout",
    role: "Which bugs should I hunt down next?",
    g1: "var(--orange)",
    g2: "var(--red)",
    glyph: "bug",
  },
  {
    id: "release",
    name: "Release Captain",
    role: "What should go into the next release?",
    g1: "var(--green)",
    g2: "var(--teal)",
    glyph: "rocket",
  },
];

const PULLS = [
  {
    n: 2864,
    repo: "octant",
    title: "Add push payload signing to the sync worker",
    author: "mara",
    age: "2h",
    state: "open",
    group: "needs",
    checks: { passed: 3, total: 4 },
    note: "Review requested",
    thread: "payload",
  },
  {
    n: 2859,
    repo: "octant",
    title: "Cache the thread list snapshot on mobile",
    branch: "perf/thread-cache",
    author: "henrik",
    age: "5h",
    state: "open",
    group: "needs",
    conflicts: true,
    checks: { passed: 4, total: 4 },
  },
  {
    n: 132,
    repo: "octant-site",
    title: "Rewrite the pricing page copy",
    branch: "copy/pricing",
    author: "henrik",
    age: "4h",
    state: "open",
    group: "ready",
    checks: { passed: 3, total: 3 },
  },
  {
    n: 2851,
    repo: "octant",
    title: "Migrate theme tokens to CSS variables",
    branch: "theme/css-tokens",
    author: "henrik",
    age: "2d",
    state: "open",
    group: "ready",
    checks: { passed: 4, total: 4 },
    thread: "tokens",
  },
  {
    n: 2855,
    repo: "octant",
    title: "Fix pairing flake in the sync test suite",
    branch: "fix/pairing-flake",
    author: "henrik",
    age: "1d",
    state: "draft",
    group: "progress",
    checks: { passed: 2, total: 4, failed: 1 },
    note: "Draft",
    thread: "pairing",
  },
  {
    n: 2848,
    repo: "octant",
    title: "Bump xterm and rework the terminal font stack",
    branch: "deps/xterm",
    author: "henrik",
    age: "3d",
    state: "open",
    group: "progress",
    checks: { passed: 4, total: 4 },
    note: "Review requested",
  },
];
const PULL_GROUPS = [
  { key: "needs", label: "Needs you" },
  { key: "ready", label: "Ready to merge" },
  { key: "progress", label: "In progress" },
];
const MERGED = { n: 2790, state: "merged" };
const pullOf = (n) => PULLS.find((p) => p.n === n) || { ...MERGED, n };

const PR2864 = {
  n: 2864,
  title: "Add push payload signing to the sync worker",
  branch: "feature/push-payload",
  base: "main",
  add: 212,
  del: 48,
  description: [
    {
      t: "p",
      x: "The sync worker currently sends payloads unsigned, so a tampered queue entry is indistinguishable from a real one. This PR signs each payload with the device key before it leaves the worker.",
    },
    { t: "h", x: "What changed" },
    {
      t: "ul",
      x: [
        "Sign payloads with the device key before enqueue",
        "Verify signatures on the receiving side and reject mismatches",
        "Rotate keys when a computer goes stale",
      ],
    },
    { t: "h", x: "Still to do" },
    {
      t: "tasks",
      x: [
        { done: true, x: "Sign payloads with the device key before enqueue" },
        { done: true, x: "Verify signatures on the receiving side and reject mismatches" },
        { done: false, x: "Add a metric for rejected payloads" },
        { done: false, x: "Document the key rotation flow" },
      ],
    },
  ],
  checks: [
    { name: "lint", sub: "oxlint · 41 files", state: "pass", time: "38s" },
    { name: "typecheck", sub: "tsc --noEmit", state: "pass", time: "1m 12s" },
    { name: "test", sub: "vitest run", state: "pass", time: "3m 04s" },
    { name: "sync e2e", sub: "scenarios:prove", state: "pending", time: "queued" },
  ],
  files: [
    {
      path: "apps/server/src/sync/push.ts",
      add: 86,
      del: 12,
      open: true,
      diff: [
        ["ctx", " 1", 'import { createHash } from "node:crypto";'],
        ["ctx", " 2", 'import { signPayload } from "./sign.js";'],
        ["del", " 3", "-export async function pushPayload(entry: QueueEntry) {"],
        ["del", " 4", "-  await transport.send(entry.payload);"],
        ["add", " 3", "+export async function pushPayload(entry: QueueEntry, key: DeviceKey) {"],
        ["add", " 4", "+  const signature = await signPayload(entry.payload, key);"],
        ["add", " 5", "+  await transport.send({ ...entry.payload, signature });"],
        ["ctx", " 6", "}"],
        ["add", " 7", "+"],
        [
          "add",
          " 8",
          "+export async function verifyIncoming(raw: SignedPayload, key: DeviceKey) {",
        ],
        ["add", " 9", "+  if (!verify(raw.signature, raw.payload, key)) throw new BadSignature();"],
        ["add", "10", "+  return raw.payload;"],
        ["add", "11", "+}"],
      ],
    },
    { path: "packages/contracts/src/push.ts", add: 64, del: 20, open: false },
    { path: "apps/server/src/sync/verify.ts", add: 38, del: 9, open: false },
    { path: "docs/internals/09_connection-runtime.md", add: 24, del: 7, open: false },
  ],
  commits: [
    {
      hash: "a3f9c21",
      msg: "Sign sync payloads with the device key",
      author: "henrik",
      time: "2h",
    },
    {
      hash: "7be02d4",
      msg: "Verify incoming signatures and reject mismatches",
      author: "henrik",
      time: "4h",
    },
    {
      hash: "e81c6b9",
      msg: "Add signature field to the push contract",
      author: "henrik",
      time: "1d",
    },
  ],
  activity: [
    {
      who: "henrik",
      when: "12m",
      text: "Pushed the key rotation notes into the description. The e2e scenario is still queued on CI.",
    },
    {
      who: "Mara",
      when: "1h",
      text: "The verify path looks right. One nit: `BadSignature` should carry the payload hash so the log line is useful.",
    },
    {
      who: "henrik",
      when: "2h",
      text: "Addressed — `BadSignature` now includes `payloadHash`. Ready for another look.",
    },
  ],
};

/* What the previews outside the app show: Lock Screen, widgets, Island and the
   Android notification. */
const PHASE_COLOR = { asking: "var(--warning)", working: "var(--blue)" };
const aware = () =>
  [...threadsIn("needs"), ...threadsIn("working")].map((t) => {
    const { ink, word } = threadState(t);
    return { tid: t.id, phase: ink, status: word };
  });
const awareName = (t) => (showNames ? t.title : `Thread on ${compName(t.computer)}`);
const awareRow = (a) => {
  const t = threadById(a.tid);
  return `<div class="aware-row">
    <div class="aware-main"><div class="a1">${esc(awareName(t))}</div><div class="a2">${esc(t.project ?? compName(t.computer))}</div></div>
    <div class="a3" style="color:${PHASE_COLOR[a.phase]}">${a.status}</div>
  </div>`;
};
const awareCounts = () => ({
  active: threadsIn("needs").length + threadsIn("working").length,
  needs: threadsIn("needs").length,
});

const MODE_OPTIONS = ["Plan", "Ask first", "Auto", "Full access"];
const MODEL_GROUPS = [
  { provider: "Claude", models: ["Opus", "Sonnet", "Haiku"] },
  { provider: "Codex", models: ["GPT-5.5", "GPT-5.5 mini"] },
];
const EFFORTS = ["Low", "Medium", "High"];
let modelState = { model: "Opus", effort: "High" };
let modeState = "Ask first";
let showNames = localStorage.getItem("octant-mock-names") === "1";
let panesState = { seg: "Env", view: "root", file: null };
let newThread = { project: "octant", computer: "studio" };

const NOTIFICATIONS = [
  {
    title: "Fix flaky pairing test",
    kind: "Approval needed",
    on: "studio",
    when: "4m",
    open: "thread/pairing",
  },
  {
    title: "Plan the Bots tab",
    kind: "Asks a question",
    on: "studio",
    when: "22m",
    open: "thread/botsplan",
  },
  {
    title: "Write release notes for 0.1",
    kind: "Finished",
    on: "studio",
    when: "1h",
    open: "thread/s9",
  },
  {
    title: "Review the push payload proposal",
    kind: "Review requested",
    on: "studio",
    when: "3h",
    open: "thread/payload",
  },
  { title: "Audit accessibility labels", kind: "No longer available", on: "devbox", when: "2d" },
];

/* ============================== rows ============================== */

function projectMark(project) {
  const p = PROJECTS[project];
  return p
    ? `<span class="pmark hue-${p.hue}" aria-hidden="true">${p.letters}</span>`
    : `<span class="pmark quiet" aria-hidden="true">${I("message-square")}</span>`;
}

function pullNumber(n) {
  const { state } = pullOf(n);
  return `<span class="pullno forge-${state}">${I(state === "merged" ? "git-merge" : "git-pull-request", "s14")}${n}</span>`;
}

const stateWord = ({ ink, icon, word }) =>
  `<span class="state ink-${ink ?? "quiet"}">${ink === "working" ? `<span class="spinner"></span>` : I(icon, "s16")}<span>${word}</span></span>`;

/* A computer is named only when the threads run on several: one name under
   every title says nothing and costs each quiet row a line. */
const onSeveralComputers = (rows) => new Set(rows.map((t) => t.computer)).size > 1;

/* What a row says under its title: its state, then where it runs, then the
   branch and pull request it holds. A quiet thread has the title alone, and a
   settled one is a single slim line. */
function threadRowHTML(t, named) {
  const state = threadState(t);
  const slim = state.group === "settled";
  const where = named && !slim ? `<span class="where">${esc(compName(t.computer))}</span>` : "";
  const branch =
    t.branch && !slim
      ? `<span class="branch">${I("git-branch", "s13")}<span>${esc(t.branch)}</span></span>`
      : "";
  const pull = t.pull ? pullNumber(t.pull) : "";
  const said = state.word ? stateWord(state) : "";
  // With no computer to name, the state's own line has room for the branch.
  const lines = slim
    ? []
    : where
      ? [said + where, branch ? branch + pull : pull]
      : [said + branch + pull];
  const under = lines.filter(Boolean);
  const spoken = [t.title, state.word ?? (slim ? "Settled" : "Idle"), named && compName(t.computer)]
    .filter(Boolean)
    .join(", ");
  return `
  <div class="rowwrap" data-tid="${t.id}">
    <div class="rowactions">
      <button class="act-snooze" data-act="${t.snoozed ? "wake" : "snooze"}">${I("clock", "s16")}<span>${t.snoozed ? "Wake" : "Snooze"}</span></button>
      <button class="act-settle" data-act="${t.settled ? "unsettle" : "settle"}">${I(t.settled ? "history" : "check", "s16")}<span>${t.settled ? "Un-settle" : "Settle"}</span></button>
    </div>
    <div class="trow row${slim ? " slim" : ""}${under.length ? "" : " one"}" data-tid="${t.id}" data-row="thread/${t.id}" role="button" tabindex="0" aria-label="${esc(spoken)}">
      ${projectMark(t.project)}
      <div class="main">
        <div class="l1"><span class="t1">${t.pinned ? I("pin", "s13 pin") : ""}${esc(t.title)}</span>${slim ? pull : ""}<span class="age">${t.elapsed}</span></div>
        ${under.map((line) => `<div class="l2">${line}</div>`).join("")}
      </div>
    </div>
  </div>`;
}
function threadRowsHTML(rows, among = rows) {
  const named = onSeveralComputers(among);
  return `<div class="rows">${rows.map((t) => threadRowHTML(t, named)).join("")}</div>`;
}

/* ============================== a list and its line ============================== */

const searches = { threads: "", inbox: "", prs: "", bots: "" };
const searchOpen = new Set();
const finds = (key, ...words) =>
  words.join(" ").toLowerCase().includes(searches[key].trim().toLowerCase());

/* The list's name stands on the same line as the open page's title. A wide
   window leads with Octant's mark and says which threads are listed (view), with
   the filters in that name's menu; a narrow one names the place and shows the
   filters under it. */
function listHTML(key, { view, menu, beside = "", acts = "", body, foot = "" }) {
  const { label } = PLACES.find((p) => p.key === key);
  const what = label.toLowerCase();
  const named = (cls, name) =>
    menu && !cls.includes("narrow-only")
      ? `<button class="listname ${cls}" data-menu="${menu}" aria-haspopup="menu" aria-label="${esc(name)}, views and filters"><span class="pn">${esc(name)}</span>${I("chevron-down", "s14")}</button>`
      : `<h1 class="listname ${cls}"><span class="pn">${esc(name)}</span></h1>`;
  return `
  <section class="screen list" data-route="${key}">
    <header class="listbar${searchOpen.has(key) ? " searching" : ""}">
      <button class="mark" data-push="overview" aria-label="Overview" title="Overview"></button>
      ${view ? named("wide-only", view) + named("narrow-only", label) : named("", label)}
      ${beside}<span class="spring"></span>${acts}
      <button class="barbtn" data-search aria-label="Search ${what}">${I("search", "s20")}</button>
      <label class="searchfield">${I("search", "s18")}
        <input type="search" data-search-in="${key}" value="${esc(searches[key])}" placeholder="Search ${what}" aria-label="Search ${what}" autocomplete="off">
        <button data-search-close aria-label="Close search">${I("x", "s16")}</button>
      </label>
      <span class="grip" data-grip></span>
    </header>
    <div class="scroll"><div class="scroll-in">${body}</div></div>
    <div class="shelves">${foot}</div>
  </section>`;
}

const groupHead = (label, n, act = "") =>
  `<div class="ghead"><h2>${label}${n ? ` <span class="n">${n}</span>` : ""}</h2>${act}</div>`;
const emptyNote = (words) => `<div class="empty-note">${words}</div>`;

/* ============================== Threads ============================== */

const threadFilter = { computers: null, projects: null };
const FILTER_ALL = { computers: "All computers", projects: "All Projects" };
const passesFilter = (t) =>
  (!threadFilter.computers || compName(t.computer) === threadFilter.computers) &&
  (!threadFilter.projects || t.project === threadFilter.projects);
const foldedShelves = new Set(["snoozed", "settled"]);

/* Finished work is settled by the person, or by a computer that does it when
   a thread is done. Neither is true everywhere, so the shelf says which. */
function settledNote() {
  const on = Object.keys(COMPUTERS)
    .filter((id) => SETTLES_WHEN_DONE[id])
    .map(compName);
  const off = Object.keys(COMPUTERS)
    .filter((id) => !SETTLES_WHEN_DONE[id])
    .map(compName);
  const parts = [];
  if (on.length) parts.push(`${on.join(" and ")} settles threads when they're done.`);
  if (off.length)
    parts.push(`On ${off.join(" and ")}, a thread stays in the list until you settle it.`);
  return parts.join(" ");
}

const settleable = (key) =>
  threadsIn(key).filter((t) => passesFilter(t) && !restRefusal(t, "settle"));

function threadsScreen() {
  const all = THREADS.filter(
    (t) => passesFilter(t) && finds("threads", t.title, t.project ?? "", compName(t.computer)),
  );
  const inGroup = (key) =>
    all.filter((t) =>
      t.pinned && !t.settled && !t.snoozed ? key === "pinned" : threadState(t).group === key,
    );
  const groups = GROUPS.map((g) => ({ ...g, rows: inGroup(g.key) })).filter((g) => g.rows.length);
  const shelves = SHELVES.map((g) => ({ ...g, rows: inGroup(g.key) })).filter((g) => g.rows.length);
  const filterWord = (key) =>
    `<button class="word" data-menu="${key}" aria-haspopup="menu"><span>${threadFilter[key] || FILTER_ALL[key]}</span>${I("chevron-down", "s14")}</button>`;
  // The threads that wait need no heading over them: their rows say so.
  const heading = (g, i) => {
    const n = g.key === "idle" ? settleable("idle").length : 0;
    if (i === 0 && g.key !== "pinned" && n < 2) return "";
    return groupHead(
      g.label,
      g.rows.length,
      n > 1 ? `<button class="act" data-settle-all="${g.key}">Settle ${n} eligible</button>` : "",
    );
  };
  return listHTML("threads", {
    view: threadFilter.computers || threadFilter.projects || "All threads",
    menu: "threads",
    acts: `<button class="barbtn narrow-only" data-menu="threadsmore" aria-haspopup="menu" aria-label="More">${I("more-horizontal", "s20")}</button>`,
    body: `
      <div class="wordline narrow-only">${filterWord("computers")}${filterWord("projects")}
        <span class="spring"></span>
        <button class="barbtn" data-menu="arrange" aria-haspopup="menu" aria-label="Arrangement">${I("sliders-horizontal", "s18")}</button>
      </div>
      ${groups.map((g, i) => heading(g, i) + threadRowsHTML(g.rows, all)).join("")}
      ${all.length ? "" : emptyNote("No thread matches.")}`,
    foot: shelves.map((g) => shelfHTML(g, all)).join(""),
  });
}

/* The shelves scroll on their own, so what is working stays in view. */
function shelfHTML({ key, label, rows }, among) {
  const folded = foldedShelves.has(key);
  const note = key === "settled" ? `<div class="shelf-note">${settledNote()}</div>` : "";
  return `
  <button class="shelf" data-shelf="${key}" aria-expanded="${!folded}"><span>${label}</span><span class="n">${rows.length}</span>${I("chevron-down", "s16")}</button>
  ${folded ? "" : threadRowsHTML(rows, among) + note}`;
}

/* ============================== Inbox ============================== */

let inboxFilter = "all";
const INBOX_FILTERS = {
  all: { label: "All", holds: () => threadsIn("needs"), empty: COUNTS.needs.empty },
  decide: {
    label: "Decide",
    holds: () => threadsIn("needs").filter((t) => t.ask === "question"),
    empty: "No decisions waiting.",
  },
  stuck: {
    label: "Stuck",
    holds: () => threadsIn("needs").filter((t) => t.ask !== "question"),
    empty: "Nothing stuck.",
  },
  finished: { label: "Finished", holds: () => threadsIn("finished"), empty: COUNTS.finished.empty },
  failed: {
    label: "Failed",
    holds: () => THREADS.filter((t) => threadState(t).ink === "failed"),
    empty: "No failed turns.",
  },
};

function inboxScreen() {
  const filters = Object.entries(INBOX_FILTERS)
    .map(([key, f]) => ({ key, ...f, n: f.holds().length }))
    .filter((f) => f.n > 0 || f.key === "all" || f.key === inboxFilter);
  const chosen = INBOX_FILTERS[inboxFilter];
  const rows = chosen.holds().filter((t) => finds("inbox", t.title, compName(t.computer)));
  const recent = NOTIFICATIONS.filter((n) => finds("inbox", n.title, n.kind, compName(n.on)));
  return listHTML("inbox", {
    acts: `<button class="barbtn" data-dead="Select" aria-label="Select">${I("circle-check", "s20")}</button>`,
    body: `
      ${
        filters.length > 1
          ? `<div class="strip">${filters.map((f) => `<button class="word" data-inbox="${f.key}" aria-pressed="${f.key === inboxFilter}">${f.label}${f.n ? `<span class="n">${f.n}</span>` : ""}</button>`).join("")}</div>`
          : ""
      }
      ${rows.length ? groupHead(inboxFilter === "all" ? "Needs you" : chosen.label, rows.length) + threadRowsHTML(rows) : emptyNote(chosen.empty)}
      ${recent.length ? groupHead("Recent notifications") : ""}
      <div class="rows">${recent
        .map(
          (n) => `
        <div class="notif-row row${n.open ? "" : " unavail"}"${n.open ? ` data-open="${n.open}" role="button" tabindex="0" aria-label="${esc(`${n.title}, ${n.kind}`)}"` : ""}>
          <div class="l1"><span class="t1">${esc(n.title)}</span><span class="age">${n.when}</span></div>
          <div class="l2">${n.kind} · ${compName(n.on)}</div>
        </div>`,
        )
        .join("")}</div>`,
  });
}

/* ============================== Pull requests ============================== */

function checksHTML({ passed, total, failed = 0 }) {
  const running = total - passed - failed;
  if (failed)
    return `<span class="state forge-closed">${I("circle-x", "s14")}${failed} failed of ${total}</span>`;
  if (running)
    return `<span class="state ink-working">${I("clock-3", "s14")}${passed} of ${total} passed</span>`;
  return `<span class="state forge-open">${I("check", "s14")}${total} of ${total} passed</span>`;
}

const pullName = (p) => (p.state === "draft" ? "Draft" : p.state === "merged" ? "Merged" : "Open");

function pullRowHTML(p) {
  return `
  <div class="prrow row" data-pr="${p.n}" data-row="pr/${p.n}" role="button" tabindex="0" aria-label="${esc(p.title)}, #${p.n}, ${pullName(p)}">
    <span class="glyph forge-${p.state}">${I("git-pull-request", "s18")}</span>
    <div class="main">
      <div class="t1">${esc(p.title)}</div>
      <div class="meta"><span>Ogard-Labs/${p.repo} · ${p.author} · ${p.age}</span><span class="forge-${p.state}">#${p.n}</span></div>
      <div class="l2">${p.conflicts ? `<span class="state forge-closed">Has conflicts</span>` : checksHTML(p.checks)}${p.note ? `<span class="where">${p.note}</span>` : ""}</div>
    </div>
  </div>`;
}

function prsScreen() {
  const found = PULLS.filter((p) => finds("prs", p.title, `#${p.n}`, p.repo, p.author));
  return listHTML("prs", {
    menu: "pulls",
    beside: `<button class="beside" data-dead="Issues are not in this preview">Issues</button>`,
    body: `
      <div class="wordline">
        <button class="word" data-menu="prstate" aria-haspopup="menu">${I("bookmark", "s18")}<span>Any state</span></button>
        <span class="spring"></span>
        <button class="word" data-menu="prfilters" aria-haspopup="menu"><span>Filters</span>${I("chevron-down", "s14")}</button>
      </div>
      ${PULL_GROUPS.map((g) => {
        const rows = found.filter((p) => p.group === g.key);
        return rows.length
          ? `${groupHead(g.label, rows.length)}<div class="rows">${rows.map(pullRowHTML).join("")}</div>`
          : "";
      }).join("")}
      ${found.length ? "" : emptyNote("No pull request matches.")}`,
  });
}

/* ============================== Bots ============================== */

function botsScreen() {
  const found = BOTS.filter((b) => finds("bots", b.name, b.role));
  return listHTML("bots", {
    acts: `<button class="barbtn" data-new-bot aria-label="New bot">${I("plus", "s20")}</button>`,
    body: `<div class="rows">${found
      .map(
        (b) => `
      <div class="trow row botrow" data-bot="${b.id}" data-row="bot/${b.id}" role="button" tabindex="0" aria-label="${esc(b.name)}, ${esc(b.role)}">
        ${botAvatarHTML(b, 30)}
        <div class="main">
          <div class="l1"><span class="t1">${esc(b.name)}</span>${b.lead ? `<span class="leadtag">Lead</span>` : ""}</div>
          <div class="l2">${esc(b.role)}</div>
        </div>
      </div>`,
      )
      .join("")}</div>`,
  });
}

/* ============================== a page and its line ============================== */

/* A page's title stands on the list's own line. A narrow window has Back before
   it and the page's actions after it. */
function pageHTML(route, { title, sub = "", ink = "", acts = "", dock = "", cls = "", body }) {
  return `
  <section class="screen page ${cls}" data-route="${route}">
    <header class="bar">
      <button class="barbtn back" data-back aria-label="Back">${I("chevron-left", "s24")}${I("arrow-left", "s22")}</button>
      <button class="round toggle" data-toggle-list aria-label="Hide sidebar">${I("app-window", "s19")}</button>
      ${title ? `<div class="titles"><h1 class="t ${ink}">${title}</h1>${sub ? `<div class="s">${sub}</div>` : ""}</div>` : ""}
      <div class="baracts">${acts}</div>
    </header>
    <div class="scroll"><div class="scroll-in">${body}</div></div>
    ${dock}
  </section>`;
}

/* The stage in a wide window before anything is chosen from the list. */
const nothingOpen = (route, icon, title, words) =>
  pageHTML(route, {
    title: "",
    body: `<div class="nothing">${I(icon, "s28")}<h2>${title}</h2><p>${words}</p></div>`,
  });

/* ============================== Overview ============================== */

function tileHTML(key) {
  const c = COUNTS[key];
  const n = threadsIn(key).length;
  return `
  <button class="tile ink-${n ? c.ink : "none"}" data-count="${key}" aria-label="${c.label}, ${n}">
    <span class="top">${I(c.icon, "s16")}<span class="num">${n}</span></span>
    <span class="label">${c.label}</span>
  </button>`;
}

function overviewScreen() {
  const needs = threadsIn("needs");
  const others = needs.length ? [] : [...threadsIn("finished"), ...threadsIn("idle")].slice(0, 5);
  const act = (icon, label) =>
    setRow(icon, label, { act: label, dead: `${label} is not in this preview`, plain: true });
  return pageHTML("overview", {
    title: "Overview",
    sub: "Your workspace across paired computers.",
    body: `
      <div class="tiles">${Object.keys(COUNTS).map(tileHTML).join("")}</div>
      ${needs.length ? groupHead("Needs you") + threadRowsHTML(needs) : ""}
      ${others.length ? groupHead("Recent") + threadRowsHTML(others) : ""}
      ${groupHead("Computers")}
      ${setGroup([
        ...Object.entries(COMPUTERS).map(([id, c]) =>
          setRow("monitor", c.name, {
            sub: c.sub,
            dot: c.status,
            push: `computer/${id}`,
            plain: true,
          }),
        ),
        act("git-branch", "Clone repositories"),
        act("folder", "Add project"),
        setRow("plus", "Add computer", { act: true, push: "pair", plain: true }),
      ])}`,
  });
}

/* What a count in Overview opens: exactly the threads it counted. */
function countScreen(key) {
  const k = Object.hasOwn(COUNTS, key ?? "") ? key : "needs";
  const rows = threadsIn(k);
  return pageHTML(`list/${k}`, {
    title: COUNTS[k].label,
    body: rows.length ? threadRowsHTML(rows) : emptyNote(COUNTS[k].empty),
  });
}

/* ============================== a thread ============================== */

function threadAskHTML(t) {
  if (threadState(t).group !== "needs") return "";
  if (t.ask === "question") {
    return `<div class="card decision">
      <div class="chead">${I("message-circle-question", "s16")}<span>Question</span></div>
      <div class="q">Which scope should the sweep cover?</div>
      <div class="btnrow">
        <button class="btn" data-answer="${t.id}">Only changed files</button>
        <button class="btn" data-answer="${t.id}">The whole Project</button>
      </div>
    </div>`;
  }
  return `<div class="card decision">
    <div class="chead">${I("shield", "s16")}<span>Approval needed</span></div>
    <div class="q">Run <code>npm test</code>?</div>
    <div class="btnrow">
      <button class="btn danger" data-approve="deny" data-tid="${t.id}">Deny</button>
      <button class="btn" data-approve="always" data-tid="${t.id}">Always allow in this Project</button>
      <button class="btn proceed" data-approve="once" data-tid="${t.id}">Allow once</button>
    </div>
  </div>`;
}

/* What the thread is doing, over the message box. */
function threadChipHTML(t) {
  if (!isConnected(t)) return `<span>Paused · ${compName(t.computer)} offline</span>`;
  const { group, word } = threadState(t);
  if (group === "working")
    return `<span class="spinner"></span><span>Working · ${t.elapsed}</span>`;
  if (group === "needs") return `<span>Needs you · ${word}</span>`;
  if (word === "Failed") return `<span>Failed · ${t.elapsed} ago</span>`;
  return "";
}

const threadSub = (t) =>
  [
    t.pull
      ? `<span class="forge-${pullOf(t.pull).state}">#${t.pull} ${pullName(pullOf(t.pull)).toLowerCase()}</span>`
      : "",
    esc(t.project ?? ""),
    esc(compName(t.computer)),
  ]
    .filter(Boolean)
    .join(" · ");

function settledBannerHTML(t) {
  if (!t.settled) return "";
  return `<div class="settled-note"><span>Settled ${t.elapsed} ago</span>${isConnected(t) ? `<button data-unsettle="${t.id}">Un-settle</button>` : ""}</div>`;
}

/* The message box holds one row where its words have room beside its controls,
   and two where they do not. */
function composerHTML(key, { hint, label, tools, stop = false, offline = false, over = "" }) {
  const off = offline ? " disabled" : "";
  return `
  <div class="composer${offline ? " offline" : ""}">
    ${over}${offline ? "" : attachChipsHTML(key)}
    <div class="field">
      <button class="cbtn attach" data-dead="Add attachment" aria-label="Add attachment"${off}>${I("plus", "s20")}</button>
      <button class="cbtn" data-dead="Insert prompt, snippet or reference" aria-label="Insert prompt, snippet or reference"${off}>${I("a-large-small", "s20")}</button>
      <input class="msg-input" type="text" aria-label="${esc(label)}" placeholder="${esc(hint)}" autocomplete="off"${off}>
      <span class="ctools">${tools}</span>
      <button class="cbtn" data-dead="Dictate" aria-label="Dictate"${off}>${I("mic", "s20")}</button>
      <button class="sendbtn${stop ? " stop" : ""}" aria-label="${stop ? "Stop" : "Send"}"${off}>${I("arrow-up", "s20 send")}${I("square", "s16 halt")}</button>
    </div>
  </div>`;
}
const modelChipHTML = () =>
  `<button class="modelchip" data-sheet="model" aria-label="Model: ${modelState.model}, ${modelState.effort}">${modelState.model}</button>`;
const accessChipHTML = () =>
  `<button class="accesschip" data-menu="mode" aria-haspopup="menu" aria-label="Access: ${modeState}">${I("shield-check", "s14")}<span>${modeState}</span>${I("chevron-down", "s13")}</button>`;

const runs = (t) => ["working", "needs"].includes(threadState(t).group);

function threadScreen(id = "sync") {
  const t = threadById(id);
  const route = `thread/${t.id}`;
  const offline = !isConnected(t);
  const name = compName(t.computer);
  const seen = COMPUTERS[t.computer].sub.replace("Last seen ", "");
  return pageHTML(route, {
    title: esc(t.title),
    sub: threadSub(t),
    acts: `
      ${t.project ? `<button class="barbtn narrow-only" data-sheet="panes" data-pane="Review" aria-label="Changes">${I("git-branch", "s22")}</button>` : ""}
      <button class="barbtn narrow-only" data-menu="threadmore" aria-haspopup="menu" aria-label="More">${I("more-horizontal", "s22")}</button>`,
    cls: "dock",
    body: `
      ${offline ? `<div class="stale-banner"><span class="sb-dot"></span><span>${esc(name)} was last seen ${seen}. You can read this thread, but not change it.</span></div>` : ""}
      <div class="transcript">
        <div class="msg-user">Can you make the sync worker stop re-checking unchanged payloads? It is burning CPU on large repos.</div>
        <div class="md">
          <h2>Where the time goes</h2>
          <p>The worker re-hashes every queued entry on each pass. For large repos that is thousands of SHA-256 calls per second. Two cheap fixes get most of it back:</p>
          <ul>
            <li>Skip entries whose <code>mtime</code> and size are unchanged since the last pass.</li>
            <li>Batch signature verification so the worker does one disk read per file, not per entry.</li>
          </ul>
          <p>The hot loop currently looks like this:</p>
          <pre><span class="cmt">// sync/worker.ts</span>
for (const entry of queue) {
  const hash = await sha256(entry.path);
  if (hash !== entry.hash) await resend(entry);
}</pre>
          <p>I would add a <code>seen</code> map keyed by path, guarded by the file stats. Want me to go ahead?</p>
        </div>
        <div class="thought-row">${I("sparkles", "s14")}<span>Thought for 12s</span></div>
        <div class="toolrun">
          <button class="thead">
            ${I("wrench", "s14")}<span>3 tool calls</span>
            <span class="chev">${I("chevron-right", "s14")}</span>
          </button>
          <div class="tbody">
            <div class="cmd"><span class="prompt">$</span> bun run test --filter sync</div>
            <div class="cmd"><span class="prompt">$</span> bun run typecheck</div>
            <div class="cmd"><span class="prompt">$</span> git diff --stat main...HEAD</div>
          </div>
        </div>
        <button class="card changed" data-sheet="panes" data-pane="Review">
          <span class="chead">${I("file-diff", "s16")}<span>Edited 2 files</span><span class="diffstat"><span class="add">+34</span> <span class="del">−8</span></span></span>
          <span class="csub">apps/server/src/sync/worker.ts</span>
          <span class="csub">packages/shared/src/hash.ts</span>
        </button>
        <div class="t-ask">${threadAskHTML(t)}</div>
      </div>`,
    dock: composerHTML(route, {
      hint: offline ? `${name} is offline` : "Reply…",
      label: "Message",
      tools: modelChipHTML() + accessChipHTML(),
      stop: runs(t),
      offline,
      over: `<div class="t-chip">${threadChipHTML(t)}</div><div class="t-settled">${settledBannerHTML(t)}</div>`,
    }),
  });
}

/* ============================== a new thread ============================== */

function newScreen() {
  const { project, computer } = newThread;
  return pageHTML("new", {
    title: "New thread",
    cls: "dock",
    body: `
      <div class="starting">
        <h2>What would you like to do?</h2>
        <button class="picks" data-menu="newproject" aria-haspopup="menu"><span>${esc(project ?? "Choose project")}</span>${I("chevron-down", "s18")}</button>
        <p>${project ? `In ~/Repos/${esc(project)}` : "Without a folder"}</p>
        <button class="word" data-menu="newcomputer" aria-haspopup="menu"><span>on ${esc(compName(computer))}</span>${I("chevron-down", "s14")}</button>
      </div>`,
    dock: composerHTML("new", {
      hint: "Plan, ask, build…",
      label: "What should the thread do?",
      tools: modelChipHTML() + accessChipHTML(),
    }),
  });
}

/* ============================== a pull request ============================== */

/* #2864 is written out in full; the others say what their row knows. */
function pullDetails(n) {
  const row = PULLS.find((p) => p.n === n);
  if (n === PR2864.n || !row) return { ...PULLS[0], ...PR2864 };
  const { passed, total, failed = 0 } = row.checks;
  const names = ["lint", "typecheck", "test", "sync e2e"].slice(0, total);
  return {
    ...row,
    base: "main",
    add: 34,
    del: 8,
    description: [{ t: "p", x: "No description." }],
    checks: names.map((name, i) => ({
      name,
      sub: "",
      state: i < passed ? "pass" : i < passed + failed ? "fail" : "pending",
      time: i < passed ? "1m" : "",
    })),
    files: PANES_FILES.map((f) => ({ ...f, open: false })),
    commits: [{ hash: "7be02d4", msg: row.title, author: row.author, time: row.age }],
    activity: [],
    summary: row.checks,
  };
}

const PULL_TABS = ["Overview", "Changes", "Discuss", "Guide"];

function prScreen(arg) {
  const p = pullDetails(Number(arg));
  const summary = p.summary ?? PULLS[0].checks;
  const tabs = [prOverview(p), prChanges(p), prDiscuss(p), prGuide()];
  return pageHTML(`pr/${p.n}`, {
    title: `#${p.n}`,
    ink: `forge-${p.state}`,
    sub: `Ogard-Labs/${p.repo}`,
    acts: `<button class="barbtn narrow-only" data-menu="prmore" aria-haspopup="menu" aria-label="More">${I("more-horizontal", "s22")}</button>`,
    body: `
      <div class="pr-hero">
        <div class="pr-line">
          <span class="pr-state forge-${p.state}">${I("git-pull-request", "s14")}${pullName(p)}</span>
          <span class="diffstat"><span class="add">+${p.add}</span> <span class="del">−${p.del}</span></span>
          ${checksHTML(summary)}
        </div>
        <h2 class="pr-title">${esc(p.title)}</h2>
        <div class="branchrow"><span class="branchchip">${esc(p.branch)}</span>${I("arrow-right", "s14")}<span class="branchchip">${esc(p.base)}</span></div>
        <div class="pr-by">${esc(p.author)} · ${p.age}</div>
      </div>
      <div class="segmented" role="tablist">
        ${PULL_TABS.map((s, i) => `<button role="tab" class="${i === 0 ? "on" : ""}" aria-selected="${i === 0}" data-seg="${i}">${s}</button>`).join("")}
      </div>
      ${tabs.map((html, i) => `<div class="prbody"${i ? " hidden" : ""}>${html}</div>`).join("")}`,
  });
}

function mdBlocks(blocks) {
  return blocks
    .map((b) => {
      if (b.t === "p") return `<p>${esc(b.x)}</p>`;
      if (b.t === "h") return `<h2>${esc(b.x)}</h2>`;
      if (b.t === "ul") return `<ul>${b.x.map((i) => `<li>${i}</li>`).join("")}</ul>`;
      if (b.t === "tasks")
        return `<ul class="task">${b.x
          .map(
            (i) => `
      <li class="${i.done ? "done" : ""}"><span class="box ${i.done ? "done" : ""}">${i.done ? I("check") : ""}</span><span>${esc(i.x)}</span></li>`,
          )
          .join("")}</ul>`;
      return "";
    })
    .join("");
}

function prOverview(p) {
  const thread = p.thread && threadById(p.thread);
  const link = (icon, label, dead) => setRow(icon, label, { act: true, dead, plain: true });
  return `
    ${groupHead("Description")}
    <div class="card md">${mdBlocks(p.description)}</div>
    ${groupHead("Status")}
    ${setGroup([
      setRow("circle", p.state === "draft" ? "Draft" : "Review requested", { plain: true }),
      setRow("git-branch", p.conflicts ? "Has conflicts" : "No conflicts", {
        plain: true,
        said: true,
        ink: p.conflicts ? "forge-closed" : "forge-open",
      }),
    ])}
    ${groupHead("Checks", p.checks.length)}
    ${setGroup(p.checks.map(checkRowHTML))}
    ${groupHead("Threads")}
    ${setGroup([
      ...(thread
        ? [setRow("message-square", thread.title, { push: `thread/${thread.id}`, plain: true })]
        : []),
      link("git-branch", "Work on this pull request", "Opening a thread…"),
      link("plus", "Start a thread", "Opening a thread…"),
    ])}
    ${groupHead("Merge")}
    ${setGroup([
      setRow("git-merge", "Squash and merge", { menu: "mergeinfo", plain: true }),
      link("git-merge", "Merge…", "Merging asks you first"),
      link("clock", "Merge when ready…", "Merging asks you first"),
    ])}
    ${setFooter("Merging asks you first. Conflicts are resolved at the computer.")}`;
}

function checkRowHTML(c) {
  const [icon, ink, word] = {
    pass: ["circle-check", "forge-open", ""],
    fail: ["circle-x", "forge-closed", "Failing"],
    pending: ["clock-3", "ink-working", "Queued"],
  }[c.state];
  return setRow(icon, c.name, { plain: true, sub: c.sub, ink, val: word || c.time, warns: !!word });
}

function prChanges(p) {
  return `
    ${groupHead("Changed files", p.files.length)}
    ${prFiles(p)}
    ${groupHead("Commits", p.commits.length)}
    ${prCommits(p)}`;
}

const prFiles = (p) =>
  p.files
    .map(
      (f) => `
  <div class="filecard${f.open ? " open" : ""}">
    <button class="filehead" aria-expanded="${!!f.open}">
      ${I("file-code-2", "s18")}<span class="fname">${esc(f.path)}</span>
      <span class="diffstat">${statHTML(f)}</span>${I("chevron-down", "s14 chev")}
    </button>
    <div class="filediff">${f.diff ? diffLinesHTML(f.diff) : emptyNote("Diff not available in this preview.")}</div>
  </div>`,
    )
    .join("");

const prCommits = (p) =>
  setGroup(
    p.commits.map((c) =>
      setRow("git-commit-horizontal", c.msg, {
        sub: `${c.hash} · ${c.author} · ${c.time} ago`,
        plain: true,
      }),
    ),
  );

function prDiscuss(p) {
  return `
    ${p.activity.length ? groupHead("Conversation", p.activity.length) + prActivity(p) : ""}
    ${groupHead("Your actions")}
    <div class="card stack">
      <textarea class="promptarea" rows="2" placeholder="Write a comment" aria-label="Write a comment"></textarea>
      <div class="btnrow start">
        <button class="btn" data-dead="Comment posted">Post comment</button>
        <button class="btn proceed" data-dead="Review submitted: approved">Approve</button>
        <button class="btn danger" data-dead="Changes requested">Request changes</button>
      </div>
    </div>`;
}

const codeHTML = (text) => esc(text).replace(/`([^`]+)`/g, "<code>$1</code>");
const prActivity = (p) =>
  p.activity
    .map(
      (a) => `
  <div class="card said">
    <div class="chead"><span>${esc(a.who)}</span><span class="age">${a.when}</span></div>
    <p>${codeHTML(a.text)}</p>
  </div>`,
    )
    .join("");

const prGuide = () => `
  ${groupHead("Guide")}
  <div class="card md"><p>No review guide exists on this computer yet. Write one from Octant on your computer to read it here.</p></div>`;

/* ============================== a bot ============================== */

function botAvatarHTML(b, size = 40) {
  return `<div class="bot-avatar" style="width:${size}px;height:${size}px;background:linear-gradient(135deg,${b.g1},${b.g2})">${I(b.glyph)}</div>`;
}

function botScreen(id = "bugscout") {
  const b = BOTS.find((x) => x.id === id) || BOTS[1];
  const isBug = b.id === "bugscout";
  const greets = isBug
    ? [
        "Hi, I'm Bug Scout.",
        "I find reproducible bugs, fix each one in a small tested change, and keep your review queue short.",
        "Which bugs should I hunt down next?",
      ]
    : [
        `Hi, I'm ${b.name}.`,
        b.lead
          ? "I watch your threads and pull requests, and surface what needs a decision before it slips."
          : "I work on one focused job and report back with proof.",
        b.role,
      ];
  const workrows = isBug
    ? [
        { icon: "bug", title: "Fix bugs with proof", sub: "Reproduce, fix and add a test" },
        { icon: "timer", title: "Check slow screens", sub: "Measure before and after" },
        { icon: "alarm-clock", title: "Start a daily sweep", sub: "Every morning at 9:00" },
      ]
    : [
        { icon: "star", title: "Watch my queue", sub: "Summarize what changed overnight" },
        { icon: "bell", title: "Nudge me on decisions", sub: "Only when something is blocked" },
        { icon: "list-checks", title: "Weekly digest", sub: "Every Friday at 17:00" },
      ];
  const route = `bot/${b.id}`;
  return pageHTML(route, {
    title: esc(b.name),
    sub: `Bot · ${compName("studio")}`,
    acts: `<button class="barbtn narrow-only" data-menu="botmore" aria-haspopup="menu" aria-label="More">${I("more-horizontal", "s22")}</button>`,
    cls: "dock",
    body: `
      <div class="transcript">
        ${greets.map((g, i) => `<div class="greet">${i ? "" : botAvatarHTML(b, 30)}<div class="bubble">${esc(g)}</div></div>`).join("")}
        ${setGroup(
          workrows.map((w) =>
            setRow(w.icon, w.title, { sub: w.sub, dead: w.title, plain: true, chevron: true }),
          ),
        )}
      </div>`,
    dock: composerHTML(route, {
      hint: `Message ${b.name}`,
      label: `Message ${b.name}`,
      tools: modelChipHTML(),
      over: `<div class="t-chip"><span>Asleep</span></div>`,
    }),
  });
}

/* ============================== settings & computer ============================== */

const demoPrefs = {};
const prefOn = (k, d) => (k in demoPrefs ? demoPrefs[k] : d);

/* One row of a grouped card. It opens a page (push) or a menu, or answers with
   a word (dead). plain leaves its glyph without a coloured tile, and ink draws
   the glyph in a state's colour, with the label (said) or the value (warns). */
function setRow(icon, label, o = {}) {
  const opens = o.push || o.menu || o.chevron;
  const attrs = o.push
    ? `data-push="${o.push}"`
    : o.menu
      ? `data-menu="${o.menu}" aria-haspopup="menu"`
      : o.dead
        ? `data-dead="${esc(o.dead)}"`
        : "";
  const dot = o.dot ? `<span class="dot ${o.dot}"></span>` : "";
  const inner = `
    <span class="set-ic${o.plain ? " plain" : ` hue-${o.hue ?? "blue"}`} ${o.ink ?? ""}">${I(icon, "s18")}</span>
    <span class="set-main"><span class="set-label ${o.said ? o.ink : ""}">${esc(label)}</span>${o.sub ? `<span class="set-sub">${dot}${esc(o.sub)}</span>` : ""}</span>
    ${o.val ? `<span class="set-val ${o.warns ? o.ink : ""}">${o.val}</span>` : ""}${o.trail ?? ""}
    ${opens && !o.act ? I("chevron-right", "s16 set-chev") : ""}`;
  const cls = `set-row${o.act ? " act" : ""}${o.danger ? " danger" : ""}`;
  if (o.sw) return `<label class="${cls}">${inner}</label>`;
  return attrs
    ? `<button class="${cls}" ${attrs}>${inner}</button>`
    : `<div class="${cls}">${inner}</div>`;
}
const setSwitch = (key, on) =>
  `<input class="set-switch" type="checkbox" role="switch" data-set="${key}"${on ? " checked" : ""}>`;
const setGroup = (rows) => `<div class="set-group">${rows.join("")}</div>`;
const setFooter = (words) => `<div class="set-foot">${words}</div>`;
const switchRow = (icon, label, key, on, o = {}) =>
  setRow(icon, label, { ...o, sw: true, trail: setSwitch(key, on) });
const LATER = "Not in this preview";

let themePref =
  localStorage.getItem("octant-mock-theme-pref") ||
  localStorage.getItem("octant-mock-theme") ||
  "dark";
function themeLabel() {
  return themePref === "system" ? "System" : themePref === "light" ? "Light" : "Dark";
}

/* The pages behind This device. The ones without rows only have their name. */
const SETTINGS_TOPICS = {
  general: { label: "General", icon: "sliders-horizontal", hue: "teal" },
  notifications: {
    label: "Notifications",
    icon: "bell",
    hue: "red",
    val: () => (prefOn("notif", true) ? "On" : "Off"),
    body: () => `
      ${setGroup([
        switchRow("bell", "Notifications", "notif", prefOn("notif", true), { plain: true }),
        switchRow("message-square", "Show thread names", "names", showNames, { plain: true }),
      ])}
      ${setFooter("Names appear on the Lock Screen, where anyone holding your phone can see them.")}
      ${groupHead("Tell me when a thread")}
      ${setGroup([
        switchRow("shield", "Needs approval", "n-approval", prefOn("n-approval", true), {
          plain: true,
        }),
        switchRow(
          "message-circle-question",
          "Waits for you",
          "n-waiting",
          prefOn("n-waiting", true),
          { plain: true },
        ),
        switchRow("circle-x", "Fails", "n-failed", prefOn("n-failed", false), { plain: true }),
        switchRow("circle-check", "Finishes", "n-finished", prefOn("n-finished", true), {
          plain: true,
        }),
      ])}
      ${setFooter("Sent by Studio Mac directly.")}`,
  },
  appearance: {
    label: "Appearance",
    icon: "palette",
    hue: "purple",
    val: () => themeLabel(),
    body: () =>
      setGroup([
        setRow("moon", "Theme", { val: themeLabel(), menu: "settheme", plain: true }),
        setRow("image", "Background", { val: "Off", menu: "setbg", plain: true }),
      ]),
  },
  threads: { label: "Threads", icon: "messages-square", hue: "blue", val: () => "List" },
  voice: {
    label: "Voice",
    icon: "mic",
    hue: "pink",
    body: () =>
      setGroup([
        setRow("mic", "Dictation", {
          val: "On",
          sub: "Transcribed on Studio Mac",
          dead: LATER,
          plain: true,
        }),
      ]),
  },
  navigation: { label: "Navigation", icon: "layout-grid", hue: "blue" },
  privacy: {
    label: "Privacy and security",
    icon: "lock",
    hue: "orange",
    body: () =>
      setGroup([
        switchRow("shield-check", "Face ID to open", "faceid", prefOn("faceid", true), {
          plain: true,
        }),
        switchRow("eye-off", "Hide in app switcher", "hideapp", prefOn("hideapp", true), {
          plain: true,
        }),
        setRow("laptop", "Paired devices", { val: "2", dead: LATER, plain: true }),
      ]),
  },
};

function settingsScreen(topic) {
  if (Object.hasOwn(SETTINGS_TOPICS, topic ?? "")) {
    const t = SETTINGS_TOPICS[topic];
    return pageHTML(`settings/${topic}`, { title: t.label, body: t.body() });
  }
  return pageHTML("settings", {
    title: "Settings",
    body: `
      ${groupHead("Computers")}
      ${setGroup([
        ...Object.entries(COMPUTERS).map(([id, c]) =>
          setRow("monitor", c.name, {
            sub: c.sub,
            hue: c.status === "stale" ? "quiet" : "blue",
            push: `computer/${id}`,
          }),
        ),
        setRow("plus", "Add computer", { act: true, push: "pair", plain: true }),
      ])}
      ${groupHead("This device")}
      ${setGroup(
        Object.entries(SETTINGS_TOPICS).map(([id, t]) =>
          setRow(t.icon, t.label, {
            hue: t.hue,
            val: t.val?.() ?? "",
            ...(t.body ? { push: `settings/${id}` } : { dead: LATER, chevron: true }),
          }),
        ),
      )}
      ${groupHead("Across your computers")}
      ${setGroup([
        setRow("gauge", "Usage", { hue: "blue", dead: LATER, chevron: true }),
        setRow("git-branch", "Clone repositories", { hue: "teal", dead: LATER, chevron: true }),
      ])}
      <div class="set-gap"></div>
      ${setGroup([setRow("info", "About", { hue: "green", val: "0.2.0", dead: LATER, chevron: true })])}`,
  });
}

function computerScreen(id) {
  const key = Object.hasOwn(COMPUTERS, id ?? "") ? id : "studio";
  const c = COMPUTERS[key];
  const fact = (icon, label, val) => setRow(icon, label, { val, plain: true });
  return pageHTML(`computer/${key}`, {
    title: esc(c.name),
    sub: c.sub,
    body: `
      ${groupHead("Connection")}
      ${setGroup([
        fact("globe", "Address", `<span class="mono">${key}.local</span>`),
        fact("user-plus", "Access", "Acts as you"),
        fact("shield-check", "Default access", "Ask first"),
        fact(
          "circle-check",
          "Settle threads when they're done",
          SETTLES_WHEN_DONE[key] ? "On" : "Off",
        ),
      ])}
      ${setFooter(`Change this in Settings › General on ${esc(c.name)}.`)}
      ${groupHead("This device")}
      ${setGroup([
        setRow("shield", "Revoke this device", {
          danger: true,
          dead: "Revocation needs the computer online",
          plain: true,
        }),
        setRow("trash-2", "Remove from this device", {
          danger: true,
          dead: "Remove this computer from Octant?",
          plain: true,
        }),
      ])}`,
  });
}

function pairScreen() {
  return pageHTML("pair", {
    title: "Add computer",
    body: `
      <div class="pair-view">
        <div class="vf">
          <span class="corner tl"></span><span class="corner tr"></span>
          <span class="corner bl"></span><span class="corner br"></span>
          <div class="scanline"></div>
        </div>
        <div class="pair-text">Scan the code shown in Settings › Computers &amp; devices on your computer.</div>
        <button class="btn" data-sheet="paircode">Enter a code instead</button>
        <button class="btn" data-sheet="pairdetails">Type the details instead</button>
      </div>`,
  });
}

/* ============================== device pages (Lock / Home Screen / Android notif) ============================== */

/* The expanded island names the first thread waiting on the user, and says
   nothing when no thread is waiting. */
function islandNeeds() {
  const first = threadsIn("needs")[0];
  if (!first) return "";
  const label = showNames ? first.title : `a thread on ${compName(first.computer)}`;
  return `<div class="isl-needs">Needs you: ${esc(label)}</div>`;
}

function lockScreen() {
  const { active, needs } = awareCounts();
  const rows = aware().slice(0, 5).map(awareRow).join("");
  const islandCompact = `<div class="isl isl-compact"><img src="../../assets/icon.png" alt="">${showNames ? "" : '<span class="isl-g">' + I("bot", "s10") + "</span>"}<span class="isl-n">${active}</span></div>`;
  const islandMinimal = `<div class="isl isl-minimal">${I("bot", "s12")}</div>`;
  const islandExpanded = `<div class="isl isl-expanded">
      <div class="isl-top"><img src="../../assets/icon.png" alt="" class="isl-logo"><span class="isl-count">${active} agents</span></div>
      ${aware()
        .slice(0, 2)
        .map((a) => {
          const t = threadById(a.tid);
          const nm = showNames ? t.title : `Thread on ${compName(t.computer)}`;
          return `<div class="isl-row"><span class="isl-t">${esc(nm.length > 26 ? nm.slice(0, 26) + "…" : nm)}</span><span class="isl-s" style="color:${PHASE_COLOR[a.phase]}">${a.status}</span></div>`;
        })
        .join("")}
      ${islandNeeds()}
    </div>`;
  return `
  <section class="screen device" data-route="lock">
    <div class="wallpaper"></div>
    <div class="lock-body">
      <div class="lock-date">Tuesday 25 November</div>
      <div class="lock-clock">9:41</div>
      <div class="la-card" id="la-card">
        <div class="la-head">
          <img src="../../assets/icon.png" alt="" class="la-logo">
          <span class="la-title" id="la-title">${active} active agents · ${needs} needs you</span>
          <button class="la-stale" id="la-stale">Out of date</button>
        </div>
        <div class="la-rows" id="la-rows">${rows}</div>
      </div>
      <div class="isl-label">Dynamic Island</div>
      <div class="isl-row-wrap">
        <div class="isl-col"><div class="isl-cap">compact</div>${islandCompact}</div>
        <div class="isl-col"><div class="isl-cap">minimal</div>${islandMinimal}</div>
        <div class="isl-col"><div class="isl-cap">expanded</div>${islandExpanded}</div>
      </div>
    </div>
    <div class="lock-homebar"></div>
  </section>`;
}

function widgetScreen() {
  const { active, needs } = awareCounts();
  const smallRows = aware()
    .slice(0, 2)
    .map((a) => {
      const t = threadById(a.tid);
      const nm = showNames ? t.title : `Thread on ${compName(t.computer)}`;
      return `<div class="wg-row"><span class="wg-t">${esc(nm.length > 22 ? nm.slice(0, 22) + "…" : nm)}</span><span class="wg-s" style="color:${PHASE_COLOR[a.phase]}">${a.status}</span></div>`;
    })
    .join("");
  const medRows = aware()
    .slice(0, 4)
    .map((a) => {
      const t = threadById(a.tid);
      const nm = showNames ? t.title : `Thread on ${compName(t.computer)}`;
      return `<div class="wg-row"><span class="wg-t">${esc(nm.length > 30 ? nm.slice(0, 30) + "…" : nm)}</span><span class="wg-s" style="color:${PHASE_COLOR[a.phase]}">${a.status}</span></div>`;
    })
    .join("");
  const icons = [
    "message-square",
    "bot",
    "git-pull-request",
    "inbox",
    "settings",
    "search",
    "image",
    "map",
    "music",
    "camera",
    "mail",
    "calendar",
    "clock",
    "cloud",
    "folder",
    "globe",
    "phone",
    "video",
    "wallet",
    "book",
    "gamepad-2",
    "newspaper",
    "shopping-bag",
    "heart-pulse",
  ];
  const grid = icons.map((ic) => `<div class="appicon">${I(ic, "s22")}</div>`).join("");
  return `
  <section class="screen device" data-route="homescreen">
    <div class="wallpaper wp-home"></div>
    <div class="hs-grid">${grid}</div>
    <div class="hs-widgets">
      <div class="wg wg-small">
        <div class="wg-head"><img src="../../assets/icon.png" alt=""><span class="wg-count">${active}</span><span class="wg-sub">· ${needs} needs you</span></div>
        ${smallRows}
      </div>
      <div class="wg wg-medium">
        <div class="wg-head"><img src="../../assets/icon.png" alt=""><span class="wg-count">${active} agents</span><span class="wg-sub">· ${needs} needs you</span></div>
        ${medRows}
      </div>
    </div>
    <div class="lock-homebar"></div>
  </section>`;
}

function androidNotifScreen() {
  const { active, needs } = awareCounts();
  const rows = aware()
    .slice(0, 4)
    .map((a) => {
      const t = threadById(a.tid);
      const nm = showNames ? t.title : `Thread on ${compName(t.computer)}`;
      return `<div class="an-row"><span class="an-dot" style="background:${PHASE_COLOR[a.phase]}"></span><span class="an-t">${esc(nm.length > 30 ? nm.slice(0, 30) + "…" : nm)}</span><span class="an-s" style="color:${PHASE_COLOR[a.phase]}">${a.status}</span></div>`;
    })
    .join("");
  return `
  <section class="screen device" data-route="android-notification">
    <div class="wallpaper wp-android"></div>
    <div class="an-shade">
      <div class="an-time">9:41</div>
      <div class="an-date">Tue, Nov 25</div>
      <div class="an-card">
        <div class="an-head">
          <img src="../../assets/icon.png" alt="" class="an-logo">
          <div class="an-app"><div class="an-appname">Octant</div><div class="an-appsub">Live Update · now</div></div>
        </div>
        <div class="an-title">${active} working · ${needs} needs you</div>
        <div class="an-rows">${rows}</div>
        <div class="an-actions"><button class="an-open">Open</button></div>
      </div>
      <div class="an-hint">Material notification shade · fictional preview</div>
    </div>
  </section>`;
}

/* ============================== side panes ============================== */

const PANES_FILES = [
  { path: "apps/server/src/sync/worker.ts", add: 20, del: 5, diff: PR2864.files[0].diff },
  { path: "packages/shared/src/hash.ts", add: 14, del: 3, diff: null },
];
const PANES_COMMITS = PR2864.commits.slice(0, 3);
/* A thread without a Project has no checkout, so nothing to say about one. */
const paneSegs = (t) =>
  t.project ? ["Env", "Review", "Files", "Context", "Agents"] : ["Context", "Agents"];
const paneSeg = (t) => {
  const segs = paneSegs(t);
  return segs.includes(panesState.seg) ? panesState.seg : segs[0];
};
const PROJECT_FILES = [
  ["folder", "apps"],
  ["folder", "docs"],
  ["folder", "packages"],
  ["file-code-2", "package.json"],
  ["file-text", "README.md"],
];

const diffLinesHTML = (diff) =>
  diff
    .map(([kind, line, text]) => {
      const sign = kind === "add" ? "+" : kind === "del" ? "−" : " ";
      return `<div class="dline ${kind}"><span class="ln">${line}</span><span class="pm">${sign}</span><span class="lc">${esc(text.replace(/^[+-]/, ""))}</span></div>`;
    })
    .join("");
const statHTML = (f) => `<span class="add">+${f.add}</span> <span class="del">−${f.del}</span>`;
const paneRow = (attrs, icon, label, val, sub = "") => `
  <button class="set-row" ${attrs}>
    <span class="set-ic plain">${I(icon, "s18")}</span>
    <span class="set-main"><span class="set-label">${label}</span>${sub ? `<span class="set-sub">${sub}</span>` : ""}</span>
    <span class="set-val">${val}</span>${I("chevron-right", "s16 set-chev")}
  </button>`;

function panesContentHTML(t) {
  const { view, file } = panesState;
  const seg = paneSeg(t);
  const fact = (icon, label, val) => setRow(icon, label, { val, plain: true });
  const opens = (icon, label) => setRow(icon, label, { dead: LATER, chevron: true, plain: true });
  if (view === "diff" && file)
    return `
    <button class="act back-act" data-panes="back">${I("chevron-left", "s16")}Files</button>
    <div class="pd-path mono">${esc(file.path)}</div>
    <div class="card diff">${file.diff ? diffLinesHTML(file.diff) : emptyNote("Diff not available in this preview.")}</div>`;
  if (seg === "Env")
    return `
    ${groupHead("Views")}
    ${setGroup([opens("globe", "Browser"), opens("monitor", "Desktop")])}
    ${groupHead("Environment")}
    ${setGroup([
      fact("folder", "Project", esc(t.project)),
      ...(t.branch
        ? [fact("git-branch", "Branch", `<span class="mono">${esc(t.branch)}</span>`)]
        : []),
      paneRow('data-panes="review"', "file-diff", "Changes", statHTML({ add: 34, del: 8 })),
      ...(t.pull
        ? [
            paneRow(
              `data-pr-link="${t.pull}"`,
              "git-pull-request",
              "Pull request",
              pullNumber(t.pull),
            ),
          ]
        : []),
    ])}
    ${groupHead("Project tools")}
    ${setGroup([opens("terminal", "Terminal")])}`;
  if (seg === "Files") return setGroup(PROJECT_FILES.map(([icon, name]) => opens(icon, name)));
  if (seg === "Review")
    return `
    ${setGroup(PANES_FILES.map((f, i) => paneRow(`data-panes-file="${i}"`, "file-code-2", esc(f.path.split("/").at(-1)), statHTML(f), esc(f.path.split("/").slice(0, -1).join("/")))))}
    ${groupHead("Recent commits")}
    ${setGroup(PANES_COMMITS.map((c) => setRow("git-commit-horizontal", c.msg, { sub: `${c.hash} · ${c.time} ago`, plain: true })))}`;
  if (seg === "Context")
    return `
    <div class="ctx-bar"><div class="ctx-fill" style="width:62%"></div><span class="ctx-label">62% · 124k of 200k</span></div>
    ${setGroup([
      fact("monitor", "System", "42k"),
      fact("message-square", "Conversation", "68k"),
      fact("wrench", "Tools", "9k"),
      fact("folder", "Files", "5k"),
    ])}
    ${setFooter("Compacts automatically near the limit.")}`;
  return `
    ${setGroup([
      setRow("circle-play", "Working", { val: "2", ink: "ink-working", plain: true }),
      setRow("circle-check", "Done", { val: "3", ink: "ink-finished", plain: true }),
    ])}
    ${groupHead("Latest")}
    ${setGroup([
      setRow("sparkles", "Read the sync worker", {
        sub: "Found two blocking reads · 6m ago",
        plain: true,
      }),
      setRow("bug", "Reproduce the pairing flake", {
        sub: "Reproduced on Devbox · 22m ago",
        plain: true,
      }),
    ])}`;
}

function inspectorHTML() {
  const t = currentThread();
  const at = paneSeg(t);
  return `<div class="segmented" role="tablist">${paneSegs(t)
    .map(
      (s) =>
        `<button role="tab" class="${s === at ? "on" : ""}" aria-selected="${s === at}" data-panes-seg="${s}">${s}</button>`,
    )
    .join("")}</div>${panesContentHTML(t)}`;
}
/* Without a pane named, the one that was last shown. */
function showPanes({ seg = panesState.seg, view = "root", file = null } = {}) {
  panesState = { seg, view, file };
  $$(".panes-host", phone).forEach((host) => {
    host.innerHTML = inspectorHTML();
  });
}
const panesSheetHTML = () => `
  <div class="sheet-head"><h2>Views and panes</h2></div>
  <div class="scroll panes-host">${inspectorHTML()}</div>`;

/* ============================== drafts ============================== */

const drafts = new Map();
const getDrafts = (key) => {
  if (!drafts.has(key)) drafts.set(key, []);
  return drafts.get(key);
};

function attachChipsHTML(key) {
  const list = getDrafts(key);
  if (!list.length) return "";
  return `<div class="attachchips">${list
    .map(
      (a, i) => `
    <span class="attachchip">${I(a.icon)}<span>${esc(a.name)}</span>
      <button data-unattach="${i}" aria-label="Remove">${I("x")}</button>
    </span>`,
    )
    .join("")}</div>`;
}

/* What is typed and what is attached belong to the conversation, so they are
   there when its page is opened again. */
const textDrafts = new Map();
function restoreDraft(s) {
  const input = $(".composer input", s.el);
  if (!input || !textDrafts.get(s.route)) return;
  input.value = textDrafts.get(s.route);
  syncSend(s.el);
}
/* While a turn runs the button stops it, until there is something to send. */
function syncSend(screen) {
  const btn = $(".sendbtn", screen);
  if (!btn) return;
  const typed = $(".msg-input", screen).value.trim().length > 0;
  btn.classList.toggle("typed", typed);
  btn.setAttribute("aria-label", btn.classList.contains("stop") && !typed ? "Stop" : "Send");
}
function refreshComposerChips(route) {
  allScreens()
    .filter((s) => s.route === route)
    .forEach((s) => {
      $(".attachchips", s.el)?.remove();
      $(".composer .field", s.el)?.insertAdjacentHTML("beforebegin", attachChipsHTML(route));
    });
}

const SHARE_ITEMS = [
  { name: "Photo · IMG_4821", icon: "image" },
  { name: "Photo · IMG_4822", icon: "image" },
  { name: "Spec.pdf", icon: "file-text" },
];

function sendSheetHTML() {
  const dest = (to, mark, title, sub, off) => `
    <button class="destrow" data-dest="${to}"${off ? " disabled" : ""}>
      ${mark}<span class="main"><span class="d1">${esc(title)}</span><span class="d2">${esc(sub)}</span></span>
    </button>`;
  const threads = ["sync", "pairing", "botsplan", "payload"].map((id) => {
    const t = threadById(id);
    const off = id === "botsplan";
    const where = [compName(t.computer), t.project].filter(Boolean).join(" · ");
    return dest(
      `thread/${id}`,
      projectMark(t.project),
      t.title,
      off ? "This thread can’t accept PDFs" : where,
      off,
    );
  });
  return `
  <div class="attach-strip">
    <div class="thumb g1">${I("image")}</div>
    <div class="thumb g2">${I("image")}</div>
    <div class="thumb"><div class="pdf">${I("file-text")}<span>Spec.pdf</span></div></div>
  </div>
  <label class="searchfield still">${I("search", "s18")}<input placeholder="Search threads" aria-label="Search threads" autocomplete="off"></label>
  <div class="scroll">
    ${dest("new", `<span class="pmark quiet">${I("square-pen")}</span>`, "New thread", "Start a fresh thread on Studio Mac")}
    ${groupHead("Threads")}
    ${threads.join("")}
    ${botsOn ? groupHead("Bots") + BOTS.map((b) => dest(`bot/${b.id}`, botAvatarHTML(b, 30), b.name, b.role)).join("") : ""}
  </div>`;
}

/* ============================== screens by route ============================== */

// A Map, so a route name read from the address (#/constructor) finds no
// builder rather than a property every object has.
const SCREEN_BUILDERS = new Map(
  Object.entries({
    threads: threadsScreen,
    inbox: inboxScreen,
    prs: prsScreen,
    bots: botsScreen,
    overview: overviewScreen,
    list: countScreen,
    thread: threadScreen,
    new: newScreen,
    pr: prScreen,
    bot: botScreen,
    settings: settingsScreen,
    computer: computerScreen,
    pair: pairScreen,
    "no-pr": () =>
      nothingOpen(
        "no-pr",
        "git-pull-request",
        "Select a pull request",
        "Choose a pull request from the sidebar to review changes, checks, and comments.",
      ),
    "no-bot": () =>
      nothingOpen("no-bot", "bot", "Select a bot", "Choose a bot from the sidebar to talk to it."),
    lock: lockScreen,
    homescreen: widgetScreen,
    "android-notification": androidNotifScreen,
  }),
);
function buildScreen(route) {
  const { name, arg } = parseRoute(route);
  const builder = SCREEN_BUILDERS.get(name);
  // An address naming no screen shows the Overview, built like any other.
  if (typeof builder !== "function") return buildScreen("overview");
  const tmp = document.createElement("div");
  tmp.innerHTML = builder(arg);
  const el = tmp.firstElementChild;
  if (name === "thread") renderConversation(el, route);
  return el;
}

/* A thread's transcript is fixture markup plus what the user did to it here:
   replies they sent and how many fixture entries a rewind kept. Pages rebuild
   from this, so a reply is still there when the thread is opened again. The
   question the thread asks is part of it, not an entry, and stays. */
const conversations = new Map();
function conversationOf(route) {
  let c = conversations.get(route);
  if (!c) {
    c = { keptFixtures: null, sent: [] };
    conversations.set(route, c);
  }
  return c;
}
const conversationEntries = (transcript) =>
  [...transcript.children].filter((e) => !e.matches(".t-ask"));
function sentMessageEl(text) {
  const div = document.createElement("div");
  div.className = "msg-user";
  div.dataset.sent = "";
  div.textContent = text;
  return div;
}
function renderConversation(screenEl, route) {
  const transcript = $(".transcript", screenEl);
  const c = conversations.get(route);
  if (!transcript || !c) return;
  if (c.keptFixtures !== null)
    conversationEntries(transcript)
      .slice(c.keptFixtures)
      .forEach((e) => e.remove());
  c.sent.forEach((text) => transcript.append(sentMessageEl(text)));
}

/* ============================== thread state ============================== */

const LIVE_SCREENS = new Set(["threads", "inbox", "prs", "bots", "overview", "list"]);

/* Redraw everything that counts or lists threads, where the person left it. The
   search field stays as it is, with the keyboard on it. */
function redraw(s) {
  const { name, arg } = parseRoute(s.route);
  if (name === "thread") {
    const t = threadById(arg);
    $(".titles .t", s.el).textContent = t.title;
    $(".titles .s", s.el).innerHTML = threadSub(t);
    $(".t-ask", s.el).innerHTML = threadAskHTML(t);
    $(".t-chip", s.el).innerHTML = threadChipHTML(t);
    $(".t-settled", s.el).innerHTML = settledBannerHTML(t);
    $(".sendbtn", s.el).classList.toggle("stop", runs(t));
    syncSend(s.el);
    return;
  }
  if (!LIVE_SCREENS.has(name)) return;
  const fresh = buildScreen(s.route);
  for (const part of [".scroll-in", ".shelves", ".listname .pn"]) {
    const el = $(part, s.el);
    if (!el) continue;
    const box = part === ".scroll-in" ? el.parentElement : el;
    const y = box.scrollTop;
    el.replaceChildren(...$(part, fresh).childNodes);
    box.scrollTop = y;
  }
}
function refreshData() {
  allScreens().forEach(redraw);
  if (deviceRoute) drawDevicePage();
  layoutWindow();
}

/* opening a thread moves its read cursor */
function markRead(t) {
  if (!t.unread) return;
  t.unread = false;
  refreshData();
}

function setRest(t, action) {
  const refused =
    ["settle", "snooze"].includes(action) || !isConnected(t) ? restRefusal(t, action) : null;
  if (refused) {
    toast(refused);
    return false;
  }
  if (action === "settle") {
    t.settled = true;
    t.snoozed = false;
  }
  if (action === "unsettle") t.settled = false;
  if (action === "snooze") t.snoozed = true;
  if (action === "wake") t.snoozed = false;
  toast(
    {
      settle: "Thread settled",
      unsettle: "Thread un-settled",
      snooze: "Snoozed until tomorrow",
      wake: "Thread woken",
    }[action],
  );
  refreshData();
  return true;
}

function answerAsk(t) {
  t.status = "working";
  t.ask = undefined;
  t.elapsed = "now";
  refreshData();
}

/* Settle the whole group, except what its computer would refuse. */
function settleAll(key) {
  const rows = settleable(key);
  rows.forEach((t) => Object.assign(t, { settled: true, snoozed: false }));
  toast(`${rows.length} threads settled`);
  refreshData();
}

function startThread(prompt) {
  const id = `new-${THREADS.length}`;
  THREADS.unshift({
    id,
    title: prompt || "New thread",
    computer: newThread.computer,
    project: newThread.project,
    status: "working",
    elapsed: "now",
  });
  const c = conversationOf(`thread/${id}`);
  Object.assign(c, { keptFixtures: 0, sent: prompt ? [prompt] : [] });
  relayout(() => {
    for (const desk of Object.values(desks)) {
      const at = desk.findIndex((s) => s.route === "new");
      if (at >= 0) dropPages(desk, at);
    }
  });
  openPage(`thread/${id}`);
  refreshData();
  record();
}

/* ============================== sheets & menus ============================== */

const sheetRoot = $("#sheet-root");
let openSheet = null;
let sheetTimer = null;

const SHEETS = {
  send: sendSheetHTML,
  panes: panesSheetHTML,
  model: modelSheetHTML,
  paircode: paircodeSheetHTML,
  pairdetails: pairdetailsSheetHTML,
  rewind: rewindSheetHTML,
};

function openSheetEl(kind) {
  closeMenus();
  closeAlert();
  clearTimeout(sheetTimer);
  sheetRoot.innerHTML = `
    <div class="sheet-backdrop" data-close-sheet></div>
    <div class="sheet" id="sheet" role="dialog" aria-modal="true">
      <div class="grabber"></div>${SHEETS[kind]()}
    </div>`;
  sheetRoot.classList.remove("closing");
  sheetRoot.classList.add("open");
  openSheet = kind;
  const sheet = $("#sheet");
  sheet.addEventListener("pointerdown", onSheetPointerDown);
  bindSheetContent(sheet, kind);
}

function closeSheet() {
  if (!openSheet) return;
  openSheet = null;
  sheetRoot.classList.add("closing");
  sheetTimer = setTimeout(() => {
    sheetRoot.classList.remove("open", "closing");
    sheetRoot.innerHTML = "";
  }, 300);
}

/* The sheet follows a drag that starts at its grabber. */
function onSheetPointerDown(e) {
  const sheet = $("#sheet");
  if (e.clientY - sheet.getBoundingClientRect().top > 34 || e.target.closest("button")) return;
  let dy = 0;
  const move = (ev) => {
    dy = Math.max(0, (ev.clientY - e.clientY) / zoom);
    sheet.style.transition = "none";
    sheet.style.transform = `translateY(${dy}px)`;
  };
  const up = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    sheet.style.transition = "";
    sheet.style.transform = "";
    if (dy > 90) closeSheet();
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
}

function bindSheetContent(sheet, kind) {
  if (kind === "send") {
    $$("[data-dest]", sheet).forEach((el) =>
      el.addEventListener("click", () => {
        const { dest } = el.dataset;
        getDrafts(dest).push(...SHARE_ITEMS);
        closeSheet();
        refreshComposerChips(dest);
        go(`#/${dest}`);
      }),
    );
    const search = $("input", sheet);
    search.addEventListener("input", () => {
      const q = search.value.toLowerCase();
      $$(".destrow", sheet).forEach((r) => {
        r.hidden = !r.textContent.toLowerCase().includes(q);
      });
    });
  }
  if (kind === "model") bindModelSheet(sheet);
  $("[data-pair-go]", sheet)?.addEventListener("click", () => {
    closeSheet();
    toast(kind === "paircode" ? "Comparing codes…" : "Connecting…");
  });
  $("[data-rewind-go]", sheet)?.addEventListener("click", () => {
    closeSheet();
    doRewind();
  });
}

/* ---------- model sheet ---------- */

function modelSheetHTML() {
  const tick = `<span class="tick">${I("check", "s18")}</span>`;
  return `
  <div class="sheet-head"><h2>Model</h2></div>
  <div class="scroll">
    ${MODEL_GROUPS.map(
      (g) =>
        groupHead(g.provider) +
        setGroup(
          g.models.map(
            (m) => `
        <button class="set-row" data-model="${esc(m)}" aria-pressed="${m === modelState.model}">
          <span class="set-main"><span class="set-label">${esc(m)}</span></span>${tick}
        </button>`,
          ),
        ),
    ).join("")}
    ${groupHead("Reasoning")}
    <div class="segmented" id="effort-seg">
      ${EFFORTS.map((e) => `<button class="${modelState.effort === e ? "on" : ""}" data-effort="${e}">${e}</button>`).join("")}
    </div>
  </div>`;
}

function bindModelSheet(sheet) {
  sheet.addEventListener("click", (e) => {
    const model = e.target.closest("[data-model]");
    const effort = e.target.closest("[data-effort]");
    if (model) {
      modelState.model = model.dataset.model;
      $$("[data-model]", sheet).forEach((b) => b.setAttribute("aria-pressed", b === model));
    } else if (effort) {
      modelState.effort = effort.dataset.effort;
      $$("[data-effort]", sheet).forEach((b) => b.classList.toggle("on", b === effort));
    } else return;
    $$(".modelchip").forEach((chip) => (chip.outerHTML = modelChipHTML()));
  });
}

/* ---------- pair sheets ---------- */

function paircodeSheetHTML() {
  return `
  <div class="sheet-head"><h2>Enter a code</h2></div>
  <div class="scroll form">
    <label>Pairing code<input placeholder="XXXX-XXXX" autocomplete="off"></label>
    <div class="compare-code">Compare on your computer: <b>4F7-K2Q</b></div>
    <button class="btn proceed" data-pair-go>Pair</button>
  </div>`;
}

function pairdetailsSheetHTML() {
  return `
  <div class="sheet-head"><h2>Connection details</h2></div>
  <div class="scroll form">
    <label>Address<input placeholder="studio.local" autocomplete="off"></label>
    <label>Pairing code<input placeholder="XXXX-XXXX" autocomplete="off"></label>
    <button class="btn proceed" data-pair-go>Pair</button>
  </div>`;
}

/* ---------- rewind ---------- */

let msgTargetEl = null;

function rewindSheetHTML() {
  return `
  <div class="rewind-body">
    <h2>Rewind to this message?</h2>
    <p>The later messages are removed, and your message returns to the composer.</p>
    <div class="btnrow">
      <button class="btn" data-close-sheet>Cancel</button>
      <button class="btn danger" data-rewind-go>Rewind</button>
    </div>
  </div>`;
}

function doRewind() {
  const t = msgTargetEl;
  // The thread may have left the screen while its sheet stayed open (browser
  // Back), so this is asked before anything is read from its screen.
  if (!t || !t.isConnected || !screenOf(t)) {
    toast("Nothing to rewind");
    return;
  }
  if (routeStale(screenOf(t).route)) {
    toast("This thread is read-only while its computer is offline");
    return;
  }
  const transcript = t.closest(".transcript");
  if (!transcript) return;
  const route = screenOf(t).route;
  const entries = conversationEntries(transcript);
  const at = entries.indexOf(t);
  if (at < 0) {
    toast("Nothing to rewind");
    return;
  }
  // rewinding to a message of yours removes it too and returns it to the composer
  const isUser = t.classList.contains("msg-user");
  const keep = isUser ? at : at + 1;
  if (isUser) {
    const input = t.closest(".screen").querySelector(".msg-input");
    if (input) {
      input.value = t.textContent.trim();
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
  }
  const c = conversationOf(route);
  const fixtures = entries.filter((e) => !e.matches("[data-sent]")).length;
  if (keep <= fixtures) {
    c.keptFixtures = keep;
    c.sent = [];
  } else c.sent = c.sent.slice(0, keep - fixtures);
  allScreens()
    .filter((o) => o.route === route)
    .forEach((o) => {
      const tr = o.el.querySelector(".transcript");
      if (tr)
        conversationEntries(tr)
          .slice(keep)
          .forEach((e) => e.remove());
    });
  toast("Rewound");
}

function openMessageMenu(x, y, target) {
  msgTargetEl = target;
  // A thread whose computer is offline is read-only: nothing in it can be
  // rewound, as its composer cannot send.
  const readOnly = routeStale(screenOf(target).route);
  const rewind = { label: "Rewind to here", icon: "history", run: () => openSheetEl("rewind") };
  const items = [
    { label: "Copy", icon: "copy", run: () => toast("Copied to clipboard") },
    { label: "Fork from here", icon: "git-fork", run: () => toast("Forked — new thread created") },
    ...(readOnly ? [] : [rewind]),
    { label: "Share", icon: "share", run: () => toast("Share sheet opened") },
  ];
  placeMenu(showMenu(items), x, y);
}

/* ---------- menus ---------- */

const menuRoot = $("#menu-root");

const filterMenu = (key, labels) => () =>
  [FILTER_ALL[key], ...labels].map((label) => ({
    label,
    on: (threadFilter[key] || FILTER_ALL[key]) === label,
    run: () => {
      threadFilter[key] = label === FILTER_ALL[key] ? null : label;
      refreshData();
    },
  }));
const choices = (labels, at) => () => labels.map((label, i) => ({ label, on: i === at }));
const later = (label, icon) => ({
  label,
  icon,
  run: () => toast(`${label} is not in this preview`),
});
const overviewItem = {
  label: "Overview",
  icon: "activity",
  run: () => openRow("overview", topPage()?.el),
};
const SELECT = later("Select", "circle-check");
const ANYTHING = later("Go to anything", "search");
const ARCHIVED = later("Archived", "archive");
const ELSEWHERE = [
  overviewItem,
  later("To-dos", "list-todo"),
  later("Artifacts", "layers"),
  later("Automations", "clock"),
];

/* What a page offers, in its own header on a phone and first under More in a
   wide window. */
function threadItems() {
  const t = currentThread();
  const offline = !isConnected(t);
  const panes = { label: "Views and panes", icon: "layout-grid", run: () => openPanes() };
  return [
    ...(inspectorFits() ? [] : [panes]),
    ...(t.project
      ? [{ label: "Changes", icon: "git-branch", run: () => openPanes("Review") }]
      : []),
    ...(t.pull
      ? [
          {
            label: `Pull request #${t.pull}`,
            icon: "git-pull-request",
            run: () => openRow(`pr/${t.pull}`, topPage().el),
          },
        ]
      : []),
    { label: `Access: ${modeState}`, icon: "shield-check", sub: "mode" },
    ...restItems(t),
    pinItem(t),
    { label: "Rename", icon: "pencil" },
    { label: "Archive", icon: "archive", danger: true, disabled: offline },
  ];
}
const pinItem = (t) => ({
  label: t.pinned ? "Unpin" : "Pin",
  icon: "pin",
  run: () => {
    t.pinned = !t.pinned;
    toast(t.pinned ? "Thread pinned" : "Thread unpinned");
    refreshData();
  },
});
const PULL_ITEMS = [
  { label: "Copy link", icon: "copy" },
  { label: "Open on GitHub", icon: "external-link" },
  { label: "Subscribe", icon: "bell" },
  { sep: true },
  { label: "Close pull request", icon: "circle-x", danger: true },
];
const BOT_ITEMS = [
  { label: "Edit role", icon: "pencil" },
  { label: "Sleep schedule", icon: "alarm-clock" },
  { sep: true },
  { label: "Delete bot", icon: "trash-2", danger: true },
];
function moreItems() {
  const own = { thread: threadItems, pr: () => PULL_ITEMS, bot: () => BOT_ITEMS }[
    kindOf(topPage())
  ];
  const shown = win.overlays ? drawerOpen : !listHidden;
  return [
    ...(own ? [...own(), { sep: true }] : []),
    ANYTHING,
    { label: shown ? "Hide sidebar" : "Show sidebar", icon: "app-window", run: toggleList },
    ...ELSEWHERE,
  ];
}

const MENUS = {
  more: moreItems,
  threadmore: threadItems,
  prmore: PULL_ITEMS,
  botmore: BOT_ITEMS,
  // the list's own menu in a wide window, where its filters have no line
  threads: () => [
    { label: "Computers", icon: "monitor", sub: "computers", value: threadFilter.computers },
    { label: "Projects", icon: "folder", sub: "projects", value: threadFilter.projects },
    { label: "Arrangement", icon: "sliders-horizontal", sub: "arrange" },
    { sep: true },
    later("Add project", "plus"),
    SELECT,
    overviewItem,
    ARCHIVED,
  ],
  threadsmore: () => [SELECT, ANYTHING, { sep: true }, ...ELSEWHERE, { sep: true }, ARCHIVED],
  pulls: choices(["Pull requests", "Issues"], 0),
  computers: filterMenu(
    "computers",
    Object.values(COMPUTERS).map((c) => c.name),
  ),
  projects: filterMenu("projects", Object.keys(PROJECTS)),
  arrange: choices(["Status", "Projects", "Recent"], 0),
  prstate: choices(["Any state", "Open", "Draft", "Merged"], 0),
  prfilters: choices(["All repositories", "Ogard-Labs/octant", "Ogard-Labs/octant-site"], 0),
  mode: () => MODE_OPTIONS.map((label) => ({ label, on: label === modeState })),
  settheme: () => ["System", "Light", "Dark"].map((l) => ({ label: l, on: themeLabel() === l })),
  setbg: choices(["Off", "Octant artifact", "Atmosphere photo", "Your photo"], 0),
  mergeinfo: choices(["Squash and merge", "Merge pull request", "Rebase and merge"], 0),
  newproject: () =>
    [...Object.keys(PROJECTS), null].map((p) => ({
      label: p ?? "Without a project",
      on: newThread.project === p,
      run: () => chooseNew({ project: p }),
    })),
  newcomputer: () =>
    Object.entries(COMPUTERS).map(([id, c]) => ({
      label: c.name,
      on: newThread.computer === id,
      disabled: c.status !== "connected",
      reason: `${c.name} is offline`,
      run: () => chooseNew({ computer: id }),
    })),
};
function chooseNew(change) {
  Object.assign(newThread, change);
  $(".page[data-route='new'] .scroll-in", stageCol)?.replaceChildren(
    ...$(".scroll-in", buildScreen("new")).childNodes,
  );
}

/* Keep a menu inside the frame, and above its button where there is no room
   under it. */
function placeMenu(menu, x, y, { alignRight = false, flipTop = null } = {}) {
  menuRoot.classList.add("open");
  let [left, top] = inFrame(x, y);
  const w = menu.offsetWidth;
  const h = menu.offsetHeight;
  if (alignRight) left -= w;
  if (top + h > win.h - 16 && flipTop !== null) top = inFrame(0, flipTop)[1] - h;
  menu.style.left = `${clamp(left, 8, win.w - w - 8)}px`;
  menu.style.top = `${clamp(top, 8, Math.max(8, win.h - h - 16))}px`;
}

function currentThread() {
  const open = stackNow().findLast((s) => kindOf(s) === "thread");
  return threadById(open && parseRoute(open.route).arg);
}

/* Settle and Snooze with the reason where the host would refuse them. */
function restItems(t) {
  const item = (label, icon, action) => {
    const refused = restRefusal(t, action);
    const undo = action === "unsettle" || action === "wake";
    const reason = undo && isConnected(t) ? null : refused;
    return { label, icon, disabled: !!reason, reason, run: () => setRest(t, action) };
  };
  return [
    t.snoozed ? item("Wake", "moon", "wake") : item("Snooze", "moon", "snooze"),
    t.settled ? item("Un-settle", "history", "unsettle") : item("Settle", "check", "settle"),
  ];
}

/** Whether the thread a screen shows is on a computer that is offline. */
function routeStale(route) {
  const { name, arg } = parseRoute(route);
  return name === "thread" && !isConnected(threadById(arg));
}

const menuItemHTML = (it, i) =>
  it.sep
    ? `<div class="msep"></div>`
    : `<button role="menuitem" class="${it.danger ? "mdanger" : ""}${it.disabled ? " mdisabled" : ""}" data-item="${i}">
        ${it.icon ? I(it.icon, "s18") : ""}<span>${esc(it.label)}</span>
        ${it.value ? `<span class="mval">${esc(it.value)}</span>` : ""}
        ${it.on ? I("check", "s16 mon") : ""}${it.sub ? I("chevron-right", "s14 msub") : ""}
      </button>`;

/* Draw a menu's items and hand back the one that was picked. */
function showMenu(items, onPick = () => {}) {
  closeMenus();
  menuRoot.innerHTML = `<div class="menu-backdrop"></div><div class="menu" role="menu">${items.map(menuItemHTML).join("")}</div>`;
  const menu = $(".menu", menuRoot);
  $$("button", menu).forEach((b) =>
    b.addEventListener("click", () => {
      const item = items[+b.dataset.item];
      closeMenus();
      if (item.disabled) toast(item.reason || `${compName(currentThread().computer)} is offline`);
      else if (item.run) item.run();
      else onPick(item);
    }),
  );
  return menu;
}

function openMenu(key, anchorEl) {
  const source = MENUS[key];
  if (!source) return;
  const r = anchorEl.getBoundingClientRect();
  const menu = showMenu(typeof source === "function" ? source() : source, (item) => {
    if (item.sub) openMenu(item.sub, anchorEl);
    else onMenuPick(key, item.label, anchorEl);
  });
  placeMenu(menu, r.right, r.bottom + 6, { alignRight: true, flipTop: r.top - 8 });
}

function closeMenus() {
  menuRoot.classList.remove("open");
  menuRoot.innerHTML = "";
}

const FULL_ACCESS =
  "Full access lets agents run commands and change files without asking. Use it only on a computer and Project you trust.";
function setMode(label) {
  modeState = label;
  $$(".accesschip").forEach((chip) => (chip.outerHTML = accessChipHTML()));
  toast(`Access: ${label}`);
}

function onMenuPick(key, label, anchor) {
  if (key === "settheme") {
    setThemePref(label.toLowerCase());
    return;
  }
  if (key === "mode") {
    if (label !== "Full access") {
      setMode(label);
      return;
    }
    openAlert({
      title: "Full access",
      msg: FULL_ACCESS,
      actions: [
        { label: "Cancel" },
        { label: "Use Full access", tone: "danger", fn: () => setMode("Full access") },
      ],
    });
    return;
  }
  if (key === "prstate") $("span", anchor).textContent = label;
  if (label === "Archive") toast("Thread archived");
  else if (label === "Rename") toast("Rename: touch and hold its row in the list");
  else toast(label);
}

/* ---------- alert ---------- */

const alertRoot = $("#alert-root");
function openAlert({ title, msg, actions }) {
  closeAlert();
  alertRoot.innerHTML = `
    <div class="alert-backdrop" data-alert-close>
      <div class="alert-box" role="alertdialog">
        ${title ? `<div class="al-title">${esc(title)}</div>` : ""}
        <div class="al-msg">${esc(msg)}</div>
        <div class="al-btns">
          ${actions.map((a, i) => `<button class="al-btn ${a.tone === "danger" ? "danger" : ""}" data-alert-act="${i}">${esc(a.label)}</button>`).join("")}
        </div>
      </div>
    </div>`;
  alertRoot.classList.add("open");
  alertRoot._actions = actions;
  $$("[data-alert-act]", alertRoot).forEach((b) =>
    b.addEventListener("click", () => {
      const a = alertRoot._actions[+b.dataset.alertAct];
      closeAlert();
      a.fn?.();
    }),
  );
}
function closeAlert() {
  alertRoot.classList.remove("open");
  alertRoot.innerHTML = "";
  alertRoot._actions = null;
}
alertRoot.addEventListener("click", (e) => {
  if (e.target.dataset.alertClose !== undefined) closeAlert();
});

/* ---------- toast ---------- */

let toastEl = null;
function toast(msg) {
  if (!toastEl) {
    toastEl = document.createElement("div");
    toastEl.className = "toast";
    toastEl.setAttribute("role", "status");
    phone.appendChild(toastEl);
  }
  toastEl.textContent = msg;
  requestAnimationFrame(() => toastEl.classList.add("on"));
  clearTimeout(toastEl._t);
  toastEl._t = setTimeout(() => toastEl.classList.remove("on"), 1800);
}

/* ---------- context menu (long press) ---------- */

function openContextMenu(x, y, tid, from) {
  const t = threadById(tid);
  const items = [
    ...restItems(t),
    pinItem(t),
    { label: "Rename", icon: "pencil", run: () => renameInRow(t, from) },
    {
      label: t.unread ? "Mark as read" : "Mark as unread",
      icon: "eye",
      run: () => {
        t.unread = !t.unread;
        refreshData();
      },
    },
  ];
  placeMenu(showMenu(items), x, y);
}

function renameInRow(t, row) {
  const title = $(".t1", row);
  if (!title?.isConnected) return;
  const input = document.createElement("input");
  input.className = "rename-input";
  input.setAttribute("aria-label", "Thread name");
  input.value = t.title;
  title.replaceWith(input);
  input.focus();
  input.select();
  const done = () => {
    t.title = input.value.trim() || t.title;
    refreshData();
  };
  input.addEventListener("blur", done, { once: true });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape") input.value = "";
    if (e.key === "Enter" || e.key === "Escape") input.blur();
  });
}

/* ============================== global events ============================== */

let pressTimer = null;
let pressFired = false;
let swipe = null;
let suppressClick = false;

const holdStill = (run) => {
  pressTimer = setTimeout(() => {
    pressFired = true;
    run();
    navigator.vibrate?.(10);
  }, 480);
};
function letGo() {
  clearTimeout(pressTimer);
  pressTimer = null;
}

phone.addEventListener("pointerdown", (e) => {
  if (e.button) return;
  pressFired = false;
  suppressClick = false;
  swipe = null;
  if (e.target.closest("button,a,input,textarea,pre")) return;
  const row = e.target.closest(".rowwrap");
  const page = topPage();
  const edge = !win.wide && page && inFrame(e.clientX, 0)[0] < 26;
  const at = { x: e.clientX, y: e.clientY };
  if (edge && page.el.classList.contains("has-back")) {
    const under = stackNow().at(-2)?.el ?? lists[place].el;
    swipe = { kind: "edge", ...at, active: false, topEl: page.el, underEl: under };
  } else if (e.target.closest("[data-grip]")) {
    swipe = { kind: "grip", ...at, from: win.list };
  } else if (row) {
    holdStill(() => {
      const r = row.getBoundingClientRect();
      openContextMenu(r.left + 40, r.top + r.height / 2, row.dataset.tid, row);
    });
    swipe = { kind: "row", row, ...at, mode: null };
  } else {
    const entry = e.target.closest('[data-route^="thread/"] :is(.msg-user, .md)');
    if (entry)
      holdStill(() => {
        const r = entry.getBoundingClientRect();
        openMessageMenu(r.left + r.width / 2, r.top + 10, entry);
      });
  }
});

phone.addEventListener("pointermove", (e) => {
  if (!swipe) return;
  const dx = (e.clientX - swipe.x) / zoom;
  const dy = (e.clientY - swipe.y) / zoom;
  if (pressTimer && Math.abs(dy) > 10) letGo();

  if (swipe.kind === "grip") {
    relayout(() => {
      listWidth = clamp(swipe.from + dx, 300, win.most);
    });
  } else if (swipe.kind === "edge") {
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) swipe.active = true;
    if (!swipe.active || dx <= 0) return;
    const t = Math.min(dx / win.w, 1);
    swipe.topEl.style.transition = "none";
    swipe.topEl.style.transform = `translateX(${t * 100}%)`;
    swipe.underEl.style.transition = "none";
    swipe.underEl.style.visibility = "visible";
    swipe.underEl.style.transform = `translateX(${-18 * (1 - t)}%)`;
  } else {
    if (swipe.mode === null && Math.max(Math.abs(dx), Math.abs(dy)) > 12) {
      swipe.mode = Math.abs(dx) > Math.abs(dy) ? "h" : "v";
      letGo();
    }
    if (swipe.mode !== "h") return;
    swipe.nx = clamp(dx, -150, 0);
    const trow = $(".trow", swipe.row);
    swipe.row.classList.add("dragging");
    trow.style.transition = "none";
    trow.style.transform = `translateX(${swipe.nx}px)`;
  }
});

function endPointer(e) {
  letGo();
  if (!swipe) return;
  const { kind, topEl, underEl, row } = swipe;
  if (kind === "grip") suppressClick = true;
  if (kind === "edge") {
    for (const el of [topEl, underEl])
      Object.assign(el.style, { transition: "", transform: "", visibility: "" });
    if (swipe.active) {
      suppressClick = true;
      if ((e.clientX - swipe.x) / zoom > Math.max(80, win.w * 0.25)) goBack();
    }
  }
  if (kind === "row") {
    Object.assign($(".trow", row).style, { transition: "", transform: "" });
    if (swipe.mode === "h") {
      suppressClick = true;
      row.classList.toggle("swiped", (swipe.nx || 0) < -70);
      setTimeout(() => row.classList.remove("dragging"), 220);
    }
  }
  swipe = null;
}
phone.addEventListener("pointerup", endPointer);
phone.addEventListener("pointercancel", endPointer);
phone.addEventListener("contextmenu", (e) => {
  if (e.target.closest(".trow")) e.preventDefault();
});

// a long press or a swipe is not also a click
phone.addEventListener(
  "click",
  (e) => {
    if (!pressFired && !suppressClick) return;
    pressFired = false;
    suppressClick = false;
    e.stopPropagation();
    e.preventDefault();
  },
  true,
);
phone.addEventListener("focusin", () => setTimeout(syncKeyboard, 0));
phone.addEventListener("focusout", () => setTimeout(syncKeyboard, 0));
// pressing a composer button keeps the keyboard up
phone.addEventListener("mousedown", (e) => {
  if (e.target.closest(".composer button")) e.preventDefault();
});
phone.addEventListener("keydown", (e) => {
  // rows that open something act like buttons from the keyboard
  const row = e.target.closest?.('.row[role="button"]');
  if (row && e.target === row && (e.key === "Enter" || e.key === " ")) {
    e.preventDefault();
    row.click();
  }
  if (e.key === "Enter" && e.target.matches?.(".msg-input")) sendFrom(screenOf(e.target));
  if (e.key === "Escape" && e.target.matches?.("[data-search-in]")) closeSearch(e.target);
});
viewport.addEventListener("scroll", (e) => e.target.matches?.(".strip") && markStrips(), true);
window.addEventListener("resize", fitFrame);

/* ---------- what a press does ---------- */

function openPanes(seg) {
  showPanes({ seg });
  if (inspectorFits()) relayout(() => (sidePanes = true));
  else openSheetEl("panes");
}

function closeSearch(input) {
  const { route } = screenOf(input);
  searches[route] = "";
  searchOpen.delete(route);
  input.value = "";
  input.closest(".listbar").classList.remove("searching");
  refreshData();
}

function sendFrom(s) {
  const input = $(".msg-input", s.el);
  const text = input.value.trim();
  const { name, arg } = parseRoute(s.route);
  const held = getDrafts(s.route);
  if (!text && !held.length) return;
  input.value = "";
  textDrafts.delete(s.route);
  held.length = 0;
  refreshComposerChips(s.route);
  syncSend(s.el);
  if (name === "new") {
    startThread(text);
    return;
  }
  if (name === "bot") {
    toast("Sent");
    return;
  }
  if (text) {
    conversationOf(s.route).sent.push(text);
    $(".transcript", s.el).append(sentMessageEl(text));
  }
  // a message starts a turn, and brings a settled or snoozed thread back
  const t = threadById(arg);
  Object.assign(t, { settled: false, snoozed: false, elapsed: "now" });
  if (t.status !== "waiting") t.status = "working";
  refreshData();
  const sc = $(".scroll", s.el);
  sc.scrollTop = sc.scrollHeight;
}

const ANSWERS = { once: "Allowed once", always: "Always allowed in this Project", deny: "Denied" };

/* The first of these an element sits in decides what a press on it does. */
const PRESSES = {
  "[data-toggle-list]": toggleList,
  "[data-tab]": (el) => {
    openPlace(el.dataset.tab);
    record();
  },
  "[data-new]": () => openRow("new", topPage()?.el),
  "[data-new-bot]": () => toast("Describe the bot and Octant will draft its role"),
  "[data-back]": goBack,
  "[data-side-panes]": () => relayout(() => (sidePanes = !sidePanes)),
  "[data-count]": (el) => openRow(`list/${el.dataset.count}`, el),
  "[data-unsettle]": (el) => setRest(threadById(el.dataset.unsettle), "unsettle"),
  "[data-settle-all]": (el) => settleAll(el.dataset.settleAll),
  "[data-answer]": (el) => answerAsk(threadById(el.dataset.answer)),
  "[data-approve]": (el) => {
    answerAsk(threadById(el.dataset.tid));
    toast(ANSWERS[el.dataset.approve]);
  },
  "[data-dead]": (el) => toast(el.dataset.dead),
  "[data-menu]": (el) => openMenu(el.dataset.menu, el),
  ".rowactions button": (el) => {
    const row = el.closest(".rowwrap");
    row.classList.remove("swiped");
    setRest(threadById(row.dataset.tid), el.dataset.act);
  },
  ".rowwrap": (row) => {
    if (row.classList.contains("swiped")) row.classList.remove("swiped");
    else openRow(`thread/${row.dataset.tid}`, row);
  },
  "[data-bot]": (el) => openRow(`bot/${el.dataset.bot}`, el),
  "[data-pr]": (el) => openRow(`pr/${el.dataset.pr}`, el),
  "[data-pr-link]": (el) => {
    closeSheet();
    openRow(`pr/${el.dataset.prLink}`, topPage()?.el);
  },
  "[data-open]": (el) => openRow(el.dataset.open, el),
  "[data-shelf]": (el) => {
    const key = el.dataset.shelf;
    if (!foldedShelves.delete(key)) foldedShelves.add(key);
    refreshData();
  },
  "[data-inbox]": (el) => {
    inboxFilter = el.dataset.inbox;
    refreshData();
  },
  "[data-search]": (el) => {
    const { route, el: screen } = screenOf(el);
    searchOpen.add(route);
    $(".listbar", screen).classList.add("searching");
    $("[data-search-in]", screen).focus();
  },
  "[data-search-close]": (el) => closeSearch($("input", el.closest(".searchfield"))),
  "[data-seg]": (el) => {
    const page = el.closest(".screen");
    $$("[data-seg]", page).forEach((b) => {
      b.classList.toggle("on", b === el);
      b.setAttribute("aria-selected", b === el);
    });
    $$(".prbody", page).forEach((body, i) => (body.hidden = i !== +el.dataset.seg));
  },
  ".filehead": (el) =>
    el.setAttribute("aria-expanded", el.closest(".filecard").classList.toggle("open")),
  ".toolrun > .thead": (el) => el.parentElement.classList.toggle("open"),
  ".sendbtn": (el) => {
    const s = screenOf(el);
    if (el.classList.contains("stop") && !el.classList.contains("typed")) {
      Object.assign(threadById(parseRoute(s.route).arg), { status: "finished", ask: undefined });
      toast("Stopped");
      refreshData();
    } else sendFrom(s);
  },
  "[data-unattach]": (el) => {
    const s = screenOf(el);
    getDrafts(s.route).splice(+el.dataset.unattach, 1);
    refreshComposerChips(s.route);
  },
  "[data-sheet]": (el) => {
    if (el.dataset.sheet === "panes") openPanes(el.dataset.pane);
    else openSheetEl(el.dataset.sheet);
  },
  "[data-push]": (el) => openRow(el.dataset.push, el),
  "[data-panes-seg]": (el) => showPanes({ seg: el.dataset.panesSeg }),
  "[data-panes-file]": (el) =>
    showPanes({ seg: "Review", view: "diff", file: PANES_FILES[+el.dataset.panesFile] }),
  "[data-panes]": () => showPanes({ seg: "Review" }),
  "#la-stale": () => $("#la-card")?.classList.toggle("stale"),
};

phone.addEventListener("click", (e) => {
  const pressed = Object.keys(PRESSES)
    .map((selector) => [selector, e.target.closest(selector)])
    .filter(([, el]) => el);
  if (!pressed.length) return;
  // the innermost control wins over the row or card it sits in
  const [selector, el] = pressed.reduce((a, b) => (a[1] !== b[1] && a[1].contains(b[1]) ? b : a));
  PRESSES[selector](el);
});

/* native settings switches */
phone.addEventListener("change", (e) => {
  const sw = e.target.closest("input.set-switch[data-set]");
  if (!sw) return;
  if (sw.dataset.set === "names") {
    setNames(sw.checked);
    toast(showNames ? "Thread names shown" : "Thread names hidden");
    return;
  }
  demoPrefs[sw.dataset.set] = sw.checked;
  toast(sw.checked ? "Turned on" : "Turned off");
});

function setNames(on) {
  showNames = on;
  localStorage.setItem("octant-mock-names", on ? "1" : "0");
  $$("#names-toggle, input.set-switch[data-set='names']").forEach((s) => (s.checked = on));
  if (deviceRoute) drawDevicePage();
}

phone.addEventListener("input", (e) => {
  if (e.target.matches(".composer input")) {
    const s = screenOf(e.target);
    textDrafts.set(s.route, e.target.value);
    syncSend(s.el);
  }
  if (e.target.matches("[data-search-in]")) {
    searches[e.target.dataset.searchIn] = e.target.value;
    redraw(lists[e.target.dataset.searchIn]);
    layoutWindow();
  }
});

/* ---------- sheet backdrop / menu backdrop clicks ---------- */

sheetRoot.addEventListener("click", (e) => {
  if (e.target.dataset.closeSheet !== undefined) closeSheet();
});
menuRoot.addEventListener("click", (e) => {
  if (e.target.classList.contains("menu-backdrop")) closeMenus();
});

/* ---------- control panel ---------- */

const themeBtns = $$(".seg-light button");
function setThemePref(p) {
  themePref = p === "system" ? "system" : p;
  const eff =
    themePref === "system"
      ? window.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light"
      : themePref;
  phone.dataset.theme = eff;
  localStorage.setItem("octant-mock-theme", eff);
  localStorage.setItem("octant-mock-theme-pref", themePref);
  themeBtns.forEach((b) => b.classList.toggle("on", b.dataset.theme === eff));
  for (const tv of $$('[data-menu="settheme"] .set-val')) tv.textContent = themeLabel();
}
themeBtns.forEach((b) => b.addEventListener("click", () => setThemePref(b.dataset.theme)));

const botsCheck = $("#bots-toggle");
botsCheck.checked = botsOn;
botsCheck.addEventListener("change", () => {
  botsOn = botsCheck.checked;
  localStorage.setItem("octant-mock-bots", botsOn ? "1" : "0");
  if (!botsOn && place === "bots") openPlace("threads");
  relayout();
});

const emptyCheck = $("#empty-toggle");
emptyCheck.addEventListener("change", () => {
  emptyCounts = emptyCheck.checked;
  refreshData();
});
const keyboardCheck = $("#keyboard-toggle");
keyboardCheck.addEventListener("change", () => {
  keyboardOn = keyboardCheck.checked;
  syncKeyboard();
});
const namesCheck = $("#names-toggle");
namesCheck.checked = showNames;
namesCheck.addEventListener("change", () => setNames(namesCheck.checked));

$("#share-btn").addEventListener("click", () => openSheetEl("send"));

const devSelect = $("#device-select");
const postSelect = $("#posture-select");
function syncDeviceUI() {
  devSelect.value = deviceMode;
  const options = Object.entries(postures());
  postSelect.hidden = options.length < 2;
  postSelect.innerHTML = options
    .map(([key, [label]]) => `<option value="${key}">${label}</option>`)
    .join("");
  postSelect.value = posture;
  const [, w, h] = postures()[posture];
  const shown = zoom < 1 ? `, shown at ${Math.round(zoom * 100)}% to fit this window` : "";
  $("#device-note").textContent =
    `${w} × ${h} points${shown}. It stands for a kind of window, not one device.`;
}
devSelect.addEventListener("change", () => setDeviceMode(devSelect.value));
postSelect.addEventListener("change", () => setPosture(postSelect.value));

/* ---------- boot ---------- */

setFrame(() => {});
// restore the choice, not what it resolved to, so System keeps following the OS
setThemePref(themePref);
openAddress(location.hash);
writeState(snapshot(), null, "replaceState");
syncDeviceUI();
