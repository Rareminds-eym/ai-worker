import {describe, it, expect} from "vitest";
import {normalizeBindingError, isRetryable} from "@/integrations/llm/retryPolicy.js";

describe("Workers AI binding error classification", () => {
  it.each(["named", "prefixed"])("classifies %s upstream errors", (shape) => {
    const error = new Error(shape === "prefixed" ? "InferenceUpstreamError: internal error" : "internal error");
    if (shape === "named") error.name = "InferenceUpstreamError";
    const normalized = normalizeBindingError(error);
    expect(normalized).toMatchObject({code: "DEPENDENCY_UNAVAILABLE", message: "Cloudflare AI inference is temporarily unavailable. Please retry shortly."});
    expect(isRetryable(normalized)).toBe(true);
  });
  it("preserves unrelated errors", () => {
    const error = new Error("invalid credentials");
    expect(normalizeBindingError(error)).toBe(error);
    expect(isRetryable(error)).toBe(false);
  });
});
