/**
 * Role-overview prompt pack (SkillPassport v1). Verbatim mirror of
 * `skillpassport/functions/api/role-overview/prompts/role-overview.ts`
 * (`buildRoleOverviewPrompt` + `SYSTEM_PROMPT`), with only the two values
 * interpolated. Static fallback stays in Pages: on typed failure the
 * adapter applies the existing `getFallbackRoleOverview`, exactly as today.
 */
export const ROLE_OVERVIEW_SYSTEM =
  "You are a career advisor. Return valid JSON only. Make all recommendations specific to the role.";

export function buildRoleOverviewPrompt(roleName: string, clusterTitle: string): string {
  return `For a ${roleName} role in the ${clusterTitle} career cluster, provide:

1. RESPONSIBILITIES: Exactly 3 key job responsibilities
   - Each must start with an action verb
   - Each should be 10-20 words, specific to this role

2. INDUSTRY DEMAND:
   - demandDescription: 2 short sentences (max 25 words)
   - demandLevel: "Low", "Medium", "High", or "Very High"
   - demandPercentage: Low=20-40, Medium=41-65, High=66-85, Very High=86-100

3. CAREER PROGRESSION: 4 career stages with role-specific titles
   - Each: title, yearsExperience (e.g., "0-2 yrs")

4. LEARNING ROADMAP: 3 phases for 6-month learning plan specific to becoming a ${roleName}
   - Phase 1 (Month 1-2): Foundation - Learn core ${roleName} concepts, tools, and fundamentals
   - Phase 2 (Month 3-4): Skill Building - Practice with hands-on ${roleName} projects
   - Phase 3 (Month 5-6): Portfolio & Job Prep - Build portfolio and prepare for ${roleName} interviews
   - Each phase: month, title (role-specific), description (1 sentence specific to ${roleName}), tasks (4 specific actionable items relevant to ${roleName})
   - Tasks must be specific to ${roleName}, NOT generic like "Complete foundational courses" or "Join communities"
   - Example good tasks for a Software Engineer: "Learn Git version control", "Build a REST API", "Practice LeetCode problems"

5. RECOMMENDED COURSES: 4 courses specific to this role
   - Each: title (specific course name), description (1 sentence), duration (e.g., "4 weeks"), level ("Beginner"/"Intermediate"/"Advanced"/"Professional"), skills (3 skills learned)

6. FREE RESOURCES: 3 free learning resources with real URLs
   - Each: title (specific resource name), description (1 sentence), type ("YouTube"/"Documentation"/"Certification"/"Community"/"Tool"), url (real working URL)

7. ACTION ITEMS: 4 immediate action items specific to becoming a ${roleName}
   - Each: title (2-3 words), description (specific actionable step, 5-10 words)

8. SUGGESTED PROJECTS: 3 hands-on projects specific to ${roleName}
   - Each project should be practical and help build portfolio
   - Each: title (catchy project name), description (2-3 sentences explaining what to build and what you'll learn), difficulty ("Beginner"/"Intermediate"/"Advanced"), skills (3-4 skills practiced), estimatedTime (e.g., "2-4 hours", "1-2 weeks")
   - Projects should progress from simple to complex
   - Make descriptions engaging and explain the real-world value

Return ONLY this JSON:
{
  "responsibilities": ["...", "...", "..."],
  "demandDescription": "...",
  "demandLevel": "High",
  "demandPercentage": 78,
  "careerProgression": [
    {"title": "...", "yearsExperience": "0-2 yrs"},
    {"title": "...", "yearsExperience": "2-5 yrs"},
    {"title": "...", "yearsExperience": "5-8 yrs"},
    {"title": "...", "yearsExperience": "8+ yrs"}
  ],
  "learningRoadmap": [
    {"month": "Month 1-2", "title": "...", "description": "...", "tasks": ["...", "...", "...", "..."]},
    {"month": "Month 3-4", "title": "...", "description": "...", "tasks": ["...", "...", "...", "..."]},
    {"month": "Month 5-6", "title": "...", "description": "...", "tasks": ["...", "...", "...", "..."]}
  ],
  "recommendedCourses": [
    {"title": "...", "description": "...", "duration": "4 weeks", "level": "Beginner", "skills": ["...", "...", "..."]},
    {"title": "...", "description": "...", "duration": "6 weeks", "level": "Intermediate", "skills": ["...", "...", "..."]},
    {"title": "...", "description": "...", "duration": "8 weeks", "level": "Advanced", "skills": ["...", "...", "..."]},
    {"title": "...", "description": "...", "duration": "4 weeks", "level": "Professional", "skills": ["...", "...", "..."]}
  ],
  "freeResources": [
    {"title": "...", "description": "...", "type": "YouTube", "url": "https://..."},
    {"title": "...", "description": "...", "type": "Documentation", "url": "https://..."},
    {"title": "...", "description": "...", "type": "Certification", "url": "https://..."}
  ],
  "actionItems": [
    {"title": "...", "description": "..."},
    {"title": "...", "description": "..."},
    {"title": "...", "description": "..."},
    {"title": "...", "description": "..."}
  ],
  "suggestedProjects": [
    {"title": "...", "description": "...", "difficulty": "Beginner", "skills": ["...", "...", "..."], "estimatedTime": "2-4 hours"},
    {"title": "...", "description": "...", "difficulty": "Intermediate", "skills": ["...", "...", "...", "..."], "estimatedTime": "1-2 weeks"},
    {"title": "...", "description": "...", "difficulty": "Advanced", "skills": ["...", "...", "...", "..."], "estimatedTime": "2-4 weeks"}
  ]
}`;
}
