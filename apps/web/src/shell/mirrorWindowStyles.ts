/** Keep a blank child on its workspace's theme, including styles loaded after it opens. */
export function mirrorWindowStyles(source: Document, page: Document, title: string): () => void {
  const copyStyles = () => {
    page.head.replaceChildren(
      ...Array.from(source.querySelectorAll('link[rel="stylesheet"], style'), (node) =>
        page.importNode(node, true),
      ),
    );
    page.title = title;
  };
  const copyRoot = () => {
    const from = source.documentElement;
    const to = page.documentElement;
    for (const attribute of Array.from(to.attributes)) {
      if (!from.hasAttribute(attribute.name)) to.removeAttribute(attribute.name);
    }
    for (const attribute of Array.from(from.attributes)) {
      if (to.getAttribute(attribute.name) !== attribute.value) {
        to.setAttribute(attribute.name, attribute.value);
      }
    }
  };
  copyStyles();
  copyRoot();
  if (typeof MutationObserver === "undefined") return () => {};
  const observer = new MutationObserver((records) => {
    if (records.some((record) => record.target === source.documentElement)) copyRoot();
    if (records.some((record) => record.target !== source.documentElement)) copyStyles();
  });
  observer.observe(source.documentElement, { attributes: true });
  observer.observe(source.head, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
  });
  return () => observer.disconnect();
}
