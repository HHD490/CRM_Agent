import { describe, expect, it } from "vitest";

import { isPopulatedFieldValue } from "./field-values";

describe("isPopulatedFieldValue", () => {
  it.each([
    [null, false],
    [undefined, false],
    ["", false],
    ["   ", false],
    [[], false],
    [["", "  "], false],
    [{}, false],
    [{ nested: null }, false],
    [{ nested: { value: " " } }, false],
    [" value ", true],
    [[null, "value"], true],
    [{ nested: { value: 0 } }, true],
    [0, true],
    [false, true],
  ])("classifies %j recursively", (value, expected) => {
    expect(isPopulatedFieldValue(value)).toBe(expected);
  });
});
