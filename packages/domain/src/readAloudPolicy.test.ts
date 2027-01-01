import { describe, expect, it } from "vitest";
import {
  briefSpokenReply,
  clampReadAloudSpeed,
  formatReadAloudSpeed,
  formatSystemVoiceLabel,
  READ_ALOUD_SPEEDS,
  readAloudSentences,
  resolveSystemVoice,
  sampleTextForLanguage,
  sortSystemVoices,
  type SystemVoiceDescriptor,
} from "./readAloudPolicy";

describe("read-aloud speed policy", () => {
  it("clamps rates between 0.75x and 2x and formats cleanly", () => {
    expect(READ_ALOUD_SPEEDS).toEqual([0.75, 1, 1.25, 1.5, 1.75, 2]);
    expect(clampReadAloudSpeed(0.2)).toBe(0.75);
    expect(clampReadAloudSpeed(3.5)).toBe(2);
    expect(clampReadAloudSpeed(Number.NaN)).toBe(1);
    expect(clampReadAloudSpeed(1.25)).toBe(1.25);
    expect(formatReadAloudSpeed(1)).toBe("1×");
    expect(formatReadAloudSpeed(0.75)).toBe("0.75×");
    expect(formatReadAloudSpeed(1.5)).toBe("1.5×");
  });
});

describe("sentence splitting for prompt start and native pause boundaries", () => {
  it("splits English and Norwegian sentences without breaking abbreviations, versions or filenames", () => {
    const text =
      "Vi kjørte testene for useReadAloud.ts (v0.1.0), f.eks. pause og fart. Alt passerte uten feil! Neste steg er klart.";
    expect(readAloudSentences(text)).toEqual([
      "Vi kjørte testene for useReadAloud.ts (v0.1.0), f.eks. pause og fart.",
      "Alt passerte uten feil!",
      "Neste steg er klart.",
    ]);
  });

  it("keeps a 10,000-character reply bounded with no dropped words", () => {
    const sentence = "The test suite verified playback ownership and clean teardown. ";
    const longReply = sentence.repeat(Math.ceil(10_000 / sentence.length)).trim();
    const pieces = readAloudSentences(longReply, 400);
    expect(pieces.length).toBeGreaterThan(20);
    for (const piece of pieces) expect(piece.length).toBeLessThanOrEqual(400);
    expect(pieces.join(" ")).toBe(longReply);
  });

  it("handles adversarial 40,000-character punctuation and bracket inputs in linear time", () => {
    const manyDots = "a.".repeat(20_000);
    const startDots = performance.now();
    const dotPieces = readAloudSentences(manyDots, 400);
    const elapsedDots = performance.now() - startDots;
    expect(dotPieces.length).toBeGreaterThan(0);
    expect(elapsedDots).toBeLessThan(250);

    const manyBrackets = "[".repeat(40_000);
    const startBrackets = performance.now();
    const brief = briefSpokenReply(manyBrackets);
    const elapsedBrackets = performance.now() - startBrackets;
    expect(brief.length).toBeLessThanOrEqual(420);
    expect(elapsedBrackets).toBeLessThan(250);
  });
});

describe("brief spoken updates", () => {
  it("keeps Norwegian and English progress while skipping code blocks, diffs, raw URLs, tool noise and secrets", () => {
    const reply = [
      "## Ferdig med feilsøking",
      "",
      "Jeg fikset avspilling i `useReadAloud.ts` og oppdaterte [designnotatet](https://example.com/spec).",
      "Se loggen på https://internal.example.com/builds/9941 for hele kjøringen.",
      "",
      "```ts",
      "export const secret = 'not spoken';",
      "```",
      "",
      "diff --git a/apps/web/src/voice/useReadAloud.ts b/apps/web/src/voice/useReadAloud.ts",
      "--- a/apps/web/src/voice/useReadAloud.ts",
      "+++ b/apps/web/src/voice/useReadAloud.ts",
      "@@ -1,3 +1,4 @@",
      "+const stop = () => {};",
      "",
      "Authorization: Bearer sk-1234567890abcdef1234567890",
      "API_KEY=sk-abcdefghijklmnopqrstuvwx",
      "Password: top-secret-value",
      "    at playPiece (apps/web/src/voice/useReadAloud.ts:44:12)",
      "$ bun run test",
      "Exit code: 0",
      "",
      "Alle 12 tester passerte.",
    ].join("\n");

    const brief = briefSpokenReply(reply);
    expect(brief).toBe(
      "Ferdig med feilsøking. Jeg fikset avspilling i useReadAloud.ts og oppdaterte designnotatet. Se loggen på for hele kjøringen. Alle 12 tester passerte.",
    );
    expect(brief).not.toContain("https://");
    expect(brief).not.toContain("export const");
    expect(brief).not.toContain("diff --git");
    expect(brief).not.toContain("sk-");
    expect(brief).not.toContain("top-secret-value");
    expect(brief).not.toContain("Exit code");
    expect(brief).not.toContain("playPiece");
  });

  it("omits private keys and sensitive card prompts while staying concise on a 10,000-character reply", () => {
    const privateKey = [
      "-----BEGIN PRIVATE KEY-----",
      "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC",
      "-----END PRIVATE KEY-----",
    ].join("\n");
    const sensitiveCard = "Enter your password to unlock the vault before continuing.";
    const intro = "Build passed on macOS and Linux. Two follow-up checks are waiting for review.";
    const filler = " Additional diagnostic context for the transcript view.".repeat(220);
    const reply = `${intro}\n\n${privateKey}\n\n${sensitiveCard}\n\n${filler}`;
    expect(reply.length).toBeGreaterThan(10_000);

    const brief = briefSpokenReply(reply);
    expect(brief.length).toBeLessThanOrEqual(420);
    expect(brief).toContain("Build passed on macOS and Linux.");
    expect(brief).not.toContain("PRIVATE KEY");
    expect(brief).not.toContain("MIIEvQ");
    expect(brief).not.toContain("password");
  });

  it("returns an honest fallback when a reply holds only code, URLs or secrets", () => {
    const codeOnly =
      "```sh\ncurl https://example.com -H 'Authorization: Bearer sk-1234567890abcdef1234'\n```";
    expect(briefSpokenReply(codeOnly)).toBe(
      "This reply has only code, links, or sensitive details. Open the thread to read it.",
    );
    expect(briefSpokenReply(codeOnly, { outcome: "failed" })).toBe(
      "The reply failed with technical output. Open the thread to inspect it.",
    );
  });
});

describe("system voice selection and local verification", () => {
  const noraLocal: SystemVoiceDescriptor = {
    voiceURI: "com.apple.voice.compact.nb-NO.Nora",
    name: "Nora",
    lang: "nb-NO",
    localService: true,
    default: false,
  };
  const samanthaLocal: SystemVoiceDescriptor = {
    voiceURI: "com.apple.voice.compact.en-US.Samantha",
    name: "Samantha",
    lang: "en-US",
    localService: true,
    default: true,
  };
  const networkVoice: SystemVoiceDescriptor = {
    voiceURI: "google-nb-network",
    name: "Google Norsk",
    lang: "nb-NO",
    localService: false,
    default: false,
  };

  it("prefers a verified local voice matching locale and never labels a network voice local", () => {
    const autoNb = resolveSystemVoice([networkVoice, samanthaLocal, noraLocal], undefined, "no");
    expect(autoNb).toEqual({
      status: "matched" in autoNb ? "matched" : "auto",
      voice: noraLocal,
      verifiedLocal: true,
    });

    const onlyNetwork = resolveSystemVoice([networkVoice], undefined, "nb-NO");
    expect(onlyNetwork).toEqual({ status: "auto", voice: networkVoice, verifiedLocal: false });
    expect(formatSystemVoiceLabel(noraLocal)).toContain("on this computer");
    expect(formatSystemVoiceLabel(networkVoice)).toContain("system network voice");
    expect(formatSystemVoiceLabel(networkVoice)).not.toContain("on this computer");
  });

  it("discloses when a saved voice disappears and never substitutes a network voice for a local match", () => {
    const sameNameNetwork: SystemVoiceDescriptor = {
      voiceURI: "remote-nora",
      name: "Nora",
      lang: "nb-NO",
      localService: false,
    };
    const missing = resolveSystemVoice(
      [sameNameNetwork, samanthaLocal],
      {
        voiceURI: noraLocal.voiceURI,
        name: noraLocal.name,
        lang: noraLocal.lang,
        localService: true,
      },
      "en-US",
    );
    expect(missing.status).toBe("missing");
    if (missing.status === "missing") {
      expect(missing.fallback).toEqual(samanthaLocal);
      expect(missing.verifiedLocal).toBe(true);
      expect(missing.notice).toContain("Nora");
      expect(missing.notice).toContain("Samantha");
    }
  });

  it("handles empty voice lists cleanly and selects language-appropriate offline samples", () => {
    const empty = resolveSystemVoice([], undefined, "en-US");
    expect(empty).toEqual({ status: "auto", voice: undefined, verifiedLocal: false });

    const sorted = sortSystemVoices([networkVoice, samanthaLocal, noraLocal], "nb-NO");
    expect(sorted.map((voice) => voice.name)).toEqual(["Nora", "Google Norsk", "Samantha"]);

    expect(sampleTextForLanguage("nb-NO")).toContain("prøve på stemmen");
    expect(sampleTextForLanguage("en-US")).toContain("sample of the voice");
  });

  it("handles 80,000 malformed bracket/link characters in strictly linear time", () => {
    const startBrackets = performance.now();
    const out1 = briefSpokenReply("[".repeat(80_000));
    const bracketMs = performance.now() - startBrackets;
    expect(out1.length).toBeGreaterThan(0);
    expect(bracketMs).toBeLessThan(150);

    const startParens = performance.now();
    const out2 = briefSpokenReply("[a](".repeat(20_000));
    const parenMs = performance.now() - startParens;
    expect(out2.length).toBeGreaterThan(0);
    expect(parenMs).toBeLessThan(150);

    // Nested opening brackets terminated by a closing link stay strictly O(n).
    const startNestedLink = performance.now();
    const out3 = briefSpokenReply(`${"[".repeat(80_000)}](https://example.com)`);
    const nestedMs = performance.now() - startNestedLink;
    expect(out3.length).toBeGreaterThan(0);
    expect(nestedMs).toBeLessThan(50);
  });
});
