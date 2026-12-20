export type Point = { x: number; y: number };
export type Size = { width: number; height: number };
export type View = Point & { scale: number };

export const zoomSteps = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];
const descending = [...zoomSteps].reverse();
const center = { x: 0, y: 0 };

export function fitImage(image: Size, viewport: Size): View {
  return { ...center, scale: Math.min(1, viewport.width / image.width, viewport.height / image.height) };
}

export function nextScale(scale: number, direction: 1 | -1, fit: number) {
  if (direction > 0) return zoomSteps.find(step => step > scale) ?? zoomSteps.at(-1)!;
  return descending.find(step => step < scale) ?? Math.min(fit, zoomSteps[0]!);
}

export function constrainImage(view: View, image: Size, viewport: Size): View {
  function clamp(offset: number, length: number, available: number) {
    const limit = Math.max(0, (length * view.scale - available) / 2);
    return limit ? Math.max(-limit, Math.min(limit, offset)) : 0;
  }
  return { scale: view.scale, x: clamp(view.x, image.width, viewport.width), y: clamp(view.y, image.height, viewport.height) };
}

// Both the pointer and the pan offset are measured from the viewport center.
export function zoomAt(view: View, scale: number, anchor = center): View {
  const ratio = scale / view.scale;
  return { scale, x: anchor.x + (view.x - anchor.x) * ratio, y: anchor.y + (view.y - anchor.y) * ratio };
}
