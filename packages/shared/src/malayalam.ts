/**
 * Canonicalizes Malayalam + English text for indexing and search.
 * Handles NFC normalization and folds legacy ZWJ-based chillaksharam sequences
 * to modern atomic Unicode codepoints (ൻ, ർ, ൽ, ൾ, ൺ).
 */
const CHILLU_FOLDS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\u0D28\u0D4D\u200D/g, '\u0D7B'], // ന് + ZWJ -> ൻ
  [/\u0D30\u0D4D\u200D/g, '\u0D7C'], // ര് + ZWJ -> ർ
  [/\u0D32\u0D4D\u200D/g, '\u0D7D'], // ല് + ZWJ -> ൽ
  [/\u0D33\u0D4D\u200D/g, '\u0D7E'], // ള് + ZWJ -> ൾ
  [/\u0D23\u0D4D\u200D/g, '\u0D7A'], // ണ് + ZWJ -> ൺ
  [/\u0D31\u0D4D\u200D/g, '\u0D7C'], // റ് + ZWJ -> ർ
  [/\u0D15\u0D4D\u200D/g, '\u0D7F'], // ക് + ZWJ -> ൿ
];

export function normalizeSearchText(input: string): string {
  if (!input) return '';
  let out = input.normalize('NFC');
  for (const [pattern, replacement] of CHILLU_FOLDS) {
    out = out.replace(pattern, replacement);
  }
  // Remove remaining zero-width joiners/non-joiners
  out = out.replace(/(?:\u200C|\u200D|\uFEFF)/g, '');
  // Strip common outer punctuation while preserving Malayalam & Latin letters/digits/spaces
  out = out.replace(/[.,;:!?'"()[\]{}/\\–—-]+/g, ' ');
  return out.replace(/\s+/g, ' ').trim().toLowerCase();
}
