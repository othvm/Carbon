/**
 * Wake-word matching that survives spelling.
 *
 * Speech recognition spells the same name differently every time: "carbon"
 * comes back as «كربون», «كربان», «كاربون», «الكربون», or with a swapped
 * consonant like «سربون» or «أربن». So both sides are folded (diacritics,
 * alef/ya/ta forms, article, case), reduced to their consonant skeleton —
 * recognisers guess short vowels freely — and compared with one edit of slack.
 * A false wake only opens the microphone; the command still has to make sense.
 */

const FOLD: Record<string, string> = {
  "أ": "ا",
  "إ": "ا",
  "آ": "ا",
  "ٱ": "ا",
  "ة": "ه",
  "ى": "ي",
  "ؤ": "و",
  "ئ": "ي",
};

/** Diacritics, Quranic marks and tatweel: written, never spoken. */
const SILENT = /[\u0610-\u061A\u0640\u064B-\u065F\u0670\u06D6-\u06ED]/;

/** Written Arabic vowels, which recognisers add and drop at will. */
const ARABIC_VOWELS = "اوي";

/** The same consonants written in Arabic, so a Latin wake word meets Arabic speech. */
const LATIN_AS_ARABIC: Record<string, string> = {
  b: "ب",
  c: "ك",
  d: "د",
  f: "ف",
  g: "غ",
  h: "ه",
  j: "ج",
  k: "ك",
  l: "ل",
  m: "م",
  n: "ن",
  p: "ب",
  q: "ق",
  r: "ر",
  s: "س",
  t: "ت",
  v: "ف",
  x: "كس",
  z: "ز",
};

/** The same consonants written in Latin, for the reverse direction. */
const ARABIC_AS_LATIN: Record<string, string> = {
  ب: "b",
  ت: "t",
  ث: "s",
  ج: "j",
  ح: "h",
  خ: "k",
  د: "d",
  ذ: "z",
  ر: "r",
  ز: "z",
  س: "s",
  ش: "s",
  ص: "s",
  ض: "d",
  ط: "t",
  ظ: "z",
  ع: "a",
  غ: "g",
  ف: "f",
  ق: "k",
  ك: "c",
  ل: "l",
  م: "m",
  ن: "n",
  ه: "h",
};

const WORD = /[^\s,.،؛:!?…"'«»()-]+/g;

/** Lowercase, unify letter forms and drop marks. */
function fold(input: string): string {
  let plain = "";
  for (const char of input) {
    if (SILENT.test(char)) continue;
    plain += (FOLD[char] ?? char).toLowerCase();
  }
  return plain;
}

function arabicLetters(word: string): string {
  let out = "";
  for (const char of word) {
    if (!/\s/.test(char)) out += LATIN_AS_ARABIC[char] ?? char;
  }
  return out;
}

function latinLetters(word: string): string {
  let out = "";
  for (const char of word) out += ARABIC_AS_LATIN[char] ?? char;
  return out;
}

/** What survives a recogniser's vowel guesses, after «ال» or «يا». */
function skeleton(word: string): string {
  let out = "";
  for (const char of fold(word).replace(/^(?:ال|يا)/, "").replace(/\s+/g, "")) {
    if (ARABIC_VOWELS.includes(char) || "aeiou".includes(char)) continue;
    out += char;
  }
  return out;
}

/** Levenshtein distance, capped: past `limit` the exact value stops mattering. */
function distance(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min(previous[j]! + 1, current[j - 1]! + 1, previous[j - 1]! + cost);
    }
    previous = current;
  }
  return previous[b.length]!;
}

/** Where the wake word ends in the original transcript, or null when it is absent. */
export function findWake(transcript: string, wakeWord: string): { end: number } | null {
  const target = skeleton(wakeWord);
  if (target.length < 2) return null;
  // A name set in one script still has to match speech transcribed in the other.
  const spellings = new Set([target]);
  spellings.add(skeleton(/[a-z]/.test(target) ? arabicLetters(target) : latinLetters(target)));
  const slack = target.length >= 4 ? 1 : 0;
  const words = [...transcript.matchAll(WORD)].map((match) => ({
    text: match[0],
    end: (match.index ?? 0) + match[0].length,
  }));
  for (let i = 0; i < words.length; i += 1) {
    // «يا كربون» is one name spoken as two words.
    let combined = "";
    for (let span = 1; span <= 3 && i + span <= words.length; span += 1) {
      combined += skeleton(words[i + span - 1]!.text);
      for (const spelling of spellings) {
        if (Math.abs(combined.length - spelling.length) <= slack && distance(combined, spelling, slack) <= slack) {
          return { end: words[i + span - 1]!.end };
        }
      }
    }
  }
  return null;
}
