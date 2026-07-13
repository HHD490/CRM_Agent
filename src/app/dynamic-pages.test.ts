import { describe, expect, it } from "vitest";

import { dynamic as opportunitiesDynamic } from "./opportunities/page";
import { dynamic as syncDynamic } from "./sync/page";

describe("persisted-data pages", () => {
  it("always render from the current canonical database instead of build-time snapshots", () => {
    expect(opportunitiesDynamic).toBe("force-dynamic");
    expect(syncDynamic).toBe("force-dynamic");
  });
});
