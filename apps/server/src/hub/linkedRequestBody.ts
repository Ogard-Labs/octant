const MAX_BODY_BYTES = 64 * 1_024;

/** The body as text, or nothing when it is past the limit or could not be read. */
export async function readBody(
  request: Request,
  limit: number = MAX_BODY_BYTES,
): Promise<string | undefined> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > limit) return undefined;
  let text: string;
  try {
    text = await request.text();
  } catch {
    return undefined;
  }
  return Buffer.byteLength(text, "utf8") > limit ? undefined : text;
}

export function refused(status: number, kind: string): Response {
  return Response.json(
    { status: "refused", kind },
    { status, headers: { "cache-control": "no-store" } },
  );
}
