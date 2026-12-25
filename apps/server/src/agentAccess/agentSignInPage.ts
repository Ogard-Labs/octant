import { createHash } from "node:crypto";
import { AGENT_OAUTH_ROUTES, AGENT_OAUTH_WEB_APPROVAL_PARAM } from "@octant/contracts";
import type { AgentSignInPageFacts } from "./agentOAuthService";

/**
 * The sign-in page an app opens to sign in to Agent access. It works without
 * JavaScript, loads nothing from anywhere, and shows the app only as the name
 * it gives itself. Everything an app sent is escaped before it is written.
 */
const STYLE = `
:root{color-scheme:light dark;font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
body{margin:0;display:flex;min-height:100vh;align-items:center;justify-content:center;background:Canvas;color:CanvasText}
main{max-width:30rem;padding:2rem}
h1{font-size:1.25rem;margin:0 0 1rem}
p{margin:.5rem 0}
.address{font-family:ui-monospace,monospace;word-break:break-all}
.warning{border:2px solid #c2410c;border-radius:.5rem;padding:.5rem .75rem}
.error{color:#b91c1c;font-weight:600}
@media (prefers-color-scheme:dark){.error{color:#fca5a5}}
label{display:block;margin-top:1rem;font-weight:600}
input[type=text]{font:1.25rem ui-monospace,monospace;letter-spacing:.1em;width:100%;box-sizing:border-box;padding:.5rem;margin-top:.25rem;text-transform:uppercase}
.actions{display:flex;gap:.5rem;margin-top:1rem}
button{font:inherit;padding:.5rem 1rem;border-radius:.375rem}
`;

const STYLE_HASH = `'sha256-${createHash("sha256").update(STYLE).digest("base64")}'`;

/**
 * The page's policy before the return address is known. A browser checks a
 * form's redirect against `form-action` too, so a page that can return to an
 * app adds that app's origin to it; nothing else ever widens.
 */
export const AGENT_SIGN_IN_PAGE_POLICY = `default-src 'none'; style-src ${STYLE_HASH}; img-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`;

const RETURN_ORIGIN = /^https?:\/\/[A-Za-z0-9.\-[\]:]+$/;

/** Whether a policy is one this page writes: the base, or the base and one return origin. */
export function isAgentSignInPagePolicy(policy: string): boolean {
  if (policy === AGENT_SIGN_IN_PAGE_POLICY) return true;
  if (!policy.startsWith(`${AGENT_SIGN_IN_PAGE_POLICY} `)) return false;
  return RETURN_ORIGIN.test(policy.slice(AGENT_SIGN_IN_PAGE_POLICY.length + 1));
}

export function signInPage(
  page: AgentSignInPageFacts,
  options: { readonly error?: string; readonly status?: number } = {},
): Response {
  const returnAddress = escapeHtml(page.returnAddress);
  const returnNote = page.returnsToThisComputer
    ? `<p>When you finish, it returns to an app on this computer:</p><p class="address">${returnAddress}</p>`
    : `<p class="warning"><strong>It returns to another website, not to an app on this computer:</strong><br><span class="address">${returnAddress}</span><br>Approve only if you started this sign-in and you know that address.</p>`;
  // A browser paired to Octant at Full can approve without a code. Only the
  // request id goes in the link, never this page's secret.
  const pairedLink =
    page.origin.kind === "tailscale"
      ? `<p>In a browser paired to Octant, you can <a href="${escapeHtml(
          `/?${AGENT_OAUTH_WEB_APPROVAL_PARAM}=${encodeURIComponent(page.requestId)}`,
        )}">approve it there</a> instead.</p>`
      : "";
  const body = `<h1>Sign in to Octant</h1>
<p>An app that calls itself <strong>${escapeHtml(page.clientName)}</strong> wants to use Octant's agent tools.</p>
${returnNote}
${options.error === undefined ? "" : `<p class="error" role="alert">${escapeHtml(options.error)}</p>`}
<form method="post" action="${AGENT_OAUTH_ROUTES.authorize}">
<input type="hidden" name="request" value="${escapeHtml(page.requestId)}">
<input type="hidden" name="page" value="${escapeHtml(page.pageSecret)}">
<label for="code">Sign-in code</label>
<p>Make one in Octant: Settings › Computers & devices › Agent access › Sign in an app, or run <code>octant agent-access sign-in-code &lt;grant&gt;</code>. The app gets what that grant allows.</p>
<input id="code" type="text" name="code" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" maxlength="20" placeholder="XXXX-XXXX-XXXX">
<div class="actions">
<button type="submit" name="action" value="approve">Approve</button>
<button type="submit" name="action" value="deny" formnovalidate>Deny</button>
</div>
</form>
${pairedLink}`;
  return htmlResponse(
    body,
    options.status ?? 200,
    `${AGENT_SIGN_IN_PAGE_POLICY} ${new URL(page.returnAddress).origin}`,
  );
}

export function signInErrorPage(status: number, message: string): Response {
  return htmlResponse(
    `<h1>Sign in to Octant</h1>\n<p class="error" role="alert">${escapeHtml(message)}</p>`,
    status,
    AGENT_SIGN_IN_PAGE_POLICY,
  );
}

function htmlResponse(body: string, status: number, policy: string): Response {
  return new Response(
    `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>Sign in to Octant</title>
<style>${STYLE}</style>
</head>
<body><main>
${body}
</main></body>
</html>
`,
    {
      status,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "content-security-policy": policy,
        "x-frame-options": "DENY",
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
        "cache-control": "no-store",
      },
    },
  );
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
