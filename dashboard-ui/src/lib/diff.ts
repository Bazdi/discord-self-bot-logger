export type DiffTokenType = 'equal' | 'add' | 'remove';

export interface DiffToken {
  type: DiffTokenType;
  value: string;
}

const MAX_LCS_CELLS = 1_500_000;

/**
 * Tokenize text for word-level diffing. Tokens preserve all whitespace so the
 * diff can be rendered as continuous text without losing spacing.
 */
export function tokenizeForDiff(text: string): string[] {
  if (!text) return [];
  const tokens: string[] = [];
  const regex = /\s+|[^\s]+/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    tokens.push(match[0]);
  }
  return tokens;
}

function fallbackDiff(oldTokens: string[], newTokens: string[]): DiffToken[] {
  // Trim common prefix/suffix, then mark the differing middle as remove/add.
  let prefix = 0;
  while (
    prefix < oldTokens.length &&
    prefix < newTokens.length &&
    oldTokens[prefix] === newTokens[prefix]
  ) {
    prefix++;
  }
  let oldEnd = oldTokens.length;
  let newEnd = newTokens.length;
  while (
    oldEnd > prefix &&
    newEnd > prefix &&
    oldTokens[oldEnd - 1] === newTokens[newEnd - 1]
  ) {
    oldEnd--;
    newEnd--;
  }

  const result: DiffToken[] = [];
  for (let i = 0; i < prefix; i++) result.push({ type: 'equal', value: oldTokens[i] });
  for (let i = prefix; i < oldEnd; i++) result.push({ type: 'remove', value: oldTokens[i] });
  for (let i = prefix; i < newEnd; i++) result.push({ type: 'add', value: newTokens[i] });
  for (let i = oldEnd; i < oldTokens.length; i++) result.push({ type: 'equal', value: oldTokens[i] });
  return result;
}

/**
 * Word-level diff using a longest-common-subsequence table.
 * Falls back to a prefix/suffix diff for extremely large inputs.
 */
export function diffTokens(oldText: string, newText: string): DiffToken[] {
  const oldTokens = tokenizeForDiff(oldText);
  const newTokens = tokenizeForDiff(newText);

  if (oldTokens.length === 0) {
    return newTokens.map((value) => ({ type: 'add', value }));
  }
  if (newTokens.length === 0) {
    return oldTokens.map((value) => ({ type: 'remove', value }));
  }

  // Trim shared prefix and suffix to keep the LCS table small.
  let prefix = 0;
  while (
    prefix < oldTokens.length &&
    prefix < newTokens.length &&
    oldTokens[prefix] === newTokens[prefix]
  ) {
    prefix++;
  }
  let oldEnd = oldTokens.length;
  let newEnd = newTokens.length;
  while (
    oldEnd > prefix &&
    newEnd > prefix &&
    oldTokens[oldEnd - 1] === newTokens[newEnd - 1]
  ) {
    oldEnd--;
    newEnd--;
  }

  const a = oldTokens.slice(prefix, oldEnd);
  const b = newTokens.slice(prefix, newEnd);

  const result: DiffToken[] = [];
  for (let i = 0; i < prefix; i++) result.push({ type: 'equal', value: oldTokens[i] });

  if (a.length === 0) {
    for (const value of b) result.push({ type: 'add', value });
  } else if (b.length === 0) {
    for (const value of a) result.push({ type: 'remove', value });
  } else if (a.length * b.length > MAX_LCS_CELLS) {
    result.push(...fallbackDiff(a, b));
  } else {
    const rows = a.length + 1;
    const cols = b.length + 1;
    const table = new Uint32Array(rows * cols);

    // Build LCS lengths bottom-up so we can walk forward for readable output.
    for (let i = a.length - 1; i >= 0; i--) {
      for (let j = b.length - 1; j >= 0; j--) {
        const index = i * cols + j;
        if (a[i] === b[j]) {
          table[index] = table[(i + 1) * cols + (j + 1)] + 1;
        } else {
          const down = table[(i + 1) * cols + j];
          const right = table[i * cols + (j + 1)];
          table[index] = down >= right ? down : right;
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) {
        result.push({ type: 'equal', value: a[i] });
        i++;
        j++;
      } else if (table[(i + 1) * cols + j] >= table[i * cols + (j + 1)]) {
        result.push({ type: 'remove', value: a[i] });
        i++;
      } else {
        result.push({ type: 'add', value: b[j] });
        j++;
      }
    }
    while (i < a.length) {
      result.push({ type: 'remove', value: a[i] });
      i++;
    }
    while (j < b.length) {
      result.push({ type: 'add', value: b[j] });
      j++;
    }
  }

  for (let i = oldEnd; i < oldTokens.length; i++) {
    result.push({ type: 'equal', value: oldTokens[i] });
  }

  return result;
}

export function diffWords(oldText: string, newText: string): DiffToken[] {
  return diffTokens(oldText ?? '', newText ?? '');
}
