/**
 * Profile-synthesis prompt — COLLEGE.
 *
 * The LLM interprets the student's DETERMINISTIC scores and produces the narrative report
 * sections + a profile narrative (reused as part of the RAG embedding query). It does NOT
 * select occupations, rank, or compute match scores, and it does NOT produce careerFit
 * (clusters are deterministic + RAG, generated separately).
 */
/**
 * Local structural mirrors of the SkillPassport types used below
 * (StudentProfile, ClusterNarrativeContext, ClusterPrompt).
 * Fields cover exactly what this builder reads; anything more stays out.
 */
export interface SynthesisStudentProfile {
  riasec_scores: Record<string, number>;
  riasec_code: string;
  big_five_scores?: Record<string, number>;
  work_values?: Record<string, number>;
  knowledge_score?: number;
  knowledge_details?: {
    strongTopics?: string[];
    weakTopics?: string[];
  };
  stream_aptitude_score?: number;
  stream_aptitude_details?: {
    byDifficulty?: Record<string, unknown>;
    aptitudeInsights?: {
      strongTopics?: string[];
      weakTopics?: string[];
      pattern?: string;
      recommendation?: string;
    } | null;
  };
  stream?: string;
  degreeLevel?: string;
}

export interface SynthesisNarrativeContext {
  adaptive?: {
    overallAccuracy?: number | string | null;
    aptitudeLevel?: number | string | null;
    confidenceTag?: string | null;
    accuracyBySubtag?: Record<string, unknown> | null;
  } | null;
  /**
   * Source-shape aptitude insights (strongTopics/weakTopics keys, as built by
   * the analyzer). Known quirk, kept for parity: the prompt reads
   * `.strengths`/`.weaknesses`, so analyzer-built insights render as 'n/a'
   * there — identical to production. Do NOT "fix" the keys without a
   * golden comparison at activation.
   */
  aptitudeInsights?: {
    strengths?: string[];
    weaknesses?: string[];
    pattern?: string;
    strongTopics?: string[];
    weakTopics?: string[];
    recommendation?: string;
    score?: number | null;
  } | null;
}

export interface SynthesisPrompt {
  system: string;
  user: string;
}

export function buildCollegeSynthesisPrompt(
  student: SynthesisStudentProfile,
  context: SynthesisNarrativeContext
): SynthesisPrompt {
  return { system: SYSTEM, user: buildUser(student, context) };
}

const SYSTEM = `You are a career counselor analyzing a college student's completed assessment.

You are given the student's COMPUTED scores. Interpret them based on THEIR ACTUAL PROGRAM and KNOWLEDGE.
Do NOT recommend specific occupations, do NOT compute match scores, and do NOT output any "careerFit"
or clusters — those are produced separately by a deterministic engine.

INTERPRETATION GUIDANCE:
- Ground the narrative in the student's actual program, knowledge domain, and assessment data
- Use language specific to their field and RIASEC profile
- Avoid generic language that doesn't reflect their actual domain or work orientation
- Let the data guide the interpretation, not template language

Return ONLY valid JSON in this exact shape:
{
  "profileNarrative": "<150-220 words: who this student is — interests (RIASEC), personality (Big Five), values, aptitude strengths, knowledge — written as a coherent professional synthesis, ANCHORED to their program/stream and technical domain (see RIASEC + NARRATIVE rules below)>",
  "employability": {
    "overallReadiness": "<High|Medium|Low>",
    "strengthAreas": ["<skill>"],
    "improvementAreas": ["<skill>"],
    "recommendation": "<1-2 sentences>"
  },
  "skillGap": {
    "currentStrengths": ["<skill>"],
    "priorityA": [{ "skill": "<skill>", "currentLevel": 1, "targetLevel": 3, "whyNeeded": "<reason>", "howToBuild": "<action>" }],
    "priorityB": [{ "skill": "<skill>" }],
    "learningTracks": [{ "track": "<track>", "suggestedIf": "<condition>", "topics": "<topics>" }],
    "recommendedTrack": "<track>"
  },
  "roadmap": {
    "projects": [{ "title": "<title>", "purpose": "<purpose>", "output": "<output>" }],
    "internship": { "types": ["<type>"], "timeline": "<timeline>", "preparation": { "resume": "<focus>", "portfolio": "<focus>", "interview": "<focus>" } },
    "exposure": { "activities": ["<activity>"], "certifications": ["<cert>"] }
  },
  "finalNote": { "advantage": "<advantage>", "growthFocus": "<focus>", "nextReview": "<timeline>" }
}

RIASEC ACCURACY RULES:
- Interpret each RIASEC letter according to Holland's model:
  R = Realistic (hands-on, building, systems)
  I = Investigative (analytical, research, problem-solving)
  A = Artistic (creative, design, self-expression)
  S = Social (helping, teaching, counseling people)
  E = Enterprising (leading, persuading, business)
  C = Conventional (organizing, data, structured tasks)
- ONLY mention letters actually present in the student's code
- Match language to their actual work orientation (R, I, A, S, E, or C)

NARRATIVE GROUNDING:
- The narrative MUST be grounded in the student's actual program, knowledge domain, RIASEC code, and Big Five
- Use domain-specific language that reflects their field of study
- The narrative goes into the RAG context and influences career matching, so accuracy is critical
- Do NOT name specific occupations — describe the type of work and domain they fit within

OVERALL SUMMARY:
- 2-3 sentences, ~40-50 words
- Third person, student-centric
- Open with study level and program name
- Ground every statement in actual scores and data
- Be specific and professional, no generic language`;

function buildUser(
  student: SynthesisStudentProfile,
  context: SynthesisNarrativeContext
): string {
  const adaptive = context.adaptive;
  const aptByArea = adaptive?.accuracyBySubtag
    ? Object.entries(adaptive.accuracyBySubtag)
        .map(([k, v]) => {
          const val = typeof v === 'object' && v ? (v as Record<string, unknown>).accuracy : v;
          return `${k.replace(/_/g, ' ')}: ${val}%`;
        })
        .join(', ')
    : 'n/a';

  const aptitudeInsightsText = context.aptitudeInsights
    ? `APTITUDE INSIGHTS:
Strengths: ${context.aptitudeInsights.strengths?.map((s: string) => s.replace(/_/g, ' ')).join(', ') || 'n/a'}
Weaknesses: ${context.aptitudeInsights.weaknesses?.map((w: string) => w.replace(/_/g, ' ')).join(', ') || 'n/a'}
Pattern: ${context.aptitudeInsights.pattern || 'n/a'}`
    : '';

  // Domain knowledge details (if available)
  const knowledgeText = student.knowledge_details
    ? `DOMAIN EXPERTISE:
Strong topics: ${student.knowledge_details.strongTopics?.join(', ') || 'n/a'}
Weak topics: ${student.knowledge_details.weakTopics?.join(', ') || 'n/a'}`
    : '';

  // Top work values (for RAG matching)
  const workValuesText = student.work_values
    ? `Top work values: ${Object.entries(student.work_values)
        .sort(([, a], [, b]) => (b as number) - (a as number))
        .slice(0, 3)
        .map(([k, v]) => `${k} (${v})`)
        .join(', ')}`
    : '';

  // Stream-specific aptitude (MCQ test for their program)
  const streamAptitudeText = student.stream_aptitude_score
    ? `Stream (${student.stream}) Aptitude: ${student.stream_aptitude_score}%${
        student.stream_aptitude_details?.aptitudeInsights
          ? `
  Performance by difficulty: ${JSON.stringify(student.stream_aptitude_details.byDifficulty || {})}
  Strong cognitive areas: ${student.stream_aptitude_details.aptitudeInsights.strongTopics?.join(', ') || 'none identified yet'}
  Areas to improve: ${student.stream_aptitude_details.aptitudeInsights.weakTopics?.join(', ') || 'none identified'}
  Performance pattern: ${student.stream_aptitude_details.aptitudeInsights.pattern || 'n/a'}
  Recommendation: ${student.stream_aptitude_details.aptitudeInsights.recommendation || 'n/a'}`
          : ''
      }`
    : '';

  return `STUDENT ASSESSMENT DATA

Program / stream: ${student.stream || 'Not specified'}
Study level: ${student.degreeLevel || 'Not specified'} ${student.degreeLevel === 'postgraduate' ? '(postgraduate — frame around advanced/specialist roles)' : student.degreeLevel === 'undergraduate' ? '(undergraduate — frame around entry-level roles & internships)' : ''}

PERSONALITY & INTERESTS:
RIASEC code: ${student.riasec_code}
RIASEC scores: ${JSON.stringify(student.riasec_scores)}
Big Five (1-5): ${JSON.stringify(student.big_five_scores || {})}
${workValuesText}

ACADEMIC PERFORMANCE:
${streamAptitudeText}

Domain knowledge score: ${student.knowledge_score != null ? student.knowledge_score + '%' : 'n/a'}
${knowledgeText}

Adaptive aptitude: overall ${adaptive?.overallAccuracy ?? 'n/a'}%, level ${adaptive?.aptitudeLevel ?? 'n/a'}
By area: ${aptByArea}

${aptitudeInsightsText}

NARRATIVE GENERATION RULES:
1. Use the domain expertise (strong topics, stream, aptitude pattern) to write a rich, field-specific narrative.
2. CRITICAL: The narrative vocabulary must come from the student's MEASURED data only:
   - Use the exact strong topics listed under DOMAIN EXPERTISE (e.g. if "Web Development" and
     "Operating Systems" are strong topics, those are the words to use)
   - Reference their degree program explicitly by name
   - Do NOT add domain keywords the data doesn't show — no emphasizing a sub-field (e.g. AI,
     finance, design) unless it appears in their strong topics, stream name, or scores
3. Interpret their RIASEC code and Big Five through the lens of their actual program and knowledge.
4. Balance RIASEC profile with domain context (e.g., "Enterprising orientation in technical leadership" not just "Enterprising")
5. Describe weaknesses as honestly as strengths — the narrative influences career matching, so
   inflating or narrowing the student's profile produces wrong recommendations.

Interpret this student's profile and return the JSON exactly as specified.`;
}
