import { MAX_WORK_OUTPUT_BYTES } from "./workBudget";
import { openWorkZipRevision, type WorkZipRevision } from "./workZipPort";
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
    this.#types = typesFor(entries, readXml(manifest).root);
    for (const [name, type] of this.#types) {
      const data = entries.get(name);
      requireOffice(data);
      if (!type.endsWith("+xml") && !name.endsWith(".xml")) continue;
      const parsed = readXml(data);
      if (type !== relsMime) {
        this.#xml.set(name, parsed);
        continue;
      }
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

  save(): Uint8Array {
    // Added shared strings and cleared formula caches can affect different parts.
    requireOffice(this.#changes.size && this.#remainingNodes >= 0);
    return this.#archive.replace(this.#changes);
  }
}
