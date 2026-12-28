export function forgeLink(url: string, allowHttp = false): URL | undefined {
  try {
    const parsed = new URL(url);
    if (parsed.username || parsed.password) return undefined;
    return parsed.protocol === "https:" || (allowHttp && parsed.protocol === "http:")
      ? parsed
      : undefined;
  } catch {
    return undefined;
  }
}

/** Only point at a run list when the forge supplied its canonical review page. */
export function reviewRunsUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  const parsed = forgeLink(url);
  if (!parsed) return undefined;
  const path = parsed.pathname.replace(/\/$/, "");
  if (/^\/[^/]+\/[^/]+\/pull\/\d+$/u.test(path)) parsed.pathname = path + "/checks";
  else if (/^\/(?:[^/]+\/){2,}-\/merge_requests\/\d+$/u.test(path))
    parsed.pathname = path + "/pipelines";
  else return undefined;
  parsed.search = "";
  parsed.hash = "";
  return parsed.toString();
}
