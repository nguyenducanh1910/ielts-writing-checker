import { describe, expect, it } from 'vitest';
import {
  aiSaysOffTopic,
  betterPrompt,
  bodyKey,
  pickTopic,
  splitTopicChoices,
} from '../../shared/topicCheck';

const COMM =
  'Most people today communicate through mobile phones and computers, reducing face-to-face interactions. Do the advantages outweigh the disadvantages?';
const GAMES =
  'Entertainment such as electronic games on portable devices is harmful for individuals and the society they live in. Do you agree or disagree?';
const commEssay =
  'It is generally believed that nowadays people prefer meeting through the internet instead of face-to-face. Mobile phones and computers let people communicate quickly, but face-to-face interaction is reduced and relationships suffer.';
const gamesEssay =
  'Nowadays electronic games on mobile phones and other portable devices have become a common form of entertainment. Some think these games are harmful to individuals and society, but I partly disagree because games can also relax players.';

describe('essay checks against the prompt (shared/topicCheck)', () => {
  it('spots an essay entered under the other topic of the same test', () => {
    expect(betterPrompt(commEssay, GAMES, [COMM, GAMES])?.prompt).toBe(COMM);
    expect(betterPrompt(gamesEssay, COMM, [COMM, GAMES])?.prompt).toBe(GAMES);
    expect(betterPrompt(commEssay, COMM, [COMM, GAMES])).toBeNull();
    expect(betterPrompt(gamesEssay, GAMES, [COMM, GAMES])).toBeNull();
  });

  it('keeps the topic the student chose in a "choose ONE" prompt', () => {
    const prompt = `Choose ONE of the topics.\nTopic 1: ${COMM}\nTopic 2: ${GAMES}\nWrite at least 250 words.`;
    expect(splitTopicChoices(prompt)?.items.length).toBe(2);
    const byWords = pickTopic(gamesEssay, prompt)!;
    expect(byWords.n).toBe(2);
    expect(byWords.prompt).toContain('Entertainment');
    expect(byWords.prompt).not.toContain('Most people');
    expect(pickTopic(`Topic chosen: 1\n${gamesEssay}`, prompt)!.n).toBe(1);
    expect(pickTopic(gamesEssay, COMM)).toBeNull();
  });

  it('finds the same essay entered twice and an AI "off topic" verdict', () => {
    expect(bodyKey(commEssay)).toBe(bodyKey(`  ${commEssay.toUpperCase()} `));
    expect(bodyKey(commEssay)).not.toBe(bodyKey(gamesEssay));
    expect(bodyKey('Too short')).toBe('');
    expect(aiSaysOffTopic('Bài viết đã **lạc đề hoàn toàn**.')).toBe(true);
    expect(aiSaysOffTopic('Bài viết trả lời đủ ý.')).toBe(false);
  });
});
