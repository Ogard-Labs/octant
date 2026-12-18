import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The headless build job runs the built source's own code, so it must never
 * hold a release key; the signing job reads only the key of the ring it signs
 * for. Read as text, as the Windows workflow's test does: the scripts
 * workspace declares no YAML parser.
 */
const workflowsDirectory = resolve(import.meta.dirname, "..", ".github", "workflows");
const workflow = readFileSync(resolve(workflowsDirectory, "release-headless.yml"), "utf8");
const shared = readFileSync(resolve(workflowsDirectory, "release-build.yml"), "utf8");
const stable = readFileSync(resolve(workflowsDirectory, "release-stable.yml"), "utf8");
const preview = readFileSync(resolve(workflowsDirectory, "release-preview.yml"), "utf8");
const nightly = readFileSync(resolve(workflowsDirectory, "release-nightly.yml"), "utf8");

function job(source: string, name: string, next: string | undefined): string {
  const start = source.indexOf(`\n  ${name}:\n`);
  const end = next === undefined ? source.length : source.indexOf(`\n  ${next}:\n`);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  return source.slice(start, end);
}

describe("the headless release workflow", () => {
  it("builds with no secret and no environment and honours source_commit for rollbacks", () => {
    const build = job(workflow, "build", "sign");
    expect(build).not.toContain("secrets.");
    expect(build).not.toContain("environment:");
    expect(build).toContain(
      "ref: ${{ inputs.source_commit != '' && inputs.source_commit || github.sha }}",
    );
    expect(build).toContain("bun scripts/package-headless.ts");
  });

  it("signs in the ring's environment from the workflow's own checkout with only that ring's key", () => {
    const sign = job(workflow, "sign", "container");
    expect(sign).toContain("environment: ${{ inputs.environment }}");
    expect(sign).toContain("ref: ${{ github.sha }}");
    expect(sign).not.toContain("ref: ${{ inputs.source_commit");
    expect(sign).toContain(
      "OCTANT_UPDATE_FEED_PRIVATE_KEY: ${{ inputs.ring == 'stable' && secrets.OCTANT_UPDATE_FEED_PRIVATE_KEY || '' }}",
    );
    expect(sign).toContain(
      "OCTANT_UPDATE_FEED_PREVIEW_PRIVATE_KEY: ${{ inputs.ring != 'stable' && secrets.OCTANT_UPDATE_FEED_PREVIEW_PRIVATE_KEY || '' }}",
    );
    expect(sign).toContain("bun scripts/sign-headless-artifact.ts");
    expect(sign).toContain('--version "$VERSION"');
    expect(sign).toContain('--target "$TARGET"');
    expect(sign).not.toContain("bun scripts/package-headless.ts");
    // Rollbacks to commits predating win32-x64 skip that target cleanly in both build and sign.
    const build = job(workflow, "build", "sign");
    expect(build).toContain('"$TARGET" = "win32-x64"');
    expect(build).toContain("grep -Fq '\"win32-x64\"' scripts/package-headless.ts");
    expect(sign).toContain('"$TARGET" = "win32-x64"');
    expect(sign).toContain("steps.support.outputs.supported == 'true'");
  });

  it("uploads the archive, per-version listing and versioned installer safely before publishing the ring feed", () => {
    const sign = job(workflow, "sign", "container");
    const attached = sign.indexOf('scripts/publish-release-asset.sh "$tag" "$file" "$name"');
    const signedListing = sign.indexOf("bun scripts/sign-update-feed.ts --headless");
    const perVersion = sign.indexOf(
      'scripts/publish-release-asset.sh "$tag" "$out" "octant-${VERSION}-${TARGET}.octant-headless.json"',
    );
    const installer = sign.indexOf('installer_name="octant-${VERSION}-install.sh"');
    const publishedFeed = sign.indexOf('scripts/publish-update-feed.sh "$RING" "$out"');
    expect(attached).toBeGreaterThan(-1);
    expect(signedListing).toBeGreaterThan(attached);
    expect(perVersion).toBeGreaterThan(signedListing);
    expect(installer).toBeGreaterThan(perVersion);
    expect(publishedFeed).toBeGreaterThan(installer);
    expect(sign).toContain('--print-feed-path --headless --ring "$RING" --target "$TARGET"');
    expect(sign).not.toContain("gh release upload --clobber");
  });

  it("covers all supported channel and target combinations, .deb assets, install.ps1, and multi-arch container job", () => {
    const targets = ["darwin-arm64", "linux-x64", "linux-arm64", "win32-x64"] as const;
    const build = job(workflow, "build", "sign");
    const sign = job(workflow, "sign", "container");
    const container = job(workflow, "container", undefined);
    for (const target of targets) {
      expect(build).toContain(`target: ${target}`);
      expect(sign).toContain(target);
    }
    expect(sign).toContain("scripts/package-headless-deb.ts");
    expect(sign).toContain("--require-signature");
    expect(sign).toContain('ps_name="octant-${VERSION}-install.ps1"');
    expect(container).toContain("needs: sign");
    expect(container).toContain("ghcr.io/ogard-labs/octant-headless");
    expect(container).toContain("linux/amd64,linux/arm64");
    expect(container).not.toContain("OCTANT_UPDATE_FEED");

    // Stable -> ring: stable, environment: stable, gated before latest promotion
    expect(stable).toContain("uses: ./.github/workflows/release-headless.yml");
    expect(stable).toContain("ring: stable\n      product: Octant\n      environment: stable");
    expect(stable).toContain("needs: [verify, publish, windows, headless]");

    // Shared release-build -> invokes headless for both candidate (Preview) and preview (Nightly), forwarding source_commit
    const sharedHeadless = job(shared, "headless", "feed");
    expect(sharedHeadless).toContain("uses: ./.github/workflows/release-headless.yml");
    expect(sharedHeadless).not.toContain("inputs.flavor == 'stable'");
    expect(sharedHeadless).toContain("ring: ${{ inputs.ring }}");
    expect(sharedHeadless).toContain("environment: preview");
    expect(sharedHeadless).toContain("source_commit: ${{ inputs.source_commit }}");

    // Preview and Nightly both route through release-build
    expect(preview).toContain("uses: ./.github/workflows/release-build.yml");
    expect(preview).toContain("ring: candidate");
    expect(nightly).toContain("uses: ./.github/workflows/release-build.yml");
    expect(nightly).toContain('ring="preview"');

    // Every reusable-workflow caller must forward packages: write to the
    // container job so GitHub Actions accepts the workflow graph at parse time.
    expect(job(stable, "headless", "latest")).toContain("packages: write");
    expect(sharedHeadless).toContain("packages: write");
    expect(job(preview, "release", "latest")).toContain("packages: write");
    expect(job(nightly, "release", "retention")).toContain("packages: write");
    expect(container).toContain("github.repository == 'Ogard-Labs/octant'");
  });
});
