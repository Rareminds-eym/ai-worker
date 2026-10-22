import { z } from "zod";

/** Single delegated task inside a validated plan. */
export const PlannedTaskSchema = z
  .object({
    id: z.string().min(1).max(128),
    agentId: z.string().min(1).max(128),
    feature: z.string().min(1).max(128),
    input: z.unknown(),
    dependsOn: z.array(z.string().min(1).max(128)).max(8).default([]),
  })
  .strict();

export type PlannedTask = z.infer<typeof PlannedTaskSchema>;

/**
 * Bounded planner outcome: delegate work, ask for clarification, or declare
 * the request unsupported. Never executable code, tools, SQL or new agents.
 */
export const PlanSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("delegate"),
      tasks: z.array(PlannedTaskSchema).min(1).max(4),
      synthesis: z.enum(["single", "combine"]).default("single"),
    })
    .strict(),
  z.object({ kind: z.literal("clarify"), question: z.string().min(1).max(2048) }).strict(),
  z.object({ kind: z.literal("unsupported"), reason: z.string().min(1).max(1024) }).strict(),
]);

export type Plan = z.infer<typeof PlanSchema>;
