// How often players see it differently from the sheet, for each character and attribute. It
// helps to find wrong ratings, and never changes one by itself: `npm run flags` lists them, and
// a person decides. Nothing here says who answered.

import type { SavedQuestion } from './daily.ts';

/** PRIVATE. All counts, for one character in one attribute. */
export type QuestionStats = {
  /** Answers to questions with this character. A question without an answer says nothing. */
  answers: number;
  /** Players who ranked the character higher, or lower, than the sheet does. */
  higher: number;
  lower: number;
  /** "This feels wrong", by which way the rating would have to move. */
  shouldBeHigher: number;
  shouldBeLower: number;
};

export type StatChange = { characterId: string; attributeKey: string; add: Partial<QuestionStats> };

const idsOf = ({ characters: [left, right], answerId }: SavedQuestion) => {
  const [high, low] = left.characterId === answerId ? [left, right] : [right, left];
  return { highId: high.characterId, lowId: low.characterId };
};

export function countAnswer(question: SavedQuestion): StatChange[] {
  if (question.chosenId === null) return [];
  const { attributeKey, chosenId, answerId } = question;
  const { highId, lowId } = idsOf(question);
  const isWrong = chosenId !== answerId;
  return [
    { characterId: highId, attributeKey, add: { answers: 1, ...(isWrong ? { lower: 1 } : {}) } },
    { characterId: lowId, attributeKey, add: { answers: 1, ...(isWrong ? { higher: 1 } : {}) } },
  ];
}

/** Taking a flag back subtracts what it added. */
export function countFlag(question: SavedQuestion): StatChange[] {
  const { attributeKey, feelsWrong } = question;
  const { highId, lowId } = idsOf(question);
  const amount = feelsWrong ? 1 : -1;
  return [
    { characterId: highId, attributeKey, add: { shouldBeLower: amount } },
    { characterId: lowId, attributeKey, add: { shouldBeHigher: amount } },
  ];
}
