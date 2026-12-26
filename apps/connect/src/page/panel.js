import { getPasskey, makePasskey, post } from "./credentials.js";

const NEWS_MS = 10_000;
const DAY = 24 * 60 * 60 * 1000;
const at = (id) => document.getElementById(id);

const WORDS = {
  "code-refused": "That did not work. It may be late, used or mistyped. Send a new code.",
  "not-allowed": "That is not possible here.",
  "not-offered": "A code alone does not open this panel any more. Use a passkey.",
  "not-found": "That was done already, or changed meanwhile.",
  "not-signed-in": "You were signed out. Open the panel again.",
  "name-taken": "Another passkey has that name. Choose another.",
  "passkeys-full": "The panel has ten passkeys, which is as many as it takes. Remove one first.",
  invalid: "Something there is not right. Check it and try again.",
  unanswered: "The panel did not answer. Check your connection, then try again.",
};
const DONE = {
  add: "Added",
  "let-in": "Let in",
  decline: "Declined",
  remove: "Removed",
  block: "Blocked",
  unblock: "Unblocked",
  "sign-out": "Signed out",
  "delete-account": "Deleted the account of",
  "sign-up": "Changed sign-up to",
  "add-passkey": "Added the passkey",
  "remove-passkey": "Removed the passkey",
  "add-authenticator": "Added the authenticator app",
  "remove-authenticator": "Removed the authenticator app",
};
const MET = {
  "network-waits": "A network asked too often and had to wait",
  "silent-ended": "Connections ended that never said who they were",
  "gave-up-place": "Every place was taken, and an account gave one up",
  "too-many-connections": "An account or a computer had as many connections as it may",
  "asks-too-often": "A device or a computer asked too often",
  slowed: "An account sent more than its share and was slowed",
  "memory-full": "Too much waited for a slow connection, which ended",
  "no-place-to-sign-up": "Sign-ups that got no place",
  "sign-up-mail-held": "Mails to new addresses that were held back",
  "mail-failed": "Mails that could not be sent",
};
const SURE = {
  remove: [
    "Remove this address?",
    "Its apps and computers are signed out, and its passkeys are gone. The account is kept. While sign-up is open it can sign up again, so block it if it should not.",
    "Remove",
  ],
  block: [
    "Block this address?",
    "It is removed and signed out, and cannot sign up again. The account is kept.",
    "Block",
  ],
  "delete-account": [
    "Delete this account?",
    "Its list of computers, passkeys, profile and thread settings are gone for good. The address may still sign in.",
    "Delete account",
  ],
  "sign-out": [
    "Sign out everything?",
    "Every app and computer of this account has to sign in again.",
    "Sign out",
  ],
  "remove-passkey": [
    "Remove this passkey?",
    "It opens this panel no more, and whoever has it open with it is signed out.",
    "Remove",
  ],
  "remove-authenticator": [
    "Remove the authenticator app?",
    "Its codes work no more, and whoever has this panel open with one is signed out.",
    "Remove",
  ],
  // The last of them, whichever it is.
  last: [
    "Remove the last one?",
    "A code alone then opens this panel, so whoever can read one can run your service.",
    "Remove",
  ],
};

const say = (text) => {
  at("notice").textContent = text;
};
const day = (time) => new Date(time).toLocaleDateString(undefined, { dateStyle: "medium" });
const clock = (time) => new Date(time).toLocaleTimeString(undefined, { timeStyle: "short" });
const when = (time) => `${day(time)}, ${clock(time)}`;
const many = (number, one, more = `${one}s`) =>
  `${number.toLocaleString()} ${number === 1 ? one : more}`;
const size = (bytes) =>
  bytes >= 1e9
    ? `${(bytes / 1e9).toFixed(1)} GB`
    : bytes >= 1e6
      ? `${Math.round(bytes / 1e6)} MB`
      : `${Math.round(bytes / 1e3)} kB`;
const speed = (bytes) => `${((bytes * 8) / 1e6).toFixed(1)} Mbit/s`;

const make = (tag, ...nodes) => {
  const element = document.createElement(tag);
  element.append(...nodes);
  return element;
};
const button = (words, press, about) => {
  const element = make("button", words);
  element.type = "button";
  if (about !== undefined) element.setAttribute("aria-label", `${words} ${about}`);
  element.onclick = press;
  return element;
};
/** One line of a list: what it is, what is more to say, and what can be done. */
const row = (what, more, ...acts) => {
  const line = make("li", make("div", what, make("small", more)));
  if (acts.length > 0) {
    const all = make("div", ...acts);
    all.className = "acts";
    line.append(all);
  }
  return line;
};
const fill = (id, rows, none) =>
  at(id).replaceChildren(...(rows.length > 0 ? rows : [make("li", none)]));

const settled = (asked) =>
  asked
    .then((answer) => (typeof answer?.status === "string" ? answer : undefined))
    .catch(() => undefined)
    .then((answer) => answer ?? { status: "refused", kind: "unanswered" });
const get = (path, news = false) =>
  settled(
    fetch(path, news ? { headers: { "octant-panel-news": "1" } } : {}).then((answer) =>
      answer.json(),
    ),
  );
const send = (path, value) => settled(post(path, value));

let news;
/** The code that was sent last, by what its answer is to say it is for. */
let sent;
let mails = false;
async function showAsk() {
  clearTimeout(news);
  at("panel").hidden = true;
  at("leave").hidden = true;
  at("who").textContent = "";
  sent = undefined;
  hideApp();
  const ways = await get("/panel/ways");
  if (refused(ways)) return;
  mails = ways.mails;
  at("by-passkey").hidden = !ways.passkey;
  at("lost").hidden = ways.code;
  at("by-code").hidden = !ways.code;
  at("where").textContent = ways.mails
    ? "A code goes to the email address this service was set up with."
    : "This service sends no mail, so the code goes to the server's log.";
  at("where").hidden = false;
  at("send").textContent = ways.mails ? "Mail me a code" : "Write a code to the log";
  at("open").reset();
  at("open").hidden = true;
  at("app-asked").hidden = !ways.authenticator;
  at("app-code").required = ways.authenticator;
  at("ask").hidden = false;
}
const refused = (answer, words) => {
  if (answer.status !== "refused") return false;
  const { kind, retryAfterSeconds } = answer;
  if (kind === "not-signed-in") void showAsk();
  if (kind === "too-many") {
    const wait = many(Math.ceil((retryAfterSeconds ?? 60) / 60), "minute");
    say(`Too many tries. Wait ${wait}, then try again.`);
  } else {
    say((kind === "code-refused" ? words : undefined) ?? WORDS[kind] ?? WORDS.unanswered);
  }
  return true;
};

/** Asks once more before what cannot be taken back. */
function sure(asks, about) {
  const words = SURE[asks];
  if (words === undefined) return Promise.resolve(true);
  const [title, text, yes] = words;
  at("sure-title").textContent = title;
  at("sure-text").textContent = about === "" ? text : `${about}: ${text}`;
  at("sure-yes").textContent = yes;
  const dialog = at("sure");
  dialog.returnValue = "no";
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.onclose = () => resolve(dialog.returnValue === "yes");
  });
}
async function act(value, about, asks = value.act) {
  if (!(await sure(asks, about))) return false;
  const answer = await send("/panel/act", value);
  const did = !refused(answer);
  if (did) say(`${`${DONE[value.act]} ${about}`.trim()}.`);
  await showAll();
  return did;
}
const actOn = (words, name, email) => button(words, () => act({ act: name, email }, email), email);

function stat(name, value, more, warns = false) {
  const box = make("div", make("dt", name), make("dd", value), make("small", more));
  if (warns) box.className = "warn";
  return box;
}

function showNow({
  at: now,
  backedUpAt,
  certificateEndsAt,
  people,
  server,
  signUp,
  startedAt,
  use,
}) {
  const share = ({ total, used }) => used / total;
  const boxes = [
    stat("People", people.toLocaleString(), `${signUp.today} signed up in the last day`),
    stat("Computers on", use.computers.toLocaleString(), many(use.connections, "open connection")),
    stat(
      "Places taken",
      use.sockets.toLocaleString(),
      `of ${use.mostSockets.toLocaleString()}`,
      use.sockets > use.mostSockets * 0.8,
    ),
    stat("Carrying now", speed(use.bytesPerSecond), `${size(use.waitingBytes)} waiting`),
    stat(
      "Memory",
      size(server.memory.used),
      `of ${size(server.memory.total)}, ${size(server.service.used)} is Connect`,
      share(server.memory) > 0.9,
    ),
    stat(
      "Processor",
      server.load.toFixed(2),
      `load, with ${many(server.processors, "processor")}`,
      server.load > server.processors,
    ),
  ];
  if (server.disk !== undefined) {
    boxes.push(
      stat(
        "Disk",
        size(server.disk.used),
        `of ${size(server.disk.total)}`,
        share(server.disk) > 0.85,
      ),
    );
  }
  boxes.push(
    backedUpAt === undefined
      ? stat("Last backup", "None", "Set up the nightly backup", true)
      : stat("Last backup", day(backedUpAt), clock(backedUpAt), now - backedUpAt > 1.25 * DAY),
    certificateEndsAt === undefined
      ? stat("Certificate", "Unknown", "It could not be read from here", true)
      : stat(
          "Certificate",
          many(Math.floor((certificateEndsAt - now) / DAY), "day"),
          `left, until ${day(certificateEndsAt)}`,
          certificateEndsAt - now < 14 * DAY,
        ),
    stat("Running since", day(startedAt), clock(startedAt)),
  );
  at("now").replaceChildren(...boxes);
}

/** What is being typed or chosen is left alone until it is saved. */
let editing = false;
function showSignUp({ mode, mostPeople, perDay }) {
  if (editing) return;
  for (const choice of document.getElementsByName("mode")) choice.checked = choice.value === mode;
  at("per-day").value = perDay;
  at("most-people").value = mostPeople;
}

const lastUsed = (time) => (time === undefined ? "Not used yet" : `Last used ${when(time)}`);
function showKeys({ authenticator, mails: isMailed, passkeys }) {
  const held = passkeys.length + (authenticator === undefined ? 0 : 1);
  const asks = (name) => (held === 1 ? "last" : name);
  at("alone").hidden = held > 0 || !isMailed;
  at("opens").textContent =
    held === 0
      ? "A code that is sent to you, and nothing more. Once you add one of these, a code alone does not open it any more."
      : authenticator === undefined
        ? "One of these passkeys."
        : passkeys.length === 0
          ? "A code that is sent to you, together with one from your authenticator app."
          : "One of these passkeys, or a code that is sent to you together with one from your authenticator app.";
  at("keys").replaceChildren(
    ...passkeys.map(({ addedAt, current, lastUsedAt, name }) =>
      row(
        name,
        `Passkey, added ${when(addedAt)}. ${lastUsed(lastUsedAt)}.${current ? " This is the one you used." : ""}`,
        button(
          "Remove",
          () => act({ act: "remove-passkey", name }, name, asks("remove-passkey")),
          name,
        ),
      ),
    ),
    ...(authenticator === undefined
      ? []
      : [
          row(
            "Authenticator app",
            `Added ${when(authenticator.addedAt)}. ${lastUsed(authenticator.lastUsedAt)}.`,
            button(
              "Remove",
              () => act({ act: "remove-authenticator" }, "", asks("remove-authenticator")),
              "the authenticator app",
            ),
          ),
        ]),
  );
  if (authenticator !== undefined) hideApp();
  at("app-add").hidden = authenticator !== undefined || !at("app").hidden;
}

function showState(state) {
  at("ask").hidden = true;
  at("panel").hidden = false;
  at("leave").hidden = false;
  at("who").textContent = `${new URL(state.address).host} · ${state.you}`;
  showNow(state);
  showKeys(state);
  showSignUp(state.signUp);
  at("waits").hidden = state.waiting.length === 0;
  at("waiting").replaceChildren(
    ...state.waiting.map(({ askedAt, email }) =>
      row(
        email,
        `Asked ${when(askedAt)}`,
        actOn("Let in", "let-in", email),
        actOn("Decline", "decline", email),
        actOn("Block", "block", email),
      ),
    ),
  );
  at("kept-out").hidden = state.blocked.length === 0;
  at("blocked").replaceChildren(
    ...state.blocked.map(({ blockedAt, email }) =>
      row(email, `Blocked ${when(blockedAt)}`, actOn("Unblock", "unblock", email)),
    ),
  );
  const heads = ["Account", "Speed", "Computers", "Connections", "Limits met"];
  at("busiest").replaceChildren(
    make("tr", ...heads.map((head) => make("th", head))),
    ...state.busiest.map(({ bytesPerSecond, computers, connections, email, limitsMet }) =>
      make(
        "tr",
        make("td", email === "" ? "A deleted account" : email),
        ...[speed(bytesPerSecond), computers, connections, limitsMet].map((each) =>
          make("td", String(each)),
        ),
      ),
    ),
  );
  at("busiest").hidden = state.busiest.length === 0;
  at("busy-title").parentElement.hidden = state.busiest.length === 0;
  fill(
    "met",
    [
      ...state.problems.map(({ at: time, what }) => row(what, when(time))),
      ...state.met.map(({ count, lastAt, what }) =>
        row(MET[what] ?? what, `${many(count, "time")}, last ${when(lastAt)}`),
      ),
    ],
    "None.",
  );
  fill(
    "log",
    state.log.map(({ about, at: time, by, what }) =>
      row(`${DONE[what] ?? what} ${about}`, `${by}, ${when(time)}`),
    ),
    "Nothing yet.",
  );
}

let looksFor = 0;
async function showPeople(isNews = false) {
  const asked = (looksFor += 1);
  const find = encodeURIComponent(at("email").value.trim());
  const answer = await get(`/panel/people?find=${find}`, isNews);
  // A later question was asked meanwhile, and its answer is the one to show.
  if (asked !== looksFor || refused(answer)) return;
  at("more").hidden = !answer.more;
  // Somebody is about to change one there, and keeps what they look at.
  if (isNews && at("people").querySelector('[aria-expanded="true"]') !== null) return;
  fill(
    "people",
    answer.people.map(({ addedAt, apps, connected, email, hasAccount, lastUsedAt, signedUp }) => {
      const parts = [
        `${signedUp ? "Signed up" : "Added"} ${day(addedAt)}`,
        connected
          ? "Connected now"
          : lastUsedAt === undefined
            ? ""
            : `Last used ${when(lastUsedAt)}`,
        hasAccount ? many(apps, "app or computer", "apps and computers") : "Has not signed in",
      ];
      const acts = [
        apps > 0 && actOn("Sign out", "sign-out", email),
        actOn("Remove", "remove", email),
        actOn("Block", "block", email),
        hasAccount && actOn("Delete account", "delete-account", email),
      ];
      const choices = make("div", ...acts.filter(Boolean));
      choices.className = "acts";
      choices.hidden = true;
      const change = button(
        "Change",
        () => {
          choices.hidden = !choices.hidden;
          change.setAttribute("aria-expanded", String(!choices.hidden));
        },
        email,
      );
      change.setAttribute("aria-expanded", "false");
      const line = row(email, parts.filter(Boolean).join(" · "));
      line.append(change, choices);
      return line;
    }),
    at("email").value === "" ? "Nobody may sign in." : "Nobody here has that in their address.",
  );
}

/** Asks for it all again, and again later while somebody can see it. */
async function showAll(isNews = false) {
  clearTimeout(news);
  const state = await get("/panel/state", isNews);
  if (refused(state)) return;
  showState(state);
  await showPeople(isNews);
  clearTimeout(news);
  news = setTimeout(() => {
    if (!document.hidden) void showAll(true);
  }, NEWS_MS);
}
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && !at("panel").hidden) void showAll(true);
});

/** Whatever the browser says when nobody picked a passkey is no more than that. */
const picked = (asked) => asked.catch(() => undefined);
at("enter").onclick = async () => {
  say("");
  const asked = await send("/panel/passkey/ask", {});
  if (refused(asked)) return;
  const credential = await picked(getPasskey(asked.options));
  if (credential === undefined) return say("No passkey was used.");
  const used = await send("/panel/passkey/use", { askedId: asked.askedId, credential });
  if (!refused(used, "That passkey does not open this panel. Try another one.")) await showAll();
};
at("send").onclick = async () => {
  say("");
  at("send").disabled = true;
  const answer = await send("/panel/code/send", {});
  at("send").disabled = false;
  if (refused(answer)) return;
  sent = answer.askedId;
  const inLog =
    "Read it on the server with: docker compose -f apps/connect/compose.yaml logs connect";
  say(
    answer.sentTo === "mail"
      ? "The code is mailed. It works once, for ten minutes."
      : `${mails ? "The mail could not be sent, so the code is in the server's log." : "The code is in the server's log."} It works once, for ten minutes. ${inLog}`,
  );
  at("send").textContent = "Send a new code";
  at("where").hidden = true;
  at("open").reset();
  at("open").hidden = false;
  at("code").focus();
};
at("open").onsubmit = async (event) => {
  event.preventDefault();
  say("");
  const answer = await send("/panel/code/use", {
    askedId: sent,
    code: at("code").value,
    ...(at("app-asked").hidden ? {} : { authenticator: at("app-code").value }),
  });
  if (refused(answer)) return;
  at("open").reset();
  await showAll();
};
at("join").onsubmit = async (event) => {
  event.preventDefault();
  say("");
  const name = at("name").value.trim();
  const asked = await send("/panel/passkey/new", { name });
  if (refused(asked)) return;
  const credential = await picked(makePasskey(asked.options));
  if (credential === undefined) return say("No passkey was made.");
  const added = await send("/panel/passkey/add", { askedId: asked.askedId, credential, name });
  if (refused(added, "That passkey could not be added. Try again, or use another kind.")) return;
  at("join").reset();
  say(`Added the passkey ${name}. It opens this panel from now on.`);
  await showAll();
};
const SVG = "http://www.w3.org/2000/svg";
function showApp({ link, qr, secret }) {
  const picture = document.createElementNS(SVG, "svg");
  picture.setAttribute("viewBox", `0 0 ${qr.size} ${qr.size}`);
  picture.setAttribute("role", "img");
  picture.setAttribute("aria-label", "A code for your authenticator app's camera");
  const path = document.createElementNS(SVG, "path");
  path.setAttribute("d", qr.path);
  picture.append(path);
  at("app-qr").replaceChildren(picture);
  at("app-link").href = link;
  at("app-key").textContent = secret.match(/.{4}/g).join(" ");
  at("app").hidden = false;
  at("app-add").hidden = true;
}
/** Nothing of what the app was given stays on the page. */
function hideApp() {
  at("app").reset();
  at("app-qr").replaceChildren();
  at("app-link").removeAttribute("href");
  at("app-key").textContent = "";
  at("app").hidden = true;
}
at("app-add").onclick = async () => {
  say("");
  const answer = await send("/panel/authenticator/new", {});
  if (!refused(answer)) showApp(answer);
};
at("app-cancel").onclick = () => {
  hideApp();
  at("app-add").hidden = false;
};
at("app").onsubmit = async (event) => {
  event.preventDefault();
  say("");
  const added = await send("/panel/authenticator/add", { code: at("app-first").value });
  if (refused(added, "Those digits did not work. Type the ones the app shows now.")) return;
  hideApp();
  say("Added the authenticator app. From now on a code that is sent to you needs one from it too.");
  await showAll();
};
at("leave").onclick = async () => {
  await send("/panel/sign-out", {});
  await showAsk();
  say("Signed out.");
};
at("sign-up").oninput = () => {
  editing = true;
};
at("sign-up").onsubmit = async (event) => {
  event.preventDefault();
  const mode = new FormData(at("sign-up")).get("mode");
  const perDay = Number(at("per-day").value);
  const mostPeople = Number(at("most-people").value);
  editing = false;
  await act(
    { act: "sign-up", mode, perDay, mostPeople },
    `${mode}, ${perDay} a day, ${mostPeople} in all`,
  );
};
at("email").oninput = () => void showPeople();
at("add").onsubmit = async (event) => {
  event.preventDefault();
  const email = at("email").value.trim();
  if (email === "") return;
  at("email").value = "";
  await act({ act: "add", email }, email);
};

const first = await get("/panel/state");
if (first.kind === "not-signed-in") await showAsk();
else if (!refused(first)) await showAll();
