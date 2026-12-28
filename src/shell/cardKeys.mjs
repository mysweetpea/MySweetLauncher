/** Shift+Enter opens the full collection; Enter/Space keep the card's inline expand click. */
export function cardKeyDown(onOpen, drag) {
  return event => {
    if (event.key === "Enter" && event.shiftKey && onOpen) {
      event.preventDefault();
      event.stopPropagation();
      onOpen();
      return;
    }
    if (drag && drag.onKeyDown) drag.onKeyDown(event);
  };
}

/** Keeps the drag grip's arrow-key shortcut alongside Shift+Enter. */
export function cardShortcuts(drag) {
  const extra = drag && drag["aria-keyshortcuts"];
  return extra ? `Shift+Enter ${extra}` : "Shift+Enter";
}
