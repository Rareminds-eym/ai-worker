import { z } from "zod";

export const GrowthFeatureSchema = z.enum(["mentor", "motivate", "barriers", "solve", "life-skills"]);
export type GrowthFeature = z.infer<typeof GrowthFeatureSchema>;

export const GrowthInputSchema = z.object({
  topic: z.string().trim().min(1).max(500),
  context: z.string().trim().max(2000).optional(),
}).strict();

export type GrowthInput = z.infer<typeof GrowthInputSchema>;

export const GrowthOutputSchema = z.object({
  summary: z.string().min(1).max(4000),
  nextActions: z.array(z.string().min(1).max(280)).min(1).max(5),
  furtherReading: z.array(z.string().min(1).max(280)).max(5),
}).strict();

export type GrowthOutput = z.infer<typeof GrowthOutputSchema>;
