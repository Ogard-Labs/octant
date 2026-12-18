/**
 * Finds a sidebar thread row's title by its whole text. The title is drawn
 * one box per word, so no single node holds it and a plain text query finds
 * nothing: a `queryByText("Two words")` that expects nothing would pass
 * whether or not the row is there.
 *
 *   screen.getByText(sidebarTitle("Loose thread"))
 */
export function sidebarTitle(text: string): (content: string, element: Element | null) => boolean {
  return (_content, element) =>
    element?.classList.contains("sidebar-navigation__thread-title") === true &&
    element.textContent === text;
}
