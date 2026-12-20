import type { Item } from '../../api/types';

export type InstructionKeywordSplit = {
  before: string;
  keyword: string;
  after: string;
};

/**
 * Deterministic EN & BM target phrases per SELECT_ONE item ID (longest phrase first).
 * Keeps punctuation outside the <mark> span while preserving exact source casing.
 */
const ITEM_KEYWORD_CANDIDATES: Record<string, readonly string[]> = {
  // object-recognition (EN & BM)
  cup: ['cawan', 'cup'],
  shoe: ['kasut', 'shoe'],
  book: ['buku', 'book'],
  spoon: ['sudu makan', 'sudu', 'spoon'],
  bag: ['beg', 'bag'],
  // quantity-one-five (EN & BM)
  'count-1': ['satu', '1'],
  'count-2': ['dua', '2'],
  'count-3': ['tiga', '3'],
  'count-4': ['empat', '4'],
  'count-5': ['lima', '5'],
  // everyday-communication (EN & BM)
  'drink-water': ['I want water', 'minum air', 'drink water'],
  'go-toilet': ['going to the toilet', 'pergi ke tandas', 'tandas', 'toilet'],
  'take-break': ['taking a break', 'berehat', 'take a break', 'break'],
  'ask-help': ['asking for help', 'minta tolong', 'ask for help', 'help'],
  // social-greetings (EN & BM)
  'say-hello': ['saying hello', 'ucap selamat', 'say hello', 'hello'],
  'say-thank-you': ['saying thank you', 'ucap terima kasih', 'say thank you', 'thank you'],
  'wait-in-line': ['waiting in line', 'beratur dalam barisan', 'wait in line'],
  'share-with-friend': [
    'sharing with a friend',
    'berkongsi dengan kawan',
    'kongsi dengan kawan',
    'share with a friend',
  ],
  // retired historical BM pack (asas-komunikasi-ms)
  'minum-air': ['minum air'],
  'ke-tandas': ['pergi ke tandas', 'tandas'],
  'minta-tolong': ['minta tolong'],
  berehat: ['berehat'],
};

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function findPhraseSpan(text: string, phrase: string): [number, number] | undefined {
  const trimmed = phrase.trim();
  if (!trimmed) return undefined;
  const boundaryPattern = new RegExp(
    `(^|[^\\p{L}\\p{N}])(${escapeRegExp(trimmed)})(?=$|[^\\p{L}\\p{N}])`,
    'iu',
  );
  const boundaryMatch = boundaryPattern.exec(text);
  if (boundaryMatch && boundaryMatch.index !== undefined) {
    const start = boundaryMatch.index + boundaryMatch[1].length;
    return [start, start + boundaryMatch[2].length];
  }
  const lowerIndex = text.toLowerCase().indexOf(trimmed.toLowerCase());
  if (lowerIndex >= 0) {
    return [lowerIndex, lowerIndex + trimmed.length];
  }
  return undefined;
}

/**
 * Splits a SELECT_ONE learner instruction into `{ before, keyword, after }` such that
 * `before + keyword + after === item.instruction` always holds.
 */
export function splitInstructionKeyword(
  item: Extract<Item, { type: 'SELECT_ONE' }>,
): InstructionKeywordSplit {
  const text = item.instruction;
  if (!text) return { before: '', keyword: '', after: '' };

  const candidates: string[] = [];
  const mapped = ITEM_KEYWORD_CANDIDATES[item.id];
  if (mapped) candidates.push(...mapped);

  const correctChoice = item.choices.find((choice) => choice.id === item.correctChoiceId);
  if (correctChoice?.label) {
    candidates.push(correctChoice.label);
    const tokens = correctChoice.label
      .split(/\s+/)
      .map((token) => token.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''))
      .filter((token) => token.length >= 3 || /^\d+$/.test(token))
      .sort((a, b) => b.length - a.length);
    candidates.push(...tokens);
  }

  for (const candidate of candidates) {
    const span = findPhraseSpan(text, candidate);
    if (span) {
      const [start, end] = span;
      return {
        before: text.slice(0, start),
        keyword: text.slice(start, end),
        after: text.slice(end),
      };
    }
  }

  // Safe fallback for arbitrary/custom instructions: highlight the last meaningful word before trailing punctuation.
  const trailingWordMatch = /([\p{L}\p{N}][\p{L}\p{N}'-]*)([^\p{L}\p{N}]*)$/u.exec(text);
  if (trailingWordMatch && trailingWordMatch.index !== undefined) {
    const start = trailingWordMatch.index;
    const end = start + trailingWordMatch[1].length;
    return {
      before: text.slice(0, start),
      keyword: text.slice(start, end),
      after: text.slice(end),
    };
  }

  return { before: text, keyword: '', after: '' };
}
