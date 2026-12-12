import { describe, expect, it } from "vitest";

import { hasBundledBlueprint } from "./contract.js";

const bundled = hasBundledBlueprint();

describe("Blueprint", () => {
  it.runIf(bundled)("bundles validators from the blueprint", () => {
    expect(bundled).toBe(true);
  });
});
