import { useCallback, useEffect, useRef, useState } from "react";

type Options = {
  /** localStorage key suffix — sizes persist across sessions. */
  key: string;
  initial: number;
  min: number;
  max: number;
  axis: "x" | "y";
  /** Set when dragging toward the start of the axis should grow the panel (right/bottom-anchored panels). */
  invert?: boolean;
};

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/**
 * Drag-to-resize state for a panel. Returns the current size and a pointer-down
 * handler to attach to a splitter element.
 */
export function useResizable({ key, initial, min, max, axis, invert = false }: Options) {
  const storageKey = `orbit-size-${key}`;
  const [size, setSize] = useState(() => {
    const stored = Number(localStorage.getItem(storageKey));
    return Number.isFinite(stored) && stored >= min && stored <= max ? stored : initial;
  });
  const sizeRef = useRef(size);
  sizeRef.current = size;

  useEffect(() => {
    localStorage.setItem(storageKey, String(size));
  }, [storageKey, size]);

  const startDrag = useCallback(
    (event: React.PointerEvent) => {
      event.preventDefault();
      const startPos = axis === "x" ? event.clientX : event.clientY;
      const startSize = sizeRef.current;
      document.body.style.cursor = axis === "x" ? "col-resize" : "row-resize";

      const onMove = (move: PointerEvent) => {
        const delta = (axis === "x" ? move.clientX : move.clientY) - startPos;
        setSize(clamp(startSize + (invert ? -delta : delta), min, max));
      };
      const onUp = () => {
        document.body.style.cursor = "";
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    },
    [axis, invert, min, max]
  );

  return [size, startDrag] as const;
}
