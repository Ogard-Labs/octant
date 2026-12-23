import { getPasskey, makePasskey, post } from "./credentials.js";

const at = (id) => document.getElementById(id);
const requestId = new URLSearchParams(location.search).get("request");
const go = at("go");

const PLATFORMS = {
  macos: "macOS",
  windows: "Windows",
  linux: "Linux",
  ios: "iPhone or iPad",
  android: "Android",
  browser: "a web browser",
};
const NOT_YOU = "If you did not just press this in Octant, close this page.";

const show = (title, text, button) => {
  at("title").textContent = title;
  at("text").textContent = text;
  go.hidden = button === undefined;
  go.textContent = button ?? "";
};
const refused = ({ kind }) =>
  kind === "too-many"
    ? show("Too many tries from here", "Wait a while, then start again in Octant.")
    : show(
        "This sign-in ended",
        "Go back to Octant and start again. A sign-in waits for ten minutes.",
      );

// Asked before the person presses anything, since a browser opens its prompt only from the press itself.
let asked = await post("/sign-in/passkey/ask", { requestId });
if (asked.status === "refused") refused(asked);
else if (asked.does === "add") {
  const { name } = asked.options.user;
  show(
    "Add a passkey to Octant",
    `For ${name}, on this Octant Connect. ${NOT_YOU}`,
    "Add a passkey",
  );
} else {
  show(
    "Sign in to Octant",
    `For Octant on ${PLATFORMS[asked.platform]}. ${NOT_YOU}`,
    "Use a passkey",
  );
}

const failed = () =>
  asked.does === "add"
    ? show("That passkey was not added", "Try again, or go back to Octant.", "Try again")
    : show("That passkey did not work", "Go back to Octant and use an email code.", "Try again");

const make = (tag, properties) => Object.assign(document.createElement(tag), properties);

/** What `back.js` submits or follows, the same as on the page a provider returns to. */
function backButton(back) {
  const textContent = "Go back to Octant";
  if (back.kind === "app") {
    return make("a", { id: "back", className: "button", href: back.url, textContent });
  }
  const form = make("form", { id: "back", method: "post", action: back.action });
  form.append(
    make("input", { type: "hidden", name: "request", value: back.requestId }),
    make("input", { type: "hidden", name: "code", value: back.code }),
    make("button", { type: "submit", textContent }),
  );
  return form;
}

go.onclick = async () => {
  go.disabled = true;
  try {
    const adds = asked.does === "add";
    const credential = await (adds ? makePasskey : getPasskey)(asked.options);
    const done = await post("/sign-in/passkey/answer", { requestId, credential });
    if (done.status === "ok") {
      show(adds ? "Passkey added" : "You are signed in", "Go back to Octant.");
      go.replaceWith(backButton(done.back));
      await import("./back.js");
      return;
    }
    failed();
    // The challenge is spent, so another try needs a new one.
    const again = await post("/sign-in/passkey/ask", { requestId });
    if (again.status === "refused") refused(again);
    else asked = again;
  } catch {
    // The person closed the prompt, or the browser has no passkey for this address.
    failed();
  } finally {
    go.disabled = false;
  }
};
