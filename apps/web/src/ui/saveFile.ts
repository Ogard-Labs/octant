/**
 * Hands a file to the browser's or the desktop app's own download, which asks
 * the person where it goes. False where a window can save none.
 */
export function saveFile(name: string, content: Blob): boolean {
  if (typeof URL.createObjectURL !== "function") return false;
  const url = URL.createObjectURL(content);
  try {
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    document.body.appendChild(link);
    link.click();
    link.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
  return true;
}
