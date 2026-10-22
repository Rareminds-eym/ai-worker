import { describe, expect, it } from 'vitest';
import { formatTutorCourseContext } from '../course-context.js';
import type { TutorCourseContext } from '@rareminds-eym/ai-protocol';
describe('bounded course facts shared with material generation', () => {
  it('caps lesson excerpts/key points while retaining resource labels', () => {
    const facts = { courseTitle: 'Course', currentLesson: { title: 'Lesson', moduleTitle: 'Module', content: 'x'.repeat(700) }, videoSummary: { keyPoints: ['A', 'B', 'C', 'D'] }, availableResources: [{ name: 'Diagram' }] } as TutorCourseContext;
    const text = formatTutorCourseContext(facts);
    expect(text).toContain('x'.repeat(500) + '...'); expect(text).not.toContain('x'.repeat(501));
    expect(text).toContain('- A\n- B\n- C'); expect(text).not.toContain('- D');
    expect(text).toContain('Resources: Diagram');
  });
});
