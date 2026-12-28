import { posix } from "node:path";
import { MAX_WORK_OUTPUT_BYTES } from "./workBudget";
import { openWorkZipRevision, type WorkZipRevision, type WorkZipEntry } from "./workZipPort";
import {
  MAX_OFFICE_XML_NODES,
  OFFICE_REL,
  type OfficeEdit,
  type OfficeNode,
  editXml,
  officeAttribute,
  parseOfficeXml,
  requireOffice,
} from "./workOfficeXml";

const contentTypes = "http://schemas.openxmlformats.org/package/2006/content-types";
const relationships = "http://schemas.openxmlformats.org/package/2006/relationships";
const relsMime = "application/vnd.openxmlformats-package.relationships+xml";
const unsupported =
  /macroenabled|vbaProject|vbaData|digital-signature|_xmlsignatures|encryptedpackage|encryptioninfo|activex|macrosheet/i;

interface Relationship {
  readonly type: string;
  readonly target: string;
}

function resolveTarget(owner: string, target: string): string {
  requireOffice(!/[\\%:?#\s]/.test(target));
  const folder = target.startsWith("/") ? [] : owner.split("/").slice(0, -1);
  for (const part of target.replace(/^\//, "").split("/")) {
    if (part === "..") requireOffice(folder.pop());
    else if (part !== ".") {
      requireOffice(part);
      folder.push(part);
    }
  }
  return folder.join("/");
}

function relationshipOwner(path: string): string {
  if (path === "_rels/.rels") return "";
  const match = /^(.*\/)?_rels\/([^/]+)\.rels$/.exec(path);
  requireOffice(match);
  return (match[1] ?? "") + match[2];
}

function typesFor(
  parts: ReadonlyMap<string, Uint8Array>,
  manifest: OfficeNode,
): Map<string, string> {
  requireOffice(manifest.name === "Types" && manifest.attributes.get("xmlns") === contentTypes);
  const types = new Map<string, string>();
  const defaults = new Map<string, string>();
  for (const child of manifest.children) {
    const type = officeAttribute(child, "ContentType");
    requireOffice(!unsupported.test(type) && !child.children.length);
    if (child.name === "Default") {
      const extension = officeAttribute(child, "Extension").toLowerCase();
      requireOffice(!defaults.has(extension));
      defaults.set(extension, type);
    } else {
      requireOffice(child.name === "Override");
      const path = officeAttribute(child, "PartName");
      const name = path.slice(1);
      requireOffice(path.startsWith("/") && parts.has(name) && !types.has(name));
      types.set(name, type);
    }
  }
  const names = new Set<string>();
  for (const name of parts.keys()) {
    requireOffice(
      !names.has(name.toLowerCase()) &&
        !unsupported.test(name) &&
        (name === "[Content_Types].xml" || /^[\w./-]+$/.test(name)),
    );
    names.add(name.toLowerCase());
    if (name === "[Content_Types].xml") continue;
    const type =
      types.get(name) ?? defaults.get(name.slice(name.lastIndexOf(".") + 1).toLowerCase());
    requireOffice(type && (type === relsMime) === name.endsWith(".rels"));
    types.set(name, type);
  }
  return types;
}

/** Read only package-local relationships. Each part has its own ID scope. */
export class OfficePackage {
  readonly #archive: WorkZipRevision;
  readonly #types: ReadonlyMap<string, string>;
  readonly #links = new Map<string, Map<string, Relationship>>();
  readonly #xml = new Map<string, ReturnType<typeof parseOfficeXml>>();
  readonly #changes = new Map<string, Uint8Array>();
  readonly #additions: WorkZipEntry[] = [];
  #xmlBytes = 0;
  #remainingNodes = MAX_OFFICE_XML_NODES;

  constructor(bytes: Uint8Array) {
    this.#archive = openWorkZipRevision(bytes);
    const { entries } = this.#archive;
    const manifest = entries.get("[Content_Types].xml");
    requireOffice(manifest);
    const readXml = (data: Uint8Array) => {
      this.#xmlBytes += data.length;
      requireOffice(this.#xmlBytes <= MAX_WORK_OUTPUT_BYTES);
      const parsed = parseOfficeXml(data, this.#remainingNodes);
      this.#remainingNodes -= parsed.count;
      return parsed;
    };
    const types = readXml(manifest);
    this.#types = typesFor(entries, types.root);
    this.#xml.set("[Content_Types].xml", types);
    for (const [name, type] of this.#types) {
      const data = entries.get(name);
      requireOffice(data);
      if (!type.endsWith("+xml") && !name.endsWith(".xml")) continue;
      const parsed = readXml(data);
      this.#xml.set(name, parsed);
      if (type !== relsMime) continue;
      const { root } = parsed;
      requireOffice(
        root.name === "Relationships" && root.attributes.get("xmlns") === relationships,
      );
      const owner = relationshipOwner(name);
      requireOffice(!this.#links.has(owner) && (!owner || this.#hasPart(owner)));
      const links = new Map<string, Relationship>();
      for (const child of root.children) {
        const id = officeAttribute(child, "Id");
        const relation = officeAttribute(child, "Type");
        const target = resolveTarget(owner, officeAttribute(child, "Target"));
        requireOffice(
          child.name === "Relationship" &&
            !child.children.length &&
            (child.attributes.get("TargetMode") ?? "Internal") === "Internal" &&
            /^[a-zA-Z_][\w.-]*$/.test(id) &&
            !links.has(id) &&
            !unsupported.test(relation) &&
            this.#hasPart(target),
        );
        if (relation === OFFICE_REL + "/image")
          requireOffice(this.#types.get(target)?.startsWith("image/"));
        links.set(id, { type: relation, target });
      }
      this.#links.set(owner, links);
    }
    for (const [name, { root }] of this.#xml) {
      const links = this.#links.get(name);
      function validate(node: OfficeNode) {
        requireOffice(
          ![
            "w:documentProtection",
            "w:writeProtection",
            "w:trackRevisions",
            "p:modifyVerifier",
            "workbookProtection",
          ].includes(node.name),
        );
        for (const [key, value] of node.attributes) {
          if (key.startsWith("r:")) requireOffice(links?.has(value));
        }
        for (const child of node.children) validate(child);
      }
      validate(root);
    }
  }

  get entries(): ReadonlyMap<string, Uint8Array> {
    return this.#archive.entries;
  }

  #hasPart(name: string): boolean {
    return this.#types.has(name) && !name.endsWith(".rels") && name !== "[Content_Types].xml";
  }

  singleTarget(owner: string, type: string): string {
    const links = Array.from(this.#links.get(owner)?.values() ?? []).filter(
      (link) => link.type === OFFICE_REL + "/" + type,
    );
    const link = links[0];
    requireOffice(link && links.length === 1);
    return link.target;
  }

  optionalTarget(owner: string, type: string): string | undefined {
    let target: string | undefined;
    for (const link of this.#links.get(owner)?.values() ?? []) {
      if (!link.type.endsWith("/" + type)) continue;
      requireOffice(!target && link.type === OFFICE_REL + "/" + type);
      target = link.target;
    }
    return target;
  }

  // An orphaned backlink or a shared notes page makes ownership ambiguous.
  notesForSlide(slide: string): string | undefined {
    const target = this.optionalTarget(slide, "notesSlide");
    for (const [owner, links] of this.#links) {
      for (const link of links.values()) {
        if (link.target === target)
          requireOffice(owner === slide && link.type === OFFICE_REL + "/notesSlide");
        if (link.target === slide && this.#xml.get(owner)?.root.name === "p:notes")
          requireOffice(owner === target && link.type === OFFICE_REL + "/slide");
        if (owner === slide && this.#xml.get(link.target)?.root.name === "p:notes")
          requireOffice(link.target === target);
      }
    }
    return target;
  }

  main(path: string, type: string, root: string): OfficeNode {
    requireOffice(this.singleTarget("", "officeDocument") === path);
    return this.part(path, type, root);
  }

  target(owner: string, id: string, type: string): string {
    const link = this.#links.get(owner)?.get(id);
    requireOffice(link?.type === OFFICE_REL + "/" + type);
    return link.target;
  }

  part(name: string, type: string, root: string): OfficeNode {
    requireOffice(
      this.#types.get(name) === `application/vnd.openxmlformats-officedocument.${type}+xml`,
    );
    const node = this.#xml.get(name)?.root;
    requireOffice(node?.name === root);
    return node;
  }

  edit(name: string, edits: readonly OfficeEdit[]): void {
    if (!edits.length) return;
    const original = this.#xml.get(name);
    requireOffice(original && !this.#changes.has(name));
    const bytes = new TextEncoder().encode(editXml(original.root.xml, edits));
    this.#xmlBytes += bytes.length - Buffer.byteLength(original.root.xml);
    requireOffice(this.#xmlBytes <= MAX_WORK_OUTPUT_BYTES);
    this.#remainingNodes += original.count - parseOfficeXml(bytes).count;
    this.#changes.set(name, bytes);
  }

  /** Add a new part and its internal links without reserializing the package indexes. */
  addNotesSlide(owner: string, xml: string, master: string | undefined): void {
    const names = new Set(Array.from(this.#archive.entries.keys(), (name) => name.toLowerCase()));
    const prefix = "ppt/notesSlides/notesSlide";
    let index = 1;
    while (names.has(prefix.toLowerCase() + index + ".xml")) index++;
    const name = prefix + index + ".xml";
    const links = [{ type: "slide", target: owner }];
    if (master) links.push({ type: "notesMaster", target: master });
    const add = (path: string, content: string) => {
      const data = new TextEncoder().encode(content);
      this.#xmlBytes += data.length;
      requireOffice(!this.#archive.entries.has(path) && this.#xmlBytes <= MAX_WORK_OUTPUT_BYTES);
      this.#remainingNodes -= parseOfficeXml(data, this.#remainingNodes).count;
      this.#additions.push({ name: path, data });
    };
    const append = (path: string, content: string) => {
      const node = this.#xml.get(path)?.root;
      requireOffice(node);
      const empty = node.openEnd === node.end;
      const at = empty ? node.openEnd - 2 : node.closeStart;
      this.edit(path, [
        {
          start: at,
          end: empty ? node.end : at,
          replacement: empty ? ">" + content + "</" + node.name + ">" : content,
        },
      ]);
    };
    const relsPath = (path: string) =>
      posix.join(posix.dirname(path), "_rels", posix.basename(path) + ".rels");
    const relationship = (from: string, id: number, link: Relationship) =>
      `<Relationship Id="rId${id}" Type="${OFFICE_REL}/${link.type}" Target="${posix.relative(posix.dirname(from), link.target)}"/>`;
    const relsXml = (content: string) =>
      `<Relationships xmlns="${relationships}">${content}</Relationships>`;
    requireOffice(this.#hasPart(owner) && !this.optionalTarget(owner, "notesSlide"));
    add(name, xml);
    add(relsPath(name), relsXml(links.map((link, i) => relationship(name, i + 1, link)).join("")));
    const existing = this.#links.get(owner);
    let id = 1;
    while (existing?.has("rId" + id)) id++;
    const link = relationship(owner, id, { type: "notesSlide", target: name });
    if (existing) append(relsPath(owner), link);
    else add(relsPath(owner), relsXml(link));
    append(
      "[Content_Types].xml",
      `<Override PartName="/${name}" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/>`,
    );
  }

  save(): Uint8Array {
    // Added shared strings and cleared formula caches can affect different parts.
    requireOffice(this.#changes.size && this.#remainingNodes >= 0);
    return this.#archive.replace(this.#changes, this.#additions);
  }
}
