import { describe, expect, it, vi } from "vitest";
import { graph } from "../../../../docs/design/fixtures/cloud-document-access.json";
import {
  saveOneDriveEdit,
  type OneDriveAccess,
  type OneDriveReplacement,
} from "./oneDriveSave.test-support";

function saveCase(conditionAt: "final" | "session-start") {
  const row = graph.find((entry) => entry.conditionAt === conditionAt);
  if (!row?.item || !row.commit) throw new Error("Missing OneDrive fixture.");
  return { ...row, item: row.item, commit: row.commit, conditionAt };
}

const work = saveCase("final");
const home = saveCase("session-start");

function drive(scenario = work) {
  const { revision, ...identity } = scenario.item;
  const source = { ...identity, generation: 1 };
  const edit = { source, revision, bytes: Uint8Array.of(1, 2, 3) };
  const access: OneDriveAccess = {
    source,
    grant: scenario.grant,
    conditionAt: scenario.conditionAt,
  };
  const original = Uint8Array.of(0);
  let content = original;
  let current = revision;
  let replacements = 0;
  const item = vi.fn(() => ({
    id: source.id,
    parentReference: { driveId: source.drive },
    name: "Quarterly plan.xlsx",
    eTag: current,
    size: content.byteLength,
  }));
  const active = vi.fn((): OneDriveAccess | undefined => access);
  function commit(request: OneDriveReplacement) {
    if (request.headers["If-Match"] !== current) {
      const { body, status } = work.commit;
      if (!body || !status) throw new Error("Missing Graph precondition failure.");
      return Response.json(body, { status });
    }
    replacements += 1;
    content = request.bytes.slice();
    current = '"book-A,3"';
    return Response.json(item());
  }
  const replace = vi.fn(commit);
  const read = () => ({ item: item(), bytes: content.slice() });
  const readBack = vi.fn(read);
  const save = () => saveOneDriveEdit(edit, { active, item, replace, readBack });
  return {
    edit,
    access,
    original,
    active,
    item,
    replace,
    commit,
    readBack,
    read,
    save,
    evidence(result: Awaited<ReturnType<typeof save>>) {
      return {
        outcome: result.outcome,
        keepEdit: "edit" in result,
        uploadRequests: replace.mock.calls.length,
        replacements,
      };
    },
    collaboratorEdit() {
      if (!work.commit.current) throw new Error("Missing collaborator revision.");
      current = work.commit.current;
      content = Uint8Array.of(9);
    },
    state: () => ({ content, current, replacements }),
  };
}

describe("OneDrive conditional replacement", () => {
  it("keeps a stale edit for comparison without sending a replacement", async () => {
    const file = drive();
    file.collaboratorEdit();
    expect(await file.save()).toEqual({ outcome: "conflict", edit: file.edit });
    expect(file.replace).not.toHaveBeenCalled();
    expect(file.state().content).toEqual(Uint8Array.of(9));
  });

  it("preserves both edits when the final If-Match fails after the baseline check", async () => {
    const file = drive();
    file.replace.mockImplementationOnce((request) => {
      file.collaboratorEdit();
      return file.commit(request);
    });
    const result = await file.save();
    expect(file.replace).toHaveBeenCalledExactlyOnceWith({
      source: file.edit.source,
      headers: { "If-Match": work.commit.condition },
      bytes: file.edit.bytes,
    });
    expect(file.replace.mock.results[0]?.value.status).toBe(412);
    expect(result).toEqual({ outcome: "conflict", edit: file.edit });
    expect(file.evidence(result)).toEqual(work.expect);
    expect(file.state()).toEqual({
      content: Uint8Array.of(9),
      current: work.commit.current,
      replacements: work.expect.replacements,
    });
    expect(file.readBack).not.toHaveBeenCalled();
  });

  it("offers only a copy when a session-start check cannot protect the final upload", async () => {
    const file = drive(home);
    const result = await file.save();
    expect(result).toEqual({ outcome: "copy-only", edit: file.edit });
    expect(file.evidence(result)).toEqual(home.expect);
    expect(file.state()).toEqual({
      content: file.original,
      current: home.item.revision,
      replacements: home.expect.replacements,
    });
  });

  it.each([
    { account: home.item.account },
    { tenant: home.item.tenant },
    { drive: home.item.drive },
    { id: "book-B" },
    { generation: 2 },
  ])("refuses to write after the selected source changes %j", async (change) => {
    const file = drive();
    file.active.mockReturnValue({ ...file.access, source: { ...file.edit.source, ...change } });
    expect(await file.save()).toEqual({ outcome: "refused", edit: file.edit });
    expect(file.replace).not.toHaveBeenCalled();
  });

  it.each(["Files.Read", "Mail.Read"])("refuses replacement under %s", async (grant) => {
    const file = drive();
    file.active.mockReturnValue({ ...file.access, grant });
    expect(await file.save()).toEqual({ outcome: "refused", edit: file.edit });
    expect(file.replace).not.toHaveBeenCalled();
  });

  it.each(["", "*", 'W/"book-A,1"'])("refuses an unsafe baseline %j", async (eTag) => {
    const file = drive();
    file.item.mockReturnValue({ ...file.item(), eTag });
    expect(await file.save()).toEqual({ outcome: "refused", edit: file.edit });
    expect(file.replace).not.toHaveBeenCalled();
  });

  it("reports Saved only after checking the receipt, item, new version and bytes", async () => {
    const file = drive();
    expect(await file.save()).toEqual({ outcome: "saved", revision: '"book-A,3"' });
    expect(file.replace).toHaveBeenCalledTimes(1);
    expect(file.readBack).toHaveBeenCalledExactlyOnceWith(file.edit.source);
    expect(file.state().replacements).toBe(1);
  });

  it("does not replay a replacement whose reply was lost after commit", async () => {
    const file = drive();
    file.replace.mockImplementationOnce((request) => {
      file.commit(request);
      throw new Error("Reply lost");
    });
    expect(await file.save()).toEqual({ outcome: "unconfirmed", edit: file.edit });
    expect(file.replace).toHaveBeenCalledTimes(1);
    expect(file.state().replacements).toBe(1);
    expect(file.readBack).not.toHaveBeenCalled();
  });

  it("does not read back through a disconnected account", async () => {
    const file = drive();
    file.active.mockReturnValueOnce(file.access).mockReturnValue(undefined);
    expect(await file.save()).toEqual({ outcome: "unconfirmed", edit: file.edit });
    expect(file.replace).toHaveBeenCalledTimes(1);
    expect(file.readBack).not.toHaveBeenCalled();
  });

  it.each([
    Response.json({ error: { code: "generalException" } }, { status: 500 }),
    Response.json({ id: work.item.id }),
    Response.json({
      id: work.item.id,
      parentReference: { driveId: home.item.drive },
      eTag: '"book-A,3"',
    }),
    Response.json({
      id: work.item.id,
      parentReference: { driveId: work.item.drive },
      eTag: work.item.revision,
    }),
  ])("keeps an ambiguous receipt unconfirmed without retrying %#", async (reply) => {
    const file = drive();
    file.replace.mockReturnValueOnce(reply);
    expect(await file.save()).toEqual({ outcome: "unconfirmed", edit: file.edit });
    expect(file.replace).toHaveBeenCalledTimes(1);
    expect(file.readBack).not.toHaveBeenCalled();
  });

  it.each([
    { id: "book-B" },
    { parentReference: { driveId: home.item.drive } },
    { eTag: work.item.revision },
    { eTag: '"book-A,4"' },
  ])("keeps the edit unconfirmed on mismatched read-back %j", async (change) => {
    const file = drive();
    file.readBack.mockImplementationOnce(() => {
      const result = file.read();
      return { ...result, item: { ...result.item, ...change } };
    });
    expect(await file.save()).toEqual({ outcome: "unconfirmed", edit: file.edit });
    expect(file.replace).toHaveBeenCalledTimes(1);
  });

  it("keeps the edit unconfirmed if read-back content differs despite a matching version", async () => {
    const file = drive();
    file.readBack.mockImplementationOnce(() => ({ ...file.read(), bytes: file.original }));
    expect(await file.save()).toEqual({ outcome: "unconfirmed", edit: file.edit });
    expect(file.replace).toHaveBeenCalledTimes(1);
  });
});
