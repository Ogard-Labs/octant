import { makeKey, publicKeyOf, signedHeaders } from "./request.js";

const at = (id) => document.getElementById(id);
const address = location.origin;
let keyPair;
let requestId;

// The key stays in this browser's own storage, where no script can read it out.
const database = () =>
  new Promise((resolve, reject) => {
    const open = indexedDB.open("octant-connect", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("keys");
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
const keys = async (mode, act) => {
  const store = (await database()).transaction("keys", mode).objectStore("keys");
  return await new Promise((resolve, reject) => {
    const asked = act(store);
    asked.onsuccess = () => resolve(asked.result);
    asked.onerror = () => reject(asked.error);
  });
};

const WORDS = {
  "code-refused": "That code did not work. After five tries, or ten minutes, start again.",
  "too-many": "Too many tries from here. Wait a while, then try again.",
  "clock-differs": "This device's clock is off. Set it to the right time, then try again.",
  invalid: "That does not look like an email address.",
};
const say = (text) => {
  at("notice").textContent = text;
};
const show = (name) => {
  for (const id of ["ask", "enter", "account"]) at(id).hidden = id !== name;
};

async function send(method, path, value, signed = true) {
  const body = value === undefined ? "" : JSON.stringify(value);
  const headers = signed ? await signedHeaders(keyPair, { address, method, path, body }) : {};
  const response = await fetch(path, {
    method,
    headers: { ...headers, "content-type": "application/json" },
    ...(body === "" ? {} : { body }),
  });
  return await response.json();
}
const refused = (result) => {
  if (result.status !== "refused") return false;
  if (result.kind === "not-signed-in" || result.kind === "bad-proof") void askToSignIn();
  say(WORDS[result.kind] ?? "The service could not do that. Try again.");
  return true;
};

const registration = async () => ({
  publicKey: await publicKeyOf(keyPair),
  name: "Web browser",
  platform: "browser",
  role: "device",
});

async function askToSignIn() {
  const about = await send("GET", "/v1/about", undefined, false);
  show("ask");
  at("provider").hidden = about.provider === undefined;
  at("provider").textContent = `Continue with ${about.provider?.name ?? ""}`;
}

async function showAccount() {
  const account = await send("GET", "/v1/account");
  if (refused(account)) return;
  show("account");
  at("who").textContent = `Signed in as ${account.email}.`;
  at("entries").replaceChildren(
    ...account.entries.map((entry) => {
      const row = document.createElement("li");
      const what = document.createElement("div");
      const more = document.createElement("small");
      const used = new Date(entry.lastUsedAt).toLocaleString();
      const state =
        entry.computer === undefined
          ? `Last used ${used}`
          : entry.computer.online
            ? "Online"
            : `Last in contact ${used}`;
      what.append(entry.name);
      more.textContent = entry.current ? `${state}. This browser.` : state;
      what.append(more);
      const out = document.createElement("button");
      out.type = "button";
      out.textContent = "Sign out";
      out.setAttribute("aria-label", `Sign out ${entry.name}`);
      out.onclick = async () => {
        const answer = await send("POST", "/v1/account/sign-out", {
          kind: "one",
          entryId: entry.entryId,
        });
        if (refused(answer)) return;
        say(`${entry.name} is signed out.`);
        await (entry.current ? askToSignIn() : showAccount());
      };
      row.append(what, out);
      return row;
    }),
  );
}

at("email-form").onsubmit = async (event) => {
  event.preventDefault();
  const started = await send(
    "POST",
    "/v1/sign-in/email",
    { registration: await registration(), email: at("email").value },
    false,
  );
  if (refused(started)) return;
  requestId = started.requestId;
  show("enter");
  say(
    {
      mail: "If that address may sign in, a code is on its way to it.",
      "too-many":
        "Too many codes were asked for this address. Wait an hour, or use a code printed on the server.",
      "not-set-up": "Use a code printed on the server that runs this.",
    }[started.delivery],
  );
  at("code").focus();
};
at("provider").onclick = async () => {
  // Opened before anything is awaited, so the browser counts it as this click's own window.
  const tab = window.open("about:blank", "_blank");
  const started = await send(
    "POST",
    "/v1/sign-in/provider",
    { registration: await registration() },
    false,
  );
  if (refused(started)) return tab?.close();
  requestId = started.requestId;
  if (tab === null) location.assign(started.openUrl);
  else {
    tab.opener = null;
    tab.location.replace(started.openUrl);
  }
  show("enter");
  say("Sign in on the page that opened, then type the code it shows.");
};
at("code-form").onsubmit = async (event) => {
  event.preventDefault();
  const done = await send("POST", "/v1/sign-in/complete", { requestId, code: at("code").value });
  at("code").value = "";
  if (refused(done)) return;
  say("");
  await showAccount();
};
at("again").onclick = () => {
  say("");
  void askToSignIn();
};
at("all").onclick = async () => {
  if (refused(await send("POST", "/v1/account/sign-out", { kind: "all" }))) return;
  say("Everything is signed out.");
  await askToSignIn();
};

keyPair = await keys("readonly", (store) => store.get("key"));
if (keyPair === undefined) {
  keyPair = await makeKey();
  await keys("readwrite", (store) => store.put(keyPair, "key"));
  await askToSignIn();
} else await showAccount();
