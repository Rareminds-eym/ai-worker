import type { KnowledgeQuestionsInput } from "@rareminds-eym/ai-protocol";
import type { ChatMessage } from "../../../../integrations/llm/client.js";

/**
 * Knowledge-questions prompt pack (v1, skillpassport).
 *
 * Verbatim port of the inline prompts in SkillPassport
 * `functions/api/question-generation/handlers/career-knowledge.ts`
 * (`generateKnowledgeQuestions`). The exported `KNOWLEDGE_PROMPT` in
 * `prompts.ts` is not used by that handler and is not ported. The
 * canonical-set pre-check, UUID stamping and `get_or_create_shared_questions`
 * RPC stay in Pages.
 */

/** The handler forces the requested count to 20 server-side. */
export const KNOWLEDGE_QUESTION_COUNT = 20;

/** `isCollegeLearner || gradeLevel === 'higher_secondary'` (source verbatim). */
export function usesDynamicTopics(input: KnowledgeQuestionsInput): boolean {
  return input.isCollegeLearner || input.gradeLevel === "higher_secondary";
}

/**
 * Batch plan mirror: a single 20-question batch for dynamic topics
 * (`useSingleBatch = usesDynamicTopics && questionCount <= 20`, always true
 * at the forced count), otherwise two 10-question batches with the remainder
 * on the last batch.
 */
export function knowledgeBatchPlan(input: KnowledgeQuestionsInput): number[] {
  if (usesDynamicTopics(input)) return [KNOWLEDGE_QUESTION_COUNT];
  const count = Math.floor(KNOWLEDGE_QUESTION_COUNT / 2);
  return [count, KNOWLEDGE_QUESTION_COUNT - count];
}

function learnerLevel(gradeLevel: string): string {
  return gradeLevel === "higher_secondary" ? "11th-12th grade" : "college/university";
}

function marketDemandBlock(streamName: string, gradeLevel: string, currentYear: number): string {
  // College-only block (higher_secondary keeps the original prompt unchanged).
  if (gradeLevel === "higher_secondary") return "";
  return `
🔥 MARKET RELEVANCE (MANDATORY): Around 40% of the questions MUST cover CURRENT (${currentYear}) industry-relevant and emerging topics that are taught in modern ${streamName} curricula and demanded in today's job market. Examples: for computing/IT programs include AI/ML fundamentals, data science, cloud computing, cybersecurity; for business programs include digital marketing, analytics, fintech; for other streams include the equivalent modern developments of that field. The remaining ~60% should test core fundamentals of ${streamName}.
`;
}

export function buildKnowledgeBatchMessages(
  input: KnowledgeQuestionsInput,
  batchTotal: number,
  currentYear: number = new Date().getFullYear(),
): ChatMessage[] {
  const level = learnerLevel(input.gradeLevel);
  let prompt: string;
  if (usesDynamicTopics(input) && !input.topics) {
    prompt = `🎯 CRITICAL REQUIREMENT: You MUST generate EXACTLY ${batchTotal} questions. Count them before responding.
${marketDemandBlock(input.streamName, input.gradeLevel, currentYear)}

Generate EXACTLY ${batchTotal} multiple-choice knowledge questions for a ${level} learner studying ${input.streamName}.

⚠️ CRITICAL: ALL questions MUST be about ${input.streamName} - DO NOT generate questions about other subjects!
- If the stream is "Science (PCM)", generate questions about Physics, Chemistry, and Mathematics at ${level} level
- If the stream is "Science (PCB)", generate questions about Physics, Chemistry, and Biology at ${level} level
- If the stream is "Commerce", generate questions about Accounting, Business, Economics at ${level} level
- If the stream is "Arts with Economics", generate questions about Economics, Political Science, History, Sociology at ${level} level
- NEVER generate questions about subjects not related to ${input.streamName}

IMPORTANT: Analyze the stream/course name "${input.streamName}" and generate questions covering the core subjects and topics typically taught in this program at ${level}.

Requirements:
1. All questions must be MCQ with exactly 4 options
2. Each question must have exactly ONE correct answer
3. ALL 4 OPTIONS MUST BE UNIQUE - no duplicate answers allowed
4. The correct answer MUST be one of the 4 options provided
5. Difficulty distribution: 30% easy, 50% medium, 20% hard
6. Test practical understanding and application, not just memorization
7. Cover fundamental concepts, theories, and real-world applications relevant to ${input.streamName}
8. Questions should be appropriate for ${level} learners
9. VERIFY: For each question, ensure the correct answer actually appears in the options

⚠️ VERIFICATION STEP: Before responding, count your questions. You must have EXACTLY ${batchTotal} questions in your response.

Output Format - Respond with ONLY valid JSON (no markdown, no explanation):
{"questions":[{"id":1,"type":"mcq","difficulty":"easy","question":"Question text","options":["A","B","C","D"],"correct_answer":"A","skill_tag":"topic"}]}

REMINDER: Generate EXACTLY ${batchTotal} questions about ${input.streamName}. No more, no less.`;
  } else {
    prompt = `🎯 CRITICAL REQUIREMENT: You MUST generate EXACTLY ${batchTotal} questions. Count them before responding.

Generate EXACTLY ${batchTotal} multiple-choice questions about ${input.streamName}.

Requirements:
1. All questions must be MCQ with exactly 4 options
2. Each question must have exactly ONE correct answer
3. ALL 4 OPTIONS MUST BE UNIQUE - no duplicate answers allowed
4. Difficulty distribution: 30% easy, 50% medium, 20% hard
5. Test practical understanding, not memorization

⚠️ VERIFICATION STEP: Before responding, count your questions. You must have EXACTLY ${batchTotal} questions in your response.

Output Format - Respond with ONLY valid JSON (no markdown, no explanation):
{"questions":[{"id":1,"type":"mcq","difficulty":"easy","question":"Question text","options":["A","B","C","D"],"correct_answer":"A","skill_tag":"topic"}]}

REMINDER: Generate EXACTLY ${batchTotal} questions. No more, no less.`;
  }
  const systemPrompt = usesDynamicTopics(input)
    ? `You are an expert educational assessment creator for ${input.gradeLevel === "higher_secondary" ? "11th-12th grade" : "college/university"} learners. 

🎯 CRITICAL: You MUST generate EXACTLY ${batchTotal} knowledge-based questions. This is a strict requirement.

Analyze the stream/course name and generate questions covering core topics of that program. 

Before responding, verify you have EXACTLY ${batchTotal} questions. Generate ONLY valid JSON with no markdown.`
    : `You are an expert educational assessment creator. 

🎯 CRITICAL: You MUST generate EXACTLY ${batchTotal} knowledge-based questions about ${input.streamName}. This is a strict requirement.

Before responding, verify you have EXACTLY ${batchTotal} questions. Generate ONLY valid JSON with no markdown.`;
  return [
    { role: "system", content: systemPrompt },
    { role: "user", content: prompt },
  ];
}

export function buildKnowledgeRefillMessages(
  input: KnowledgeQuestionsInput,
  requestAmount: number,
): ChatMessage[] {
  const level = learnerLevel(input.gradeLevel);
  const prompt =
    usesDynamicTopics(input) && !input.topics
      ? `🎯 CRITICAL: Generate EXACTLY ${requestAmount} additional multiple-choice knowledge questions for a ${level} learner studying ${input.streamName}.

⚠️ ALL questions MUST be about ${input.streamName} - DO NOT generate questions about other subjects!
⚠️ DO NOT use image references like "shown below", "given figure", "refer to the diagram"
⚠️ ALL 4 OPTIONS MUST BE UNIQUE - no duplicate answers allowed

Requirements:
1. All questions must be MCQ with exactly 4 unique options
2. Each question must have exactly ONE correct answer
3. Difficulty distribution: 30% easy, 50% medium, 20% hard
4. Test practical understanding and application
5. Questions should be appropriate for ${level} learners

Output Format - Respond with ONLY valid JSON (no markdown):
{"questions":[{"id":1,"type":"mcq","difficulty":"easy","question":"Question text","options":["A","B","C","D"],"correct_answer":"A","skill_tag":"topic"}]}

Generate EXACTLY ${requestAmount} questions.`
      : `🎯 CRITICAL: Generate EXACTLY ${requestAmount} additional multiple-choice questions about ${input.streamName}.

⚠️ DO NOT use image references
⚠️ ALL 4 OPTIONS MUST BE UNIQUE

Requirements:
1. All questions must be MCQ with exactly 4 unique options
2. Each question must have exactly ONE correct answer
3. Difficulty distribution: 30% easy, 50% medium, 20% hard

Output Format - Respond with ONLY valid JSON (no markdown):
{"questions":[{"id":1,"type":"mcq","difficulty":"easy","question":"Question text","options":["A","B","C","D"],"correct_answer":"A","skill_tag":"topic"}]}

Generate EXACTLY ${requestAmount} questions.`;
  const systemPrompt = `You are an expert educational assessment creator. 

🎯 CRITICAL: Generate ${requestAmount} HIGH-QUALITY questions with NO duplicates, NO image references, and VALID unique options.
Generate ONLY valid JSON with no markdown.`;
  return [
    { role: "system", content: systemPrompt },
    { role: "user", content: prompt },
  ];
}
