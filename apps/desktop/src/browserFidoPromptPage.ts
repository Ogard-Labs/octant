/**
 * The page of Octant's security-key prompt, in the form of the app's dialogs: a
 * title, its content, and the answers on a bar. It loads nothing and holds no
 * script; the window's preload fills it.
 */

/** The app's ring of dots for a wait, drawn here because the page loads nothing. */
const WAIT_MARK = `<svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="currentColor">${[
  [1, 1],
  [6, 1],
  [11, 1],
  [11, 6],
  [11, 11],
  [6, 11],
  [1, 11],
  [1, 6],
]
  .map(
    ([x, y], at) =>
      `<rect x="${String(x)}" y="${String(y)}" width="2" height="2" style="animation-delay:${String((at - 8) * 0.1125)}s"/>`,
  )
  .join("")}</svg>`;

export const FIDO_PROMPT_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';">
<title>Security key</title>
<style>
  :root {
    color-scheme: light dark;
    --bg: #fdfcf9;
    --text: #1c1b18;
    --muted: #55524a;
    --danger: #b5372f;
    --fill: color-mix(in srgb, var(--text) 8%, transparent);
    --fill-hover: color-mix(in srgb, var(--text) 13%, transparent);
    --hairline: color-mix(in srgb, var(--text) 10%, transparent);
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #1e1f24;
      --text: #f4f3f0;
      --muted: #aaaaae;
      --danger: #f08c84;
    }
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: var(--bg);
    color: var(--text);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
    font-size: 13px;
    line-height: 1.45;
    user-select: none;
    overflow: hidden;
  }
  .dialog {
    display: flex;
    flex-direction: column;
    height: 100vh;
  }
  .header { padding: 16px 16px 0; }
  h1 {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
    line-height: 20px;
  }
  .subtitle {
    margin-top: 2px;
    color: var(--muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .device-badge { color: var(--muted); }
  .body {
    flex: 1;
    min-height: 0;
    padding: 16px;
    overflow-y: auto;
  }
  .copy { margin: 0; }
  .wait-row {
    display: flex;
    align-items: flex-start;
    gap: 8px;
  }
  .wait-row svg {
    flex: none;
    margin-top: 2px;
    color: var(--muted);
  }
  .wait-row rect { animation: wait 0.9s linear infinite; }
  @keyframes wait {
    0% { opacity: 1; }
    40%, 100% { opacity: 0.16; }
  }
  @media (prefers-reduced-motion: reduce) {
    .wait-row rect { animation-duration: 2s; }
  }
  .pin-form {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .pin-input {
    width: 100%;
    height: 32px;
    padding: 0 12px;
    border: 0;
    border-radius: 6px;
    background: var(--fill);
    color: var(--text);
    font: inherit;
  }
  .pin-input::placeholder { color: var(--muted); }
  .pin-error {
    margin: 0;
    color: var(--danger);
  }
  .account-list {
    display: flex;
    flex-direction: column;
    margin: 0 -8px;
  }
  .account-item {
    width: 100%;
    min-height: 32px;
    padding: 4px 8px;
    border: 0;
    border-radius: 6px;
    background: transparent;
    color: var(--text);
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .account-item:hover { background: var(--fill); }
  .footer {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
    padding: 8px;
    border-top: 1px solid var(--hairline);
    background: color-mix(in srgb, var(--text) 3%, transparent);
  }
  button.btn {
    height: 28px;
    padding: 0 12px;
    border: 0;
    border-radius: 6px;
    background: var(--fill);
    color: var(--text);
    font: inherit;
    font-weight: 500;
    cursor: pointer;
  }
  button.btn:hover { background: var(--fill-hover); }
  button.btn-primary, button.btn-primary:hover {
    background: var(--text);
    color: var(--bg);
  }
  button.btn:disabled {
    opacity: 0.45;
    cursor: default;
  }
  button.btn-quiet { background: transparent; }
  button.btn-quiet:hover { background: var(--fill); }
  #use-touch-id { margin-inline-end: auto; }
  :focus-visible {
    outline: 2px solid color-mix(in srgb, var(--text) 62%, transparent);
    outline-offset: -2px;
  }
  .btn-primary:focus-visible { outline-color: var(--bg); }
  [hidden] { display: none !important; }
</style>
</head>
<body>
  <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="title">
    <div class="header">
      <h1 id="title">Security key</h1>
      <div id="subtitle" class="subtitle"></div>
      <div id="device-badge" class="device-badge" hidden></div>
    </div>

    <div class="body" aria-live="polite">
      <div id="section-waiting" hidden>
        <div class="wait-row">
          ${WAIT_MARK}
          <p id="waiting-copy" class="copy"></p>
        </div>
      </div>

      <div id="section-touch" hidden>
        <div class="wait-row">
          ${WAIT_MARK}
          <p id="touch-copy" class="copy"></p>
        </div>
      </div>

      <div id="section-pin" hidden>
        <form id="pin-form" class="pin-form">
          <input id="pin-input" class="pin-input" type="password" autocomplete="off" spellcheck="false" />
          <div id="pin-confirm-group" hidden>
            <input id="pin-confirm" class="pin-input" type="password" autocomplete="off" spellcheck="false" placeholder="Confirm PIN" />
          </div>
          <p id="pin-error" class="pin-error" hidden></p>
        </form>
      </div>

      <div id="section-accounts" hidden>
        <div id="account-list" class="account-list"></div>
      </div>

      <div id="section-error" hidden>
        <p id="error-message" class="copy"></p>
      </div>
    </div>

    <div class="footer">
      <button id="use-touch-id" class="btn btn-quiet" type="button" hidden>Use Touch ID</button>
      <button id="cancel" class="btn btn-quiet" type="button">Cancel</button>
      <button id="retry" class="btn" type="button" hidden>Try again</button>
      <button id="pin-submit" class="btn btn-primary" type="submit" form="pin-form" disabled hidden>Continue</button>
    </div>
  </div>
</body>
</html>`;
