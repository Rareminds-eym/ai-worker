import { describe, expect, it, vi } from "vitest";
import { ContextBundleSchema } from "@rareminds-eym/ai-protocol";
import { adapterFor, loadEvidence } from "../src/adapters/registry.js";
import {
  SkillPassportEvidenceAdapter,
  resolveEvidenceOrigin,
} from "../src/adapters/skillpassport/evidence.js";
import { REQUEST_HASH_HEADER, SIGNATURE_HEADER } from "../src/adapters/signing.js";
import type { Env } from "../src/env.js";

const SECRET = 'test-evidence-secret-that-is-long-enough-32';
const ORIGIN = "http://127.0.0.1:8788";

const env = {
  EVIDENCE_SHARED_SECRET: SECRET,
  SKILLPASSPORT_URL: ORIGIN,
} as unknown as Env;

const bundle = {
  evidence: [
    {
      kind: "learner.skills",
      reference: "skill:s-1",
      text: "Python (technical skill, level 4, verified)",
      source: "skillpassport:skills",
      gatheredAt: "2026-10-21T12:00:00.000Z",
    },
  ],
  sources: ["skillpassport:skills"],
  missing: [],
  stale: [],
  invalid: [],
  gatheredAt: "2026-10-21T12:00:00.000Z",
};

const request = {
  product: "skillpassport",
  actorId: "11111111-1111-4111-8111-111111111111",
  task: "careerTalentStrategist.chat",
  kinds: ["learner.skills" as const],
  resources: [],
  requestId: "r-1",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("evidence adapter registry", () => {
  it("resolves exactly one adapter for a verified product", () => {
    expect(adapterFor(env, "skillpassport")).toBeInstanceOf(SkillPassportEvidenceAdapter);
  });

  it("has no adapter for an unknown product and never falls back", async () => {
    expect(adapterFor(env, "lte")).toBeNull();
    const outcome = await loadEvidence(env, { ...request, product: "lte" });
    expect(outcome.kind).toBe("unavailable");
    if (outcome.kind === "unavailable") {
      expect(outcome.reason).toContain("lte");
    }
  });
});

describe("evidence origin resolution", () => {
  it("uses configuration only and rejects unusable origins", () => {
    expect(resolveEvidenceOrigin(env)).toBe(ORIGIN);
    expect(resolveEvidenceOrigin({} as Env)).toBeNull();
    expect(resolveEvidenceOrigin({ SKILLPASSPORT_URL: "not a url" } as Env)).toBeNull();
    expect(resolveEvidenceOrigin({ SKILLPASSPORT_URL: "file:///etc/passwd" } as Env)).toBeNull();
  });

  it("allows plain HTTP only for loopback and requires TLS elsewhere", () => {
    for (const loopback of ["http://localhost:8788", "http://127.0.0.1:8788", "http://[::1]:8788"]) {
      expect(resolveEvidenceOrigin({ SKILLPASSPORT_URL: loopback } as Env)).not.toBeNull();
    }
    // A signed request must not leave the host in cleartext.
    expect(resolveEvidenceOrigin({ SKILLPASSPORT_URL: "http://example.com" } as Env)).toBeNull();
    expect(resolveEvidenceOrigin({ SKILLPASSPORT_URL: "https://example.com" } as Env)).toBe(
      "https://example.com",
    );
  });
});

describe("SkillPassport evidence adapter", () => {
  it('retries a transient read once with a fresh signed nonce inside the root budget', async () => {
    const bodies: any[] = [];
    const fetchImpl = vi.fn(async (_url: unknown, init: any) => {
      bodies.push(JSON.parse(init.body));
      return bodies.length === 1 ? new Response('', { status: 503 }) : jsonResponse({ success: true, data: bundle });
    });
    const result = await new SkillPassportEvidenceAdapter(env, { fetchImpl: fetchImpl as never }).loadEvidence({ ...request, remainingMs: 1000 });
    expect(result.kind).toBe('ok');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(bodies[0].nonce).not.toBe(bodies[1].nonce);
    expect(bodies[0].actorId).toBe(bodies[1].actorId);
  });
  it('never starts a read with no root time remaining and never retries denial', async () => {
    const fetchImpl = vi.fn(async () => new Response('', { status: 403 }));
    const adapter = new SkillPassportEvidenceAdapter(env, { fetchImpl });
    expect((await adapter.loadEvidence({ ...request, remainingMs: 0 })).kind).toBe('unavailable');
    expect(fetchImpl).not.toHaveBeenCalled();
    expect((await adapter.loadEvidence(request)).kind).toBe('forbidden');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
  it('caps transient failures at two attempts', async () => {
    const fetchImpl = vi.fn(async () => new Response('', { status: 503 }));
    expect((await new SkillPassportEvidenceAdapter(env, { fetchImpl }).loadEvidence(request)).kind).toBe('unavailable');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("signs the request and validates the response against the shared contract", async () => {
    const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toBe(`${ORIGIN}/api/internal/evidence`);
      expect(init.method).toBe("POST");
      const headers = init.headers as Record<string, string>;
      expect(headers[SIGNATURE_HEADER]).toMatch(/^v1=[0-9a-f]{64}$/);
      expect(headers[REQUEST_HASH_HEADER]).toMatch(/^[0-9a-f]{64}$/);
      const body = JSON.parse(init.body as string) as Record<string, unknown>;
      expect(body.audience).toBe("skillpassport.evidence");
      expect(body.product).toBe("skillpassport");
      expect(body.actorId).toBe(request.actorId);
      expect(body.kinds).toEqual(["learner.skills"]);
      return jsonResponse({ success: true, data: bundle });
    }) as unknown as typeof fetch;

    const outcome = await new SkillPassportEvidenceAdapter(env, { fetchImpl }).loadEvidence(request);
    expect(outcome.kind).toBe("ok");
    if (outcome.kind === "ok") {
      expect(ContextBundleSchema.safeParse(outcome.bundle).success).toBe(true);
    }
  });

  it("reports absent kinds distinctly from a failure", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ success: true, data: { ...bundle, missing: ["assessment.summary"] } }),
    ) as unknown as typeof fetch;
    const outcome = await new SkillPassportEvidenceAdapter(env, { fetchImpl }).loadEvidence(request);
    expect(outcome.kind).toBe("absent");
  });

  it("reports a refusal as forbidden", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ success: false, error: { code: 'FORBIDDEN', message: 'x' } }, 403),
    ) as unknown as typeof fetch;
    const outcome = await new SkillPassportEvidenceAdapter(env, { fetchImpl }).loadEvidence(request);
    expect(outcome.kind).toBe("forbidden");
  });

  it("reports an authentication rejection as forbidden, not as malformed", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ success: false }, 401)) as unknown as typeof fetch;
    const outcome = await new SkillPassportEvidenceAdapter(env, { fetchImpl }).loadEvidence(request);
    expect(outcome.kind).toBe("forbidden");
  });

  it("reports a broken contract as malformed", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ success: true, data: { evidence: [{ kind: "x" }], sources: [] } }),
    ) as unknown as typeof fetch;
    const outcome = await new SkillPassportEvidenceAdapter(env, { fetchImpl }).loadEvidence(request);
    expect(outcome.kind).toBe("malformed");
  });

  it("reports a non-JSON body as malformed", async () => {
    const fetchImpl = vi.fn(
      async () => new Response("<html>not json</html>", { status: 200 }),
    ) as unknown as typeof fetch;
    const outcome = await new SkillPassportEvidenceAdapter(env, { fetchImpl }).loadEvidence(request);
    expect(outcome.kind).toBe("malformed");
  });

  it("reports an unreachable or erroring dependency as unavailable", async () => {
    const failing = vi.fn(async () => {
      throw new Error("connection refused");
    }) as unknown as typeof fetch;
    const outcome = await new SkillPassportEvidenceAdapter(env, { fetchImpl: failing }).loadEvidence(request);
    expect(outcome.kind).toBe("unavailable");

    const erroring = vi.fn(async () => jsonResponse({}, 503)) as unknown as typeof fetch;
    const second = await new SkillPassportEvidenceAdapter(env, { fetchImpl: erroring }).loadEvidence(request);
    expect(second.kind).toBe("unavailable");
  });

  it("does not follow a redirect", async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 302 })) as unknown as typeof fetch;
    const outcome = await new SkillPassportEvidenceAdapter(env, { fetchImpl }).loadEvidence(request);
    expect(outcome.kind).toBe("unavailable");
    if (outcome.kind === "unavailable") {
      expect(outcome.reason).toContain("redirected");
    }
  });

  it("rejects an oversized response", async () => {
    const huge = JSON.stringify({ success: true, data: { ...bundle, evidence: [] } }) + "x".repeat(70 * 1024);
    const fetchImpl = vi.fn(async () => new Response(huge, { status: 200 })) as unknown as typeof fetch;
    const outcome = await new SkillPassportEvidenceAdapter(env, { fetchImpl }).loadEvidence(request);
    expect(outcome.kind).toBe("malformed");
  });

  it("rejects a bundle that fits the transport but not the canonical budget", async () => {
    const items = Array.from({ length: 8 }, (_, index) => ({
      kind: "learner.skills",
      reference: `skill:s-${index}`,
      text: "x".repeat(3950),
      source: "skillpassport:skills",
      gatheredAt: "2026-10-21T12:00:00.000Z",
    }));
    const payload = JSON.stringify({ success: true, data: { ...bundle, evidence: items } });
    // Under the transport cap, over CONTEXT_MAX_BYTES: this body must be
    // refused for what it contains, not for how big it is on the wire.
    expect(new TextEncoder().encode(payload).byteLength).toBeLessThan(32 * 1024 + 4096);
    expect(new TextEncoder().encode(JSON.stringify({ ...bundle, evidence: items })).byteLength).toBeGreaterThan(
      32 * 1024,
    );

    const fetchImpl = vi.fn(async () => new Response(payload, { status: 200 })) as unknown as typeof fetch;
    const outcome = await new SkillPassportEvidenceAdapter(env, { fetchImpl }).loadEvidence(request);
    expect(outcome.kind).toBe("malformed");
    if (outcome.kind === "malformed") {
      expect(outcome.reason).toContain("exceeds");
    }
  });

  it("times out while reading a slow-drip body", async () => {
    const slow = vi.fn(async (_url: string, init: RequestInit) => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          init.signal?.addEventListener("abort", () => controller.error(new Error("aborted")));
        },
      });
      return new Response(stream, { status: 200 });
    }) as unknown as typeof fetch;
    const outcome = await new SkillPassportEvidenceAdapter(env, {
      fetchImpl: slow,
      timeoutMs: 20,
    }).loadEvidence(request);
    expect(outcome.kind).toBe("unavailable");
    if (outcome.kind === "unavailable") {
      expect(outcome.reason).toContain("timed out");
    }
  });

  it("fails closed when the worker is not configured", async () => {
    const outcome = await new SkillPassportEvidenceAdapter({} as Env).loadEvidence(request);
    expect(outcome.kind).toBe("unavailable");
  });

  it("times out a hanging dependency", async () => {
    const hanging = vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    ) as unknown as typeof fetch;
    const outcome = await new SkillPassportEvidenceAdapter(env, {
      fetchImpl: hanging,
      timeoutMs: 20,
    }).loadEvidence(request);
    expect(outcome.kind).toBe("unavailable");
  });
});


it.each([{ success: true }, { success: true, data: null }, null, []])('returns malformed for incomplete envelope %j', async body => {
  const outcome = await new SkillPassportEvidenceAdapter(env, {
    fetchImpl: vi.fn(async () => jsonResponse(body)) as unknown as typeof fetch,
  }).loadEvidence(request);
  expect(outcome.kind).toBe('malformed');
});
