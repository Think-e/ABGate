/**
 * Small DOM helpers for the overlay UI (Hud, DebugPanel, LevelMenu, Manual):
 * the layer builds its elements by hand, so the createElement / className /
 * textContent trio and the change-guarded text update get one spelling here.
 */

/** Create an element with a class and, when given, its text content. */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag)
  element.className = className
  if (text !== undefined) {
    element.textContent = text
  }
  return element
}

/** Add one button to `parent`, running `onClick` when clicked. */
export function addButton(
  parent: HTMLElement,
  className: string,
  label: string,
  onClick: () => void,
): HTMLButtonElement {
  const button = el('button', className, label)
  button.addEventListener('click', onClick)
  parent.appendChild(button)
  return button
}

/** Update a DOM text node only when its string has changed. */
export function setText(element: HTMLElement, text: string): void {
  if (element.textContent !== text) {
    element.textContent = text
  }
}
