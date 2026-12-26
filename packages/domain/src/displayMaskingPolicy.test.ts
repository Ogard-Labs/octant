import { describe, expect, it } from "vitest";
import {
  displayLabelMaskSpans,
  displayLabelText,
  displayMaskSpans,
  displayText,
  hostDisplayMaskSpans,
  type DisplayMaskOptions,
} from "./displayMaskingPolicy";
import { redactSecrets, SECRET_REDACTION } from "./secretGuardPolicy";
import { SECRET_SHAPED } from "./secretShapedTextPolicy";

const enabled = { enabled: true };
const mask = "••••";

function displayed(text: string, options: DisplayMaskOptions = enabled): string {
  let cursor = 0;
  for (const [start, end] of displayMaskSpans(text, options)) {
    expect(start).toBeGreaterThanOrEqual(cursor);
    expect(end).toBeGreaterThan(start);
    expect(end).toBeLessThanOrEqual(text.length);
    cursor = end;
  }
  return displayText(text, options);
}

describe("display mask boundaries", () => {
  it("unions label matches across whitespace folds and preserves the original offsets", () => {
    const text = "🚀  Ada\t  Smith, alert\r\nBo   Yang about a@example.test";
    const identities = ["Ada", "Ada Smith", "Bo   Yang"];
    expect(displayLabelMaskSpans(text, { ...enabled, identities })).toEqual([
      [4, text.indexOf(",")],
      [text.indexOf("Bo"), text.indexOf(" about")],
      [text.indexOf("a@"), text.length],
    ]);
    expect(displayLabelText(text)).toBe(text);
    expect(displayLabelText(text, { ...enabled, identities })).toBe(
      "🚀  ••••, alert\r\n•••• about ••••",
    );
    expect(displayLabelText("Ada   Smith", { ...enabled, identities: ["Ada Smith"] })).toBe(mask);
    expect(displayLabelText("x".repeat(132_000), enabled)).toBe(mask);
  });

  it("returns nothing unless explicitly enabled and never masks an empty value", () => {
    const text = "Ada <ada@example.test> at 192.0.2.1";
    expect(displayMaskSpans(text)).toEqual([]);
    expect(displayText(text)).toBe(text);
    expect(displayMaskSpans(text, { enabled: false, sensitiveField: "account" })).toEqual([]);
    expect(displayMaskSpans("", { ...enabled, sensitiveField: "secret" })).toEqual([]);
  });

  it("only returns half-open UTF-16 offsets into the unchanged original, even across overlaps", () => {
    const text = "🚀 ada@example.test\r\nAda Lovelace!";
    const identities = Object.freeze(["Ada", "Ada Lovelace", "ada", "Ada", "", "  "]);
    const before = new TextEncoder().encode(text);
    const options = { ...enabled, identities };
    expect(displayMaskSpans(text, options)).toEqual([
      [3, 19],
      [21, 33],
    ]);
    expect(displayed(text, options)).toBe(`🚀 ${mask}\r\n${mask}!`);
    expect(displayed(text, { ...options, enabled: false })).toBe(text);
    expect(new TextEncoder().encode(text)).toEqual(before);
    expect(displayMaskSpans("Ada Lovelace", enabled)).toEqual([]);
  });

  it.each(["account", "billing", "host", "secret"] as const)(
    "hides a whole %s field even without a recognizable pattern",
    (sensitiveField) => {
      expect(displayed("A", { ...enabled, sensitiveField })).toBe(mask);
    },
  );

  it("treats local names and logins literally and leaves longer words alone", () => {
    const identities = ["ada", "dev+one", "A.B", "øystein", "[name]"];
    expect(
      displayed("Ada adapts, @dev+one A.B AxB Øystein [name]", { ...enabled, identities }),
    ).toBe(`${mask} adapts, @${mask} ${mask} AxB ${mask} ${mask}`);
  });

  it("unions repeated names and touching secrets only for display", () => {
    expect(displayed("A B A B A", { ...enabled, identities: ["A B A"] })).toBe(mask);
    const forms = ["left-form", "right-form"];
    const text = forms.join("");
    expect(hostDisplayMaskSpans(text, forms, enabled)).toEqual([[0, text.length]]);
    expect(redactSecrets(text, [], forms).text).toBe(SECRET_REDACTION.repeat(2));
  });

  it("does not depend on or modify the shared credential expression's cursor", () => {
    const previous = SECRET_SHAPED.lastIndex;
    try {
      SECRET_SHAPED.lastIndex = 20;
      expect(displayed("whsec_" + "W".repeat(20))).toBe(mask);
      expect(SECRET_SHAPED.lastIndex).toBe(20);
    } finally {
      SECRET_SHAPED.lastIndex = previous;
    }
  });
});

describe("credential display", () => {
  const body = "Ab09".repeat(6);
  const grant = "a1".repeat(16);
  it.each([
    `sk-ant-${body}`,
    `sk-${body}`,
    `sk-proj-${body}`,
    `sk-svcacct-${body}`,
    ...["p", "o", "u", "s", "r"].map((letter) => `gh${letter}_${body}`),
    `github_pat_${body}`,
    ...[
      "glpat",
      "gloas",
      "gldt",
      "glrt",
      "glrtr",
      "glcbt",
      "gljsrt",
      "glptt",
      "glft",
      "glimt",
      "glagent",
      "glwt",
      "glsoat",
      "glffct",
    ].map((prefix) => `${prefix}-${body}.01.abc`),
    `GR1348941${body}`,
    `oak_${grant}_${body}-`,
    `oat_${grant}_${body}-`,
    `npm_${"Y".repeat(36)}`,
    `pypi-AgE${"Z".repeat(42)}`,
    `AKIA${"X".repeat(16)}`,
    `ASIA${"Y".repeat(16)}`,
    `AIza${"A".repeat(35)}`,
    ...["a", "b", "p", "r", "s"].map((letter) => `xox${letter}-${body}`),
    `lin_api_${body}`,
    `sk_live_${body}`,
    `rk_live_${body}`,
    `eyJ${body}.eyJ${body}.${body}`,
    `whsec_${body}+/==`,
    `whsk_${body}`,
    `Bearer ${body}`,
    `api_key=Basic ${body}`,
    `token=${body}`,
  ])("masks a pasted credential by shape (%#)", (credential) => {
    expect(displayed(`start ${credential} end`)).toBe(`start ${mask} end`);
  });

  it.each([
    "-----BEGIN OPENSSH PRIVATE KEY-----\r\nmaterial\r\n-----END OPENSSH PRIVATE KEY-----",
    "-----BEGIN RSA PRIVATE KEY-----\nmaterial\n-----END RSA PRIVATE KEY-----",
    "PuTTY-User-Key-File-3: ssh-ed25519\nPrivate-Lines: 1\nmaterial\nPrivate-MAC: abc",
  ])("masks a complete private key without consuming the next line (%#)", (key) => {
    expect(displayed(`before\n${key}\nafter`)).toBe(`before\n${mask}\nafter`);
  });

  it.each(["-----BEGIN PRIVATE KEY-----", "PuTTY-User-Key-File-3:"])(
    "masks an unfinished key to the end of the text (%#)",
    (header) => {
      expect(displayed(`before ${header}\nmaterial\nmore`)).toBe(`before ${mask}`);
    },
  );

  it.each([
    "Authorization: Bearer ",
    "PRIVATE-TOKEN: ",
    "JOB-TOKEN: ",
    "_authToken=",
    "access_token: Basic ",
    "refresh_token=",
    "token = Bearer\nAuthorization: Basic ",
    "AWS_SECRET_ACCESS_KEY=",
    "+DB_PASSWORD=",
    "-CLIENT_SECRET=",
    "export PRIVATE_KEY=",
    '"apiKey": ',
    '"access_token": ',
  ])("covers the credential after %s", (label) => {
    const value = "A".repeat(40);
    const shown = displayed(`${label}${value}\nafter`);
    expect(shown).toContain(mask);
    expect(shown).not.toContain("AAA");
    expect(shown).toMatch(/\nafter$/u);
  });

  it("masks quoted values containing spaces in a diff or JSON", () => {
    const shown = displayed(
      '+APP_TOKEN="one two"\n-DB_PASSWORD=\'three four\'\n{"apiKey":"five six"}',
    );
    expect(shown).not.toMatch(/one|two|three|four|five|six/u);
    expect(shown.split(mask)).toHaveLength(4);
  });

  it("unions known forms with other forms and key shapes before returning offsets", () => {
    const hostSecretForms = Object.freeze(["abcXYZab", "abcXYZab", "ghp_Ab09", ""]);
    const text = `abcXYZabcXYZab + ghp_${body}`;
    expect(hostDisplayMaskSpans(text, hostSecretForms, enabled)).toEqual([
      [0, 14],
      [17, text.length],
    ]);
  });
});

describe("personal details, network locations and cost", () => {
  it.each([
    ["<ada.l+demo@dept.example.test>.", "<••••>."],
    ["email zoë@büro.example", "email ••••"],
    ["ssh ops@staging:repo.git", "ssh ••••:repo.git"],
    ["ssh builder-01", "ssh ••••"],
    ["ssh -p 2200 builder", "ssh -p 2200 ••••"],
    ["ssh -i key user@build", "ssh -i key ••••"],
    ["HOST=buildbox hostname: server-02", "HOST=•••• hostname: ••••"],
    ["a.b+c!d@example.org", "••••"],
    ["-192.0.2.1\n+192.0.2.2", "-••••\n+••••"],
    ["ip:2001:db8::7", "ip:••••"],
    ["user@[2001:db8::1]:22", "••••:22"],
    ["user@192.0.2.1:22", "••••:22"],
    ["https://ada:opaque@host.test:443/a", "https://••••:443/a"],
    ["http://intranet:3000/path", "http://••••:3000/path"],
    ["localhost and devbox.local", "•••• and ••••"],
    ["api.internal, cache.lan, x.example.com.", "••••, ••••, ••••."],
    ["10.0.0.1:8080 192.0.2.0/24 255.255.255.255", "••••:8080 ••••/24 ••••"],
    ["[2001:db8::42]:80, ::1, ::.", "[••••]:80, ••••, ••••."],
    ["::ffff:192.0.2.10 2001:db8:1:2:3:4:5:6", "•••• ••••"],
    ["[fe80::a%en0] fe80::1%3 / ::/0", "[••••] •••• / ••••/0"],
    ["/Users/zoë.smith/Library", "/Users/••••/Library"],
    ["/home/dev-1/.ssh/config", "/home/••••/.ssh/config"],
    ["C:\\Users\\Ada Example\\project", "C:\\Users\\••••\\project"],
    ["file:///Users/Ada%20Example/project", "file:///Users/••••/project"],
    ["$0.025/hr, €12.50, £9", "••••/hr, ••••, ••••"],
    ["1.25 USD per hour, NOK 42,95 and 3 EUR", "•••• per hour, •••• and ••••"],
  ])("keeps the surroundings of %s", (text, expected) => {
    expect(displayed(text)).toBe(expected);
  });

  it.each([
    "v1.2.3 v1.2.3.4 2.3.4-beta.1 1.2.3.4.5 300.12.3.4 10:20:30",
    "src/index.ts foo.bar user.name app.settings.theme README.md package.json app.test.tsx",
    "npm install @scope/name@1.2.3 and mention @someone",
    "2026-12-22T12:11:00Z (12:34) std::vector and Class::method",
    "git checkout " + "a1b2c3d4".repeat(5),
    "sha256:" + "0123456789abcdef".repeat(4),
    "No price yet. 4000 input tokens. $HOME ~/project /tmp/code",
    "Keys may start with sk-, oak_, oat_, glpat- or whsec_",
  ])("leaves ordinary output readable (%#)", (text) => {
    expect(displayMaskSpans(text, enabled)).toEqual([]);
  });
});

describe("bounded display scans", () => {
  it("handles long near misses and dense matches without dropping the last secret", () => {
    const start = performance.now();
    for (const prefix of [
      "a".repeat(60_000),
      ".".repeat(60_000),
      "foo.".repeat(15_000),
      ":".repeat(60_000),
    ]) {
      expect(displayed(`${prefix} ada@example.test`)).toBe(`${prefix} ${mask}`);
    }
    const repeated = "ada@example.test ".repeat(3000);
    expect(displayMaskSpans(repeated, enabled)).toHaveLength(3000);
    expect(performance.now() - start).toBeLessThan(1500);
  });

  it("masks the entire value on overload, with no truncation or scanning when off", () => {
    for (const text of ["x".repeat(1_000_000), " ".repeat(60_000) + "tail"]) {
      expect(displayMaskSpans(text, enabled)).toEqual([[0, text.length]]);
      expect(displayMaskSpans(text)).toEqual([]);
    }
    const hostSecretForms = Array.from({ length: 10_000 }, (_, i) => `synthetic-${String(i)}`);
    const text = "before synthetic-9999";
    expect(hostDisplayMaskSpans(text, hostSecretForms, enabled)).toEqual([[0, text.length]]);
    expect(hostDisplayMaskSpans(text, hostSecretForms)).toEqual([]);
    const large = "z".repeat(100_000);
    expect(hostDisplayMaskSpans(large, hostSecretForms.slice(0, 200), enabled)).toEqual([
      [0, large.length],
    ]);
    expect(displayed("ok", { ...enabled, identities: ["x".repeat(513)] })).toBe(mask);
  });
});
