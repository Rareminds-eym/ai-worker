import type { AptitudeQuestionsInput } from "@rareminds-eym/ai-protocol";
import type { ChatMessage } from "../../../../integrations/llm/client.js";

/**
 * Aptitude-questions prompt pack (v1, skillpassport).
 *
 * Verbatim port of the generation assets in SkillPassport
 * `functions/api/question-generation/`: `SCHOOL_SUBJECT_PROMPT` and
 * `APTITUDE_PROMPT` from `prompts.ts`, the category tables and stream-id
 * resolution from `handlers/career-aptitude.ts`, and `STREAM_CONTEXTS` from
 * `stream-contexts.ts`. The canonical-set pre-check, UUID/metadata stamping
 * and `get_or_create_shared_questions` RPC stay in Pages.
 */

export interface AptitudeCategory {
  id: string;
  name: string;
  description: string;
  count: number;
}

/** Verbatim: matches UI expectations, 50 total. */
export const APTITUDE_CATEGORIES: AptitudeCategory[] = [
  { id: "verbal", name: "Verbal Reasoning", description: "Language comprehension, vocabulary, analogies", count: 8 },
  { id: "numerical", name: "Numerical Ability", description: "Mathematical reasoning, data interpretation", count: 20 },
  { id: "abstract", name: "Abstract / Logical Reasoning", description: "Pattern recognition, deductive reasoning, sequences", count: 9 },
  { id: "spatial", name: "Spatial / Mechanical Reasoning", description: "Visual-spatial relationships, gears, rotation", count: 8 },
  { id: "clerical", name: "Clerical Speed & Accuracy", description: "String comparison, attention to detail - mark Same or Different", count: 5 },
];

/** Verbatim: after-10th school-subject table, 50 total. */
export const SCHOOL_SUBJECT_CATEGORIES: AptitudeCategory[] = [
  { id: "mathematics", name: "Mathematics", description: "Algebra, geometry, arithmetic, problem-solving - tests analytical and numerical skills", count: 10 },
  { id: "science", name: "Science (Physics, Chemistry, Biology)", description: "Scientific concepts, experiments, formulas, natural phenomena", count: 10 },
  { id: "english", name: "English Language", description: "Grammar, vocabulary, comprehension, communication skills", count: 10 },
  { id: "social_studies", name: "Social Studies (History, Geography, Civics)", description: "Historical events, geography, civics, current affairs, society", count: 10 },
  { id: "computer", name: "Computer & Logical Thinking", description: "Basic computer concepts, logical reasoning, problem-solving, digital literacy", count: 10 },
];

export interface StreamContext {
  name: string;
  context: string;
  clericalExample: string;
}

/** Verbatim port of `STREAM_CONTEXTS` (stream-contexts.ts). */
export const STREAM_CONTEXTS: Record<string, StreamContext> = {
  science_pcm: {
    name: "Science (PCM - Physics, Chemistry, Maths)",
    context: "Focus on ADVANCED mathematical reasoning (algebra, trigonometry, calculus concepts), physics problem-solving (mechanics, electricity, optics), chemical equations and reactions, engineering concepts, spatial reasoning, and quantitative analysis. Questions should be at 11th-12th grade JEE preparation level. NO biology questions - this is for engineering/technical streams. Difficulty: 30% medium, 50% hard, 20% very hard.",
    clericalExample: "PCM-892-ENG",
  },
  science_pcb: {
    name: "Science (PCB - Physics, Chemistry, Biology)",
    context: "Focus on biological systems (cell biology, genetics, human anatomy, physiology), medical terminology, organic chemistry in life sciences, physics applications in medicine, diagnostic reasoning, and healthcare scenarios. Questions should be at 11th-12th grade NEET preparation level. NO advanced mathematics beyond basic calculations - this is for medical/life sciences streams. Difficulty: 30% medium, 50% hard, 20% very hard.",
    clericalExample: "PCB-345-MED",
  },
  science_pcmb: {
    name: "Science (PCMB - All Sciences)",
    context: "Focus on comprehensive scientific reasoning covering physics, chemistry, mathematics, and biology. Balance questions across all four subjects for learners keeping both engineering and medical options open.",
    clericalExample: "PCMB-678-SCI",
  },
  science_pcms: {
    name: "Science (PCMS - Physics, Chemistry, Maths, Computer Science)",
    context: "Focus on mathematical reasoning, physics, chemistry, computational thinking, algorithmic logic, and programming concepts. NO biology questions - this is for engineering/IT streams.",
    clericalExample: "PCMS-567-IT",
  },
  science: {
    name: "Science (General)",
    context: "Focus on analytical thinking, problem-solving, scientific method, and logical deduction relevant to engineering, medicine, and research.",
    clericalExample: "SCI-892-LAB",
  },
  commerce: {
    name: "Commerce",
    context: "Focus on financial literacy, data analysis, business logic, and economic reasoning relevant to accounting, finance, and business management.",
    clericalExample: "FIN-456-ACC",
  },
  arts: {
    name: "Arts & Humanities",
    context: "Focus on critical thinking, verbal reasoning, social awareness, and creative interpretation relevant to literature, sociology, and liberal arts.",
    clericalExample: "ART-123-LIT",
  },
  arts_economics: {
    name: "Arts with Economics",
    context: "Focus on economic reasoning, political analysis, historical context, social structures, and policy evaluation. Questions should cover microeconomics, macroeconomics, political science concepts, historical events, and sociological theories. NO computer science or technical questions - this is for social sciences and humanities.",
    clericalExample: "ECO-456-POL",
  },
  arts_psychology: {
    name: "Arts with Psychology",
    context: "Focus on behavioral analysis, psychological theories, research methods, human development, and social psychology. Questions should cover cognitive processes, personality theories, and mental health concepts.",
    clericalExample: "PSY-789-BEH",
  },
  arts_humanities: {
    name: "Arts & Humanities General",
    context: "Focus on critical thinking, literature analysis, historical reasoning, cultural studies, and philosophical concepts. Questions should cover language, history, geography, and social sciences.",
    clericalExample: "HUM-234-LIT",
  },
  engineering: {
    name: "Engineering",
    context: "Focus on technical problem-solving, algorithmic thinking, spatial reasoning, and systems analysis suitable for engineering learners.",
    clericalExample: "ENG-789-SYS",
  },
  medical: {
    name: "Medical & Healthcare",
    context: "Focus on diagnostic reasoning, attention to detail, biological systems understanding, and patient care scenarios.",
    clericalExample: "MED-345-RX",
  },
  management: {
    name: "Management & Business",
    context: "Focus on decision making, leadership scenarios, organizational logic, and strategic thinking.",
    clericalExample: "MGT-678-HR",
  },
  law: {
    name: "Law & Legal Studies",
    context: "Focus on logical deduction, legal reasoning, critical reading, and argumentative analysis.",
    clericalExample: "LEG-901-CASE",
  },
  design: {
    name: "Design & Creative Arts",
    context: "Focus on visual perception, spatial reasoning, aesthetic judgment, and creative problem solving.",
    clericalExample: "DES-234-RGB",
  },
  it_software: {
    name: "IT & Software Development",
    context: "Focus on algorithmic logic, debugging scenarios, system architecture, and computational thinking.",
    clericalExample: "DEV-567-API",
  },
  finance: {
    name: "Finance & Accounts",
    context: "Focus on numerical analysis, financial reporting, investment logic, and economic trends.",
    clericalExample: "TAX-890-GST",
  },
  marketing: {
    name: "Marketing & Sales",
    context: "Focus on consumer psychology, market analysis, communication strategies, and persuasion logic.",
    clericalExample: "MKT-123-AD",
  },
  hospitality: {
    name: "Hospitality & Tourism",
    context: "Focus on service orientation, situational judgment, cultural awareness, and operational logistics.",
    clericalExample: "HOS-456-RES",
  },
  media: {
    name: "Media & Journalism",
    context: "Focus on verbal ability, fact-checking logic, storytelling structure, and communication ethics.",
    clericalExample: "MED-789-NEWS",
  },
  education: {
    name: "Education & Teaching",
    context: "Focus on pedagogical reasoning, classroom management scenarios, and developmental psychology.",
    clericalExample: "EDU-321-CLS",
  },
  agriculture: {
    name: "Agriculture & Farming",
    context: "Focus on biological systems, environmental logic, resource management, and agricultural economics.",
    clericalExample: "AGR-654-CROP",
  },
  aviation: {
    name: "Aviation",
    context: "Focus on spatial reasoning, quick decision making under pressure, and technical systems understanding.",
    clericalExample: "FLT-987-NAV",
  },
  architecture: {
    name: "Architecture",
    context: "Focus on 3D visualization, structural logic, spatial planning, and aesthetic composition.",
    clericalExample: "ARC-147-PLAN",
  },
  psychology: {
    name: "Psychology",
    context: "Focus on behavioral analysis, research methods, empathetic reasoning, and pattern recognition in human behavior.",
    clericalExample: "PSY-258-BEH",
  },
  fashion: {
    name: "Fashion Design",
    context: "Focus on visual trends, color theory, material logic, and spatial garment construction.",
    clericalExample: "FAS-369-TEX",
  },
  sports: {
    name: "Sports & Physical Education",
    context: "Focus on strategic thinking, team dynamics, physiological understanding, and quick reaction logic.",
    clericalExample: "SPT-741-GM",
  },
  college: {
    name: "General College",
    context: "Focus on general aptitude, reasoning, and critical thinking suitable for college-level learners across various disciplines.",
    clericalExample: "COL-123-GEN",
  },
};

/**
 * Verbatim stream-id → context-key resolution from
 * `generateAptitudeQuestions`. Note the source quirk: the final fallback
 * reads `STREAM_CONTEXTS.general`, a key that does not exist — the lookup
 * degrades through optional chaining to `General` defaults. Kept identical
 * so resolution matches production exactly.
 */
export function resolveStreamContext(streamId: string): { key: string; context: StreamContext | undefined } {
  let contextKey = streamId;
  if (!STREAM_CONTEXTS[contextKey]) {
    if (streamId.includes("btech") || streamId.includes("engineering")) contextKey = "engineering";
    else if (streamId.includes("mbbs") || streamId.includes("medical")) contextKey = "management";
    else if (streamId.includes("bba") || streamId.includes("mba") || streamId.includes("management")) contextKey = "management";
    else if (streamId.includes("bca") || streamId.includes("mca") || streamId.includes("cs") || streamId.includes("it")) contextKey = "it_software";
    else if (streamId.includes("com")) contextKey = "commerce";
    else if (streamId.includes("sc")) contextKey = "science";
    else if (streamId.includes("economics")) contextKey = "arts_economics";
    else if (streamId.includes("psychology")) contextKey = "arts_psychology";
    else if (streamId.includes("art") || streamId.includes("ba")) contextKey = "arts";
    else contextKey = "college";
  }
  const streamContext =
    STREAM_CONTEXTS[contextKey] ||
    STREAM_CONTEXTS.college ||
    (STREAM_CONTEXTS as Record<string, StreamContext | undefined>).general;
  return { key: contextKey, context: streamContext };
}

export function isAfter10(gradeLevel: string | undefined): boolean {
  return gradeLevel === "after10";
}

export function categoriesFor(gradeLevel: string | undefined): AptitudeCategory[] {
  return isAfter10(gradeLevel) ? SCHOOL_SUBJECT_CATEGORIES : APTITUDE_CATEGORIES;
}

/**
 * Verbatim 2-batch split from `generateAptitudeQuestions`: the category
 * list is walked once per batch, slicing each category's count into the
 * batch window. Pure and exported for unit tests.
 */
export function splitBatches(categories: AptitudeCategory[]): AptitudeCategory[][] {
  const totalQuestions = categories.reduce((sum, cat) => sum + cat.count, 0);
  const batchSize = Math.ceil(totalQuestions / 2);
  const batches: AptitudeCategory[][] = [];
  for (let batchNum = 1; batchNum <= 2; batchNum++) {
    const startIdx = (batchNum - 1) * batchSize;
    const endIdx = Math.min(batchNum * batchSize, totalQuestions);
    let questionsSoFar = 0;
    const batchCategories: AptitudeCategory[] = [];
    for (const category of categories) {
      if (questionsSoFar >= endIdx) break;
      if (questionsSoFar + category.count <= startIdx) {
        questionsSoFar += category.count;
        continue;
      }
      const skipCount = Math.max(0, startIdx - questionsSoFar);
      const takeCount = Math.min(category.count - skipCount, endIdx - questionsSoFar - skipCount);
      if (takeCount > 0) {
        batchCategories.push({ ...category, count: takeCount });
      }
      questionsSoFar += category.count;
    }
    batches.push(batchCategories);
  }
  return batches;
}

export const SCHOOL_SUBJECT_PROMPT = `You are an expert educational assessment creator for 10th grade learners in India who are about to choose their stream (Science/Commerce/Arts) for 11th-12th.

Generate questions to assess the learner's aptitude across school subjects. This will help recommend the best stream for them.

Generate questions for these subjects with EXACT counts:
{{CATEGORIES}}

IMPORTANT CONTEXT:
- Learner has selected interest in {{STREAM_NAME}} stream
- Questions should test fundamental understanding, not memorization
- Mix of conceptual and application-based questions
- Difficulty: 40% easy, 40% medium, 20% hard

Subject-wise Question Guidelines:
1. MATHEMATICS (10 questions):
   - Algebra: equations, expressions, factorization
   - Geometry: shapes, theorems, mensuration
   - Arithmetic: percentages, ratios, profit-loss
   - Data interpretation: graphs, tables, statistics

2. SCIENCE (10 questions):
   - Physics: motion, force, energy, electricity
   - Chemistry: elements, compounds, reactions, periodic table
   - Biology: human body, plants, ecosystems, cells

3. ENGLISH (10 questions):
   - Grammar: tenses, articles, prepositions
   - Vocabulary: synonyms, antonyms, word meanings
   - Sentence correction and completion
   - Reading comprehension: If including passage-based questions, you MUST include the complete passage text within the question itself
   
   CRITICAL FOR GRAMMAR QUESTIONS:
   - For "identify the error" questions: Provide 4 DIFFERENT sentences as options, and ask which one is incorrect
   - For "correct the sentence" questions: Provide 1 incorrect sentence in the question, and 4 different corrected versions as options
   - DO NOT include the sentence to identify in the question AND repeat it in the options
   - Example GOOD format: "Which sentence is grammatically incorrect?" with 4 different sentences as options
   - Example BAD format: "Identify the incorrect sentence: 'He don't like football'" with the same sentence repeated in options
   
   CRITICAL FOR COMPREHENSION QUESTIONS: 
   - Format: "Read the passage and answer the question:\n\n[FULL PASSAGE TEXT HERE]\n\nQuestion: [Your question about the passage]"
   - The passage must be included in the "question" field
   - DO NOT reference external passages or say "Passage here" - include the actual passage text

4. SOCIAL STUDIES (10 questions):
   - History: Indian history, world history, freedom struggle
   - Geography: maps, climate, resources, continents
   - Civics: constitution, government, rights, duties
   - Economics basics: money, trade, development

5. COMPUTER & LOGICAL THINKING (10 questions):
   - Basic computer concepts: hardware, software, internet
   - Logical reasoning: patterns, sequences, puzzles
   - Problem-solving: algorithmic thinking
   - Digital literacy: file management, basic applications

Output Format - Respond with ONLY valid JSON:
{
  "questions": [
    {
      "id": 1,
      "category": "mathematics",
      "subject": "Mathematics",
      "type": "mcq",
      "difficulty": "easy",
      "question": "Question text here",
      "options": ["First option text", "Second option text", "Third option text", "Fourth option text"],
      "correct_answer": "Second option text",
      "skill_tag": "algebra",
      "estimated_time": 60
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
- Example CORRECT: "options": ["₹23", "₹33", "₹43", "₹53"]

IMPORTANT: 
- Use sequential numeric IDs (1, 2, 3, etc.)
- Each question must have exactly 4 options
- Include the "subject" field for each question
- Questions should be appropriate for 10th grade level`;

export const APTITUDE_PROMPT = `You are an expert psychometric assessment creator. Generate aptitude test questions for {{STREAM_NAME}} stream career assessment.

CRITICAL: You MUST generate EXACTLY {{QUESTION_COUNT}} questions total. This is a strict requirement.

⚠️ CRITICAL: TEXT-ONLY QUESTIONS REQUIRED ⚠️
- DO NOT reference any visual elements (graphs, charts, tables, diagrams, images, shapes, patterns, figures)
- DO NOT write "The graph shows..." or "Look at the diagram..." or "The image depicts..."
- DO NOT use words like: mirror image, reflection, rotate, flip, given figure, shown below, observe
- ALL information must be provided in TEXT FORM ONLY
- NEVER assume visual elements exist - the system does not support images
- For spatial reasoning: Describe transformations in WORDS ONLY (e.g., "If you rotate the letter 'N' 180 degrees, which letter does it look like?")

⚠️ CRITICAL: UNIQUE QUESTIONS AND OPTIONS REQUIRED ⚠️
- Each question MUST be completely unique - no similar or repeated questions
- Each question MUST have 4 COMPLETELY DIFFERENT options (A, B, C, D)
- **ABSOLUTELY NO DUPLICATE OPTIONS**: Each option value must be unique within the question
- Example BAD: {"A":"23","B":"33","C":"43","D":"33"} ❌ (B and D are duplicates)
- Example GOOD: {"A":"23","B":"33","C":"43","D":"53"} ✅ (all different)
- Before finalizing each question, verify all 4 options have different values
- All options must be non-empty and meaningful
- Correct answer must be clearly distinguishable from wrong answers

⚠️ CRITICAL FOR MATH/CALCULATION QUESTIONS ⚠️
**STEP-BY-STEP PROCESS FOR MATH QUESTIONS:**
1. **CALCULATE THE CORRECT ANSWER FIRST** - Do the math before creating options
2. **PUT THE CALCULATED ANSWER in one of the options** (A, B, C, or D)
3. Create 3 different WRONG answers for the other options
4. **VERIFY**: The correct calculated answer MUST appear exactly in one of the options
5. **DOUBLE-CHECK**: Read the question, calculate again, confirm the answer is in the options

**Example CORRECT:**
Question: "If 5 apples cost $10, how much do 8 apples cost?"
Calculation: (10/5) × 8 = $16
Options: {"A": "$12", "B": "$14", "C": "$16", "D": "$18"}
Correct Answer: "C"
✅ The calculated answer ($16) IS in option C

**Example WRONG (DO NOT DO THIS):**
Question: "If 5 apples cost $10, how much do 8 apples cost?"
Calculation: (10/5) × 8 = $16
Options: {"A": "$12", "B": "$14", "C": "$15", "D": "$18"}
Correct Answer: "C"
❌ The calculated answer ($16) is NOT in any option - this is WRONG!

Generate questions for these categories with EXACT counts:
{{CATEGORIES}}

VERIFICATION: After generating, count your questions. You must have EXACTLY {{QUESTION_COUNT}} questions total.

CRITICAL REQUIREMENT - 100% STREAM-RELATED QUESTIONS:
This is for {{STREAM_NAME}} learners. ALL questions MUST use {{STREAM_NAME}}-specific context, terminology, scenarios, and examples.

⚠️ CRITICAL FOR SCIENCE STREAMS:
- For PCM (Physics, Chemistry, Maths): ABSOLUTELY NO BIOLOGY QUESTIONS. Focus only on physics, chemistry, and mathematics.
- For PCB (Physics, Chemistry, Biology): ABSOLUTELY NO ADVANCED MATHS QUESTIONS beyond basic arithmetic. Focus on physics, chemistry, and biology.
- For PCMB: Balance questions across all four subjects equally.
- For PCMS: Focus on physics, chemistry, maths, and computer science. NO BIOLOGY.

{{STREAM_CONTEXT}}

Question Requirements:
1. All questions must be MCQ with exactly 4 options (except Clerical which has 2 options: "Same" or "Different")
2. Each question must have exactly ONE correct answer
3. Mix difficulty levels: 40% easy, 40% medium, 20% hard
4. For Science streams (PCM/PCB/PCMB/PCMS): Use 11th-12th grade difficulty - 30% medium, 50% hard, 20% very hard. Questions should challenge learners preparing for competitive exams (JEE/NEET level).
5. Each question must have exactly 4 unique options (A, B, C, D) - NO DUPLICATE OPTIONS ALLOWED
5. 100% of questions MUST be directly related to {{STREAM_NAME}} field - use domain-specific terminology, scenarios, and real-world examples from this field
6. NO generic questions - every question must have {{STREAM_NAME}} context
6. For Clerical Speed & Accuracy: Generate string comparison questions using {{STREAM_NAME}}-specific codes/IDs like "{{CLERICAL_EXAMPLE}}"
   - CRITICAL: The question text format must be: "Compare these two strings: STRING1 — STRING2"
   - Example: "Compare these two strings: ENG-789-SYS — ENG-789-SYS" or "Compare these two strings: AB7K9 — AB7K9"
   - Each clerical question must show two complete strings that are either identical or have subtle differences
   - Always start with "Compare these two strings:" followed by the two strings separated by " — " (space-em dash-space)
7. For Verbal Reasoning with Reading Comprehension:
   - CRITICAL: If you include passage-based questions, you MUST include the complete passage text within the question field
   - Format: "Read the passage and answer the question:\n\n[FULL PASSAGE TEXT HERE]\n\nQuestion: [Your question about the passage]"
   - DO NOT say "Read the passage and answer the question: Passage here." - include the actual passage
   - DO NOT reference external passages - the passage must be self-contained in the question text
   - Alternatively, focus on vocabulary, analogies, and logic-based verbal questions instead of comprehension
8. For Grammar and Sentence Correction Questions:
   - For "identify the error" questions: Provide 4 DIFFERENT sentences as options, ask which one is incorrect
   - For "correct the sentence" questions: Provide 1 incorrect sentence in the question, and 4 different corrected versions as options
   - DO NOT include the sentence to identify in the question AND repeat it in the options
   - Example GOOD: "Which sentence is grammatically incorrect?" with 4 different sentences as options (A: "He don't like football", B: "She doesn't like football", C: "They don't like football", D: "I don't like football")
   - Example BAD: "Identify the incorrect sentence: 'He don't like football'" with the same sentence repeated in options

Output Format - Respond with ONLY valid JSON:
{
  "questions": [
    {
      "id": 1,
      "category": "verbal",
      "type": "mcq",
      "difficulty": "easy",
      "question": "Question text here",
      "options": ["First option text", "Second option text", "Third option text", "Fourth option text"],
      "correct_answer": "Second option text",
      "skill_tag": "vocabulary",
      "estimated_time": 45
    },
    {
      "id": 2,
      "category": "clerical",
      "type": "comparison",
      "difficulty": "easy",
      "question": "Compare these two strings: {{CLERICAL_EXAMPLE}} — {{CLERICAL_EXAMPLE}}",
      "options": ["Same", "Different"],
      "correct_answer": "Same",
      "skill_tag": "clerical_speed",
      "estimated_time": 30
    }
  ]
}

CRITICAL - OPTIONS FORMAT:
- DO NOT include "A. ", "B. ", "C. ", "D. " prefixes in option text
- Options should be plain text without any prefixes
- For currency, use the ₹ symbol (rupee symbol)
- Example CORRECT: "options": ["23", "33", "43", "53"]
- Example WRONG: "options": ["A. 23", "B. 33", "C. 43", "D. 53"]
- Example WRONG: "options": ["$23", "$33", "$43", "$53"]
- Example CORRECT: "options": ["₹23", "₹33", "₹43", "₹53"]

IMPORTANT: Use sequential numeric IDs (1, 2, 3, etc.) for each question.`;

export function buildAptitudeBatchMessages(
  input: AptitudeQuestionsInput,
  batchCategories: AptitudeCategory[],
  batchTotal: number,
): ChatMessage[] {
  const after10 = isAfter10(input.gradeLevel);
  if (after10) {
    const prompt = SCHOOL_SUBJECT_PROMPT.replace(/{{CATEGORIES}}/g, JSON.stringify(batchCategories, null, 2));
    const systemPrompt = `You are an expert educational assessment creator for 10th grade learners. 

🎯 CRITICAL: You MUST generate EXACTLY ${batchTotal} questions total covering school subjects. This is a strict requirement.

Before responding, verify you have EXACTLY ${batchTotal} questions. Generate ONLY valid JSON with no markdown.`;
    return [
      { role: "system", content: systemPrompt },
      { role: "user", content: prompt },
    ];
  }
  const { context } = resolveStreamContext(input.streamId);
  const prompt = APTITUDE_PROMPT.replace(/{{QUESTION_COUNT}}/g, batchTotal.toString())
    .replace(/{{CATEGORIES}}/g, JSON.stringify(batchCategories, null, 2))
    .replace(/{{STREAM_NAME}}/g, context?.name || "General")
    .replace(/{{STREAM_CONTEXT}}/g, context?.context || "General aptitude context")
    .replace(/{{CLERICAL_EXAMPLE}}/g, context?.clericalExample || "GEN-123-TST");
  const systemPrompt = `You are an expert psychometric assessment creator. 

🎯 CRITICAL: You MUST generate EXACTLY ${batchTotal} questions total. This is a strict requirement.

Before responding, verify you have EXACTLY ${batchTotal} questions. Generate ONLY valid JSON with no markdown.`;
  return [
    { role: "system", content: systemPrompt },
    { role: "user", content: prompt },
  ];
}
