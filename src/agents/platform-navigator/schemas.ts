import { z } from "zod";

export const NavigatorFeatureSchema = z.enum(["navigate", "feature-info", "account-info"]);
export type NavigatorFeature = z.infer<typeof NavigatorFeatureSchema>;

export const NavigatorQuerySchema = z.object({
  question: z.string().trim().min(1).max(1000),
  product: z.enum(["skillpassport", "lte"]),
}).strict();

export type NavigatorQuery = z.infer<typeof NavigatorQuerySchema>;

export const NavigatorAnswerSchema = z.object({
  answer: z.string().min(1).max(3000),
  sources: z.array(z.string().min(1).max(280)).max(5),
  policyVersion: z.string().min(1).max(32),
}).strict();

export type NavigatorAnswer = z.infer<typeof NavigatorAnswerSchema>;
