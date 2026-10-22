import type { VideoSegment } from '@rareminds-eym/ai-protocol';
import type { ChatMessage } from '../../../integrations/llm/client.js';
const messages = (shape: string, facts: unknown): ChatMessage[] => [{ role: 'system', content: `Analyze supplied learning content. Return only JSON with this shape: ${shape}` }, { role: 'user', content: JSON.stringify(facts) }];
export const buildVideoSummaryMessages = (transcript: string, segments: VideoSegment[]) => messages('{summary,keyPoints,chapters:[{timestamp,title,summary}],topics}', { transcript: transcript.slice(0, 15000), segments: segments.slice(0, 50) });
export const buildNotableQuotesMessages = (segments: VideoSegment[]) => messages('{quotes:[{text,timestamp,context}]}', { segments: segments.slice(0, 100) });
export const buildQuizQuestionsMessages = (transcript: string, summary: string, keyPoints: string[]) => messages('{questions:[{question,options,correctAnswer,explanation}]}', { transcript: transcript.slice(0, 5000), summary, keyPoints });
export const buildFlashcardsMessages = (transcript: string, keyPoints: string[], topics: string[]) => messages('{flashcards:[{front,back,topic}]}', { transcript: transcript.slice(0, 5000), keyPoints, topics });
