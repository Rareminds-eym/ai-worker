import type { TutorCourseContext } from '@rareminds-eym/ai-protocol';

/** Generic bounded course-data formatting shared by current tutor/material runners. */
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

