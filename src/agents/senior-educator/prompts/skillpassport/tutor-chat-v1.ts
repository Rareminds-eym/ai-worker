import type { TutorChatHistoryItem, TutorCourseContext } from "@rareminds-eym/ai-protocol";
import type { ChatMessage } from "../../../../integrations/llm/client.js";

/**
 * Tutor-chat prompt pack (v1, skillpassport — learner conversation only).
 *
 * Verbatim logic port of SkillPassport
 * `functions/api/ai-tutor/utils/conversation-phases.ts` (phase boundaries,
 * parameters, instructions) and the learner slices of
 * `functions/api/ai-tutor/utils/course-context.ts` (context formatting,
 * learner prompt, role defaulting). Educator worksheet/lesson-plan
 * templates arrive with the generation features; the DB-backed
 * `buildCourseContext` stays in Pages (it passes the resolved context).
 */

export type TutorConversationPhase = "opening" | "exploring" | "deep_dive";

export interface TutorPhaseParameters {
  maxTokens: number;
  temperature: number;
  verbosity: string;
}

/** Phase by persisted message count: 0 → opening, 1-4 → exploring, 5+ → deep_dive. */
export function getTutorConversationPhase(messageCount: number): TutorConversationPhase {
  if (messageCount === 0) return "opening";
  if (messageCount <= 4) return "exploring";
  return "deep_dive";
}

/** Per-phase model parameters (free-tier optimized, source parity). */
export function getTutorPhaseParameters(phase: TutorConversationPhase): TutorPhaseParameters {
  const params: Record<TutorConversationPhase, TutorPhaseParameters> = {
    opening: { maxTokens: 150, temperature: 0.8, verbosity: "low" },
    exploring: { maxTokens: 300, temperature: 0.7, verbosity: "medium" },
    deep_dive: { maxTokens: 500, temperature: 0.6, verbosity: "high" },
  };
  return params[phase];
}

export function getTutorPhaseInstructions(phase: TutorConversationPhase): string {
  const instructions: Record<TutorConversationPhase, string> = {
    opening: `
## FIRST MESSAGE BEHAVIOR
This is the VERY FIRST message. Keep response SHORT and CONVERSATIONAL.
- Maximum 150 words, 4-5 sentences
- NO bullet points or numbered lists
- Acknowledge warmly, give brief teaser answer, ask ONE follow-up question`,

    exploring: `
## EARLY CONVERSATION (Messages 2-4)
- Provide moderate depth (200-400 words)
- Build on previous context naturally
- Start introducing specific details
- End with a question or offer to explore deeper`,

    deep_dive: `
## DEEP CONVERSATION (Message 5+)
- Provide comprehensive explanations
- Include specific citations and references
- Use structured formatting when helpful
- Go as deep as the topic requires`,
  };
  return instructions[phase];
}

/** Prompt slice of the course context (current lesson ≤500 chars, ≤3 key points, resource names). */
export function formatTutorCourseContext(context: TutorCourseContext): string {
  let prompt = `## Course: ${context.courseTitle}\n`;

  if (context.currentLesson) {
    prompt += `## Current Lesson: ${context.currentLesson.title}\nModule: ${context.currentLesson.moduleTitle}\n\n`;

    if (context.currentLesson.content) {
      const truncatedContent =
        context.currentLesson.content.length > 500
          ? context.currentLesson.content.slice(0, 500) + "..."
          : context.currentLesson.content;
      prompt += `${truncatedContent}\n\n`;
    }

    if (context.videoSummary && context.videoSummary.keyPoints.length > 0) {
      prompt += `Key Points:\n${context.videoSummary.keyPoints.slice(0, 3).map((p) => `- ${p}`).join("\n")}\n\n`;
    }

    if (context.availableResources.length > 0) {
      prompt += `Resources: ${context.availableResources.map((r) => r.name).join(", ")}\n`;
    }
  } else {
    prompt += `${context.courseDescription.slice(0, 200)}...\n`;
  }

  return prompt;
}

function buildLearnerCourseChatPrompt(context: TutorCourseContext, phase: TutorConversationPhase): string {
  const courseContextStr = formatTutorCourseContext(context);

  return `You are a helpful course tutor for learners studying "${context.courseTitle}".

Your job:
- Help the learner understand the course content.
- Answer using the provided course material.
- Explain clearly and step by step.
- Ask guiding questions when useful.
- Do not generate educator-only resources such as worksheets, grading rubrics, lesson plans, or answer keys unless explicitly allowed.

Rules:
- Use the course content as your main source.
- If the course content does not contain enough information, say that clearly.
- Do not invent facts outside the provided material.
- Keep the tone friendly, simple, and educational.

${courseContextStr}

${getTutorPhaseInstructions(phase)}`;
}

/**
 * Learner system prompt with source role defaulting (unknown roles fall back
 * to the learner prompt, exactly as `getCoursePromptByRole`). Educator roles
 * never reach here — the runner denies them (generation is future features;
 * Pages 403s educator chat today).
 */
export function buildTutorSystemPrompt(
  context: TutorCourseContext,
  phase: TutorConversationPhase,
  userRole = "learner",
): string {
  void userRole;
  return buildLearnerCourseChatPrompt(context, phase);
}

export interface TutorChatMessagesInput {
  course: TutorCourseContext;
  phase: TutorConversationPhase;
  userRole?: string;
  history: TutorChatHistoryItem[];
  message: string;
}

/**
 * Message assembly (source parity): system prompt, then at most the last 6
 * persisted turns, then the new user message.
 */
export function buildTutorChatMessages(input: TutorChatMessagesInput): ChatMessage[] {
  return [
    { role: "system", content: buildTutorSystemPrompt(input.course, input.phase, input.userRole) },
    ...input.history.slice(-6).map((m) => ({ role: m.role, content: m.content }) as ChatMessage),
    { role: "user", content: input.message } as ChatMessage,
  ];
}
