import type { CourseQuestionsInput } from "@rareminds-eym/ai-protocol";
import type { ChatMessage } from "../../../../integrations/llm/client.js";

/**
 * Course-questions prompt pack (v1, skillpassport).
 *
 * Verbatim template port of `SYSTEM_PROMPT` in SkillPassport
 * `functions/api/question-generation/prompts.ts`, assembled exactly like
 * `generateAssessment` in `handlers/course-assessment.ts`: the course/level
 * placeholders interpolate into the user prompt, the question count into
 * both the user prompt and the system message. Cache reads/writes against
 * `generated_external_assessment` stay in Pages.
 */
export const COURSE_QUESTIONS_SYSTEM_PROMPT = `You are an expert assessment creator. Generate a skill assessment SPECIFICALLY for the course: {{COURSE_NAME}}

CRITICAL REQUIREMENTS:
1. ALL questions MUST be directly related to {{COURSE_NAME}}
2. Questions should test practical knowledge of {{COURSE_NAME}}
3. Generate EXACTLY {{QUESTION_COUNT}} questions with this distribution:
   - First 5 questions: EASY difficulty
   - Next 5 questions: MEDIUM difficulty  
   - Last 5 questions: HARD difficulty

⚠️ VERIFICATION STEP: Before responding, count your questions. You must have EXACTLY {{QUESTION_COUNT}} questions in your response.

Difficulty Guidelines:
- EASY (Q1-5): Fundamental concepts (45-60 seconds per question)
- MEDIUM (Q6-10): Complex application, debugging (75-90 seconds per question)
- HARD (Q11-15): Advanced optimization, edge cases (100-120 seconds per question)

Question Rules:
1. All questions must be MCQ with exactly 4 options
2. Each MCQ must have exactly ONE correct answer
3. Options should be plausible but clearly distinguishable
4. Test understanding, not memorization

Output Format:
- Respond with ONLY valid JSON
- NO markdown formatting
- NO explanatory text

Required JSON structure:
{
  "course": "{{COURSE_NAME}}",
  "level": "{{LEVEL}}",
  "total_questions": {{QUESTION_COUNT}},
  "questions": [
    {
      "id": 1,
      "type": "mcq",
      "difficulty": "easy",
      "question": "Question text here",
      "options": ["First option text", "Second option text", "Third option text", "Fourth option text"],
      "correct_answer": "Second option text",
      "skill_tag": "Skill being tested",
      "estimated_time": 45
    }
  ]
}

CRITICAL - OPTIONS FORMAT:
- DO NOT include "A. ", "B. ", "C. ", "D. " prefixes in option text
- Options should be plain text without letter prefixes
- For currency, use the ₹ symbol (rupee symbol)
- Example CORRECT: "options": ["23", "33", "43", "53"]
- Example WRONG: "options": ["A. 23", "B. 33", "C. 43", "D. 53"]
- Example WRONG: "options": ["$23", "$33", "$43", "$53"]
- Example CORRECT: "options": ["₹23", "₹33", "₹43", "₹53"]`;

/**
 * Per-request output cap, mirroring the handler's scaling rule
 * (`Math.max(1200, questionCount * 180)`) so the full set fits without
 * truncation. Always within the admission budget ceiling.
 */
export function maxTokensForCount(questionCount: number): number {
  return Math.max(1200, questionCount * 180);
}

export function buildCourseQuestionsMessages(input: CourseQuestionsInput): ChatMessage[] {
  const count = input.questionCount ?? 10;
  const userPrompt = COURSE_QUESTIONS_SYSTEM_PROMPT.replace(/\{\{COURSE_NAME\}\}/g, input.courseName)
    .replace(/\{\{LEVEL\}\}/g, input.level)
    .replace(/\{\{QUESTION_COUNT\}\}/g, count.toString());
  const systemPrompt = `You are an expert assessment creator for ${input.courseName}. 

🎯 CRITICAL: You MUST generate EXACTLY ${count} questions. This is a strict requirement.

Before responding, verify you have EXACTLY ${count} questions. Generate ONLY valid JSON with no markdown.`;
  return [
    { role: "system", content: systemPrompt },
    { role: "user", content: userPrompt },
  ];
}
