import { decodeChangeReviewFlows } from "@octant/contracts/review-flows";
import { describe, expect, it } from "vitest";
import { createReviewFlowsClient, ReviewFlowsClientFailure } from "./reviewFlowsClient";

const baseUrl = "http://127.0.0.1:4100";
const document = {
  flows: [
    {
      name: "Normal",
      when: "Most changes.",
      default: true,
      steps: [
        [{ kind: "build", modelRole: "default" }],
        [{ kind: "role-check", name: "Diff review", modelRole: "slow" }],
      ],
    },
  ],
  otherChecks: [],
};

function client(handler: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>) {
  return createReviewFlowsClient({
    baseUrl,
    fetch: handler as typeof globalThis.fetch,
    windowCapability: "capability",
  });
}

describe("review flows client", () => {
  it("reads the flows with the window capability and decodes them", async () => {
    const seen: string[] = [];
    const subject = client(async (input, init) => {
      const headers = new Headers(init?.headers);
      seen.push(`${init?.method} ${String(input)} ${headers.get("x-octant-window-capability")}`);
      return Response.json({ kind: "review-flows", document, version: 3, canChange: true });
    });

    expect(await subject.read()).toEqual({
      kind: "review-flows",
      document,
      version: 3,
      canChange: true,
    });
    expect(seen).toEqual([`GET ${baseUrl}/api/review-flows capability`]);
  });

  it("reads a host that has kept no flows yet", async () => {
    const subject = client(async () =>
      Response.json({
        kind: "review-flows",
        document: { flows: [], otherChecks: [] },
        version: 0,
        canChange: false,
      }),
    );

    expect(await subject.read()).toMatchObject({ version: 0, canChange: false });
  });

  it("sends the whole document under the version it read", async () => {
    const command = decodeChangeReviewFlows({ expectedVersion: 3, document });
    const subject = client(async (input, init) => {
      const headers = new Headers(init?.headers);
      expect(`${init?.method} ${String(input)}`).toBe(`PUT ${baseUrl}/api/review-flows`);
      expect(headers.get("x-octant-window-capability")).toBe("capability");
      expect(headers.get("content-type")).toBe("application/json");
      expect(JSON.parse(String(init?.body))).toEqual({ expectedVersion: 3, document });
      return Response.json({ kind: "review-flows", document, version: 4, canChange: true });
    });

    expect(await subject.change(command)).toMatchObject({ kind: "review-flows", version: 4 });
  });

  it("returns a refused save as an answer that says why and where", async () => {
    const refusal = {
      kind: "review-flows-refused",
      reason: "name-taken",
      message: 'Another flow is named "Normal".',
      at: { kind: "flow", flow: 1, field: "name" },
    };
    const subject = client(async () => Response.json(refusal, { status: 409 }));

    expect(await subject.change(decodeChangeReviewFlows({ expectedVersion: 3, document }))).toEqual(
      refusal,
    );
  });

  it("returns a save past a bound with the bound it names", async () => {
    const subject = client(async () =>
      Response.json(
        {
          kind: "review-flows-refused",
          reason: "bound-exceeded",
          message: "The limit is 12 flows.",
          bound: "flows",
        },
        { status: 409 },
      ),
    );

    expect(
      await subject.change(decodeChangeReviewFlows({ expectedVersion: 3, document })),
    ).toMatchObject({ reason: "bound-exceeded", bound: "flows" });
  });

  it("fails a refused read with the host's words, since there is no view to return", async () => {
    const subject = client(async () =>
      Response.json(
        {
          kind: "review-flows-refused",
          reason: "not-the-person",
          message: "Only you can change review flows, from a window or a device you paired.",
        },
        { status: 403 },
      ),
    );

    const failure = await subject.read().then(
      () => undefined,
      (cause: unknown) => cause,
    );
    expect(failure).toBeInstanceOf(ReviewFlowsClientFailure);
    expect(failure).toMatchObject({
      message: "Only you can change review flows, from a window or a device you paired.",
      status: 403,
    });
  });

  it("fails with the host's error when the answer is not a refusal", async () => {
    const subject = client(async () =>
      Response.json({ error: "Request body is too large." }, { status: 413 }),
    );

    await expect(
      subject.change(decodeChangeReviewFlows({ expectedVersion: 3, document })),
    ).rejects.toMatchObject({
      name: "ReviewFlowsClientFailure",
      message: "Request body is too large.",
      status: 413,
    });
  });

  it("fails in plain words when the host cannot be reached or answers without JSON", async () => {
    const unreachable = client(async () => {
      throw new TypeError("fetch failed");
    });
    const notJson = client(async () => new Response("<html>", { status: 502 }));

    await expect(unreachable.read()).rejects.toMatchObject({
      message: "Review flows could not be read from this host.",
      status: 0,
    });
    await expect(
      notJson.change(decodeChangeReviewFlows({ expectedVersion: 0, document })),
    ).rejects.toMatchObject({ message: "Review flows could not be saved.", status: 502 });
  });

  it("refuses an answer that is not review flows", async () => {
    const subject = client(async () => Response.json({ kind: "review-flows", version: 1 }));

    await expect(subject.read()).rejects.toThrow();
  });
});
