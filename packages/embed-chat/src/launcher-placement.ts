export interface PlacementRect {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/** Only fixed or sticky ancestors can obstruct the viewport independently. */
export function hasViewportAnchoredAncestor(positions: readonly string[]): boolean {
  return positions.some((position) => position === "fixed" || position === "sticky");
}

/**
 * Visible form controls can be obstructed even when they are in normal page
 * flow. Other in-content controls only obstruct the launcher when their own
 * chrome is anchored to the viewport.
 */
export function shouldConsiderLauncherObstacle(
  tagName: string,
  withinForm: boolean,
  positions: readonly string[],
): boolean {
  if (hasViewportAnchoredAncestor(positions)) return true;
  const tag = tagName.toLowerCase();
  return tag === "input" || tag === "select" || tag === "textarea" ||
    (withinForm && tag === "button");
}

/** Return the smallest upward offset that clears all overlapping page controls. */
export function launcherBottomLift(
  launcher: PlacementRect,
  controls: readonly PlacementRect[],
  gap = 12,
): number {
  if (launcher.bottom <= launcher.top || launcher.right <= launcher.left)
    return 0;

  const height = launcher.bottom - launcher.top;
  let top = launcher.top;
  for (let attempt = 0; attempt <= controls.length; attempt += 1) {
    const collisions = controls.filter(
      (control) =>
        control.bottom > control.top &&
        control.right > launcher.left &&
        control.left < launcher.right &&
        control.bottom > top &&
        control.top < top + height,
    );
    if (!collisions.length) break;
    const nextTop = Math.min(
      ...collisions.map((control) => control.top - height - gap),
    );
    if (nextTop >= top) break;
    top = nextTop;
  }
  return Math.ceil(launcher.top - top);
}
