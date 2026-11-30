import { describe, expect, it } from "vitest";
import {
  hasViewportAnchoredAncestor,
  launcherBottomLift,
  shouldConsiderLauncherObstacle,
} from "./launcher-placement";

describe("hasViewportAnchoredAncestor", () => {
  it("ignores ordinary in-flow content", () => {
    expect(hasViewportAnchoredAncestor(["static", "relative"])).toBe(false);
  });

  it("detects fixed or sticky chrome around a control", () => {
    expect(hasViewportAnchoredAncestor(["static", "fixed"])).toBe(true);
    expect(hasViewportAnchoredAncestor(["sticky", "static"])).toBe(true);
  });
});

describe("shouldConsiderLauncherObstacle", () => {
  it("keeps visible form controls clear even in normal page flow", () => {
    expect(shouldConsiderLauncherObstacle("input", false, ["static"])).toBe(true);
    expect(shouldConsiderLauncherObstacle("TEXTAREA", true, ["static"])).toBe(true);
    expect(shouldConsiderLauncherObstacle("button", true, ["static"])).toBe(true);
  });

  it("ignores ordinary in-content actions but still considers anchored chrome", () => {
    expect(shouldConsiderLauncherObstacle("a", false, ["static", "relative"])).toBe(false);
    expect(shouldConsiderLauncherObstacle("button", false, ["static"])).toBe(false);
    expect(shouldConsiderLauncherObstacle("a", false, ["static", "fixed"])).toBe(true);
  });
});

describe("launcherBottomLift", () => {
  it("lifts the launcher clear of an overlapping page control", () => {
    expect(
      launcherBottomLift(
        { top: 772, right: 374, bottom: 820, left: 326 },
        [{ top: 790, right: 337, bottom: 834, left: 53 }],
      ),
    ).toBe(42);
  });

  it("moves past adjacent controls instead of covering the previous one", () => {
    expect(
      launcherBottomLift(
        { top: 772, right: 374, bottom: 828, left: 318 },
        [
          { top: 765, right: 337, bottom: 836, left: 53 },
          { top: 680, right: 337, bottom: 750, left: 53 },
        ],
      ),
    ).toBe(160);
  });

  it("does not move the launcher when controls do not overlap it", () => {
    expect(
      launcherBottomLift(
        { top: 772, right: 374, bottom: 820, left: 326 },
        [
          { top: 720, right: 337, bottom: 766, left: 53 },
          { top: 790, right: 312, bottom: 834, left: 53 },
        ],
      ),
    ).toBe(0);
  });

  it("uses the highest overlapping control and keeps a clear gap", () => {
    expect(
      launcherBottomLift(
        { top: 772, right: 374, bottom: 820, left: 326 },
        [
          { top: 790, right: 337, bottom: 834, left: 53 },
          { top: 760, right: 350, bottom: 800, left: 40 },
        ],
      ),
    ).toBe(72);
  });
});
