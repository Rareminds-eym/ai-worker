import { describe, expect, it } from "vitest";
import { WorkerError } from "../src/gateway/errors.js";
import { getFeaturePolicy } from "../src/agents/platform-navigator/manifest.js";
import { runNavigatorFeature } from "../src/agents/platform-navigator/index.js";
import { searchDocs } from "../src/agents/platform-navigator/docsSearch.js";
import { getAccountView } from "../src/agents/platform-navigator/account.js";

const query = { question: "Where do I see my progress?", product: "skillpassport" as const };

describe("platform-navigator manifest", () => {
  it("denies all three features while dormant and rejects unknown ones", () => {
    for (const feature of ["navigate", "feature-info", "account-info"]) {
      try {
        getFeaturePolicy(feature);
        expect.unreachable(feature);
      } catch (err) {
        expect((err as WorkerError).code).toBe("FEATURE_ACCESS_DENIED");
      }
    }
    expect(() => getFeaturePolicy("admin")).toThrowError(WorkerError);
  });
});

describe("navigator dependency gates", () => {
  it("docsSearch validates input, then reports the missing knowledge base (never invented answers)", async () => {
    await expect(searchDocs({ question: "" })).rejects.toThrowError(WorkerError);
    try {
      await searchDocs(query);
      expect.unreachable();
    } catch (err) {
      expect((err as WorkerError).code).toBe("DEPENDENCY_UNAVAILABLE");
      expect((err as Error).message).toContain("knowledge base");
    }
  });

  it("getAccountView validates input, then reports the missing projection (never granted access)", async () => {
    await expect(getAccountView({})).rejects.toThrowError(WorkerError);
    try {
      await getAccountView(query);
      expect.unreachable();
    } catch (err) {
      expect((err as WorkerError).code).toBe("DEPENDENCY_UNAVAILABLE");
      expect((err as Error).message).toContain("projection");
    }
  });

  it("the dispatcher routes known features and rejects unknown ones", async () => {
    await expect(runNavigatorFeature("navigate", query)).rejects.toMatchObject({ code: "DEPENDENCY_UNAVAILABLE" });
    await expect(runNavigatorFeature("account-info", query)).rejects.toMatchObject({ code: "DEPENDENCY_UNAVAILABLE" });
    try {
      runNavigatorFeature("shutdown", query);
      expect.unreachable();
    } catch (err) {
      expect((err as WorkerError).code).toBe("INVALID_INPUT");
    }
  });
});
