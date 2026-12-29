/** Typing text into a VM as if on a US keyboard, which is what a VM has unless it is told otherwise. */

/** Typing takes about 30 ms for each character, so longer texts would take minutes. */
export const MOST_TYPED = 5000;

export interface KeyPress {
  /** The key's place on the keyboard, as browsers name it. */
  code: string;
  /** The X11 number of what it types. */
  keysym: number;
  shift: boolean;
}

/** Each key with what it types without and with Shift. */
const SYMBOLS: Record<string, string> = {
  Backquote: '`~', Digit1: '1!', Digit2: '2@', Digit3: '3#', Digit4: '4$', Digit5: '5%', Digit6: '6^',
  Digit7: '7&', Digit8: '8*', Digit9: '9(', Digit0: '0)', Minus: '-_', Equal: '=+', BracketLeft: '[{',
  BracketRight: ']}', Backslash: '\\|', Semicolon: ';:', Quote: '\'"', Comma: ',<', Period: '.>', Slash: '/?',
};

const KEYS = new Map<string, KeyPress>([
  ['\n', { code: 'Enter', keysym: 0xff0d, shift: false }],
  ['\t', { code: 'Tab', keysym: 0xff09, shift: false }],
  [' ', { code: 'Space', keysym: 0x20, shift: false }],
]);
const letters = [...'abcdefghijklmnopqrstuvwxyz'].map((letter): [string, string] => {
  const upper = letter.toUpperCase();
  return [`Key${upper}`, letter + upper];
});
for (const [code, pair] of [...Object.entries(SYMBOLS), ...letters]) {
  [...pair].forEach((char, index) => {
    KEYS.set(char, { code, keysym: char.charCodeAt(0), shift: index === 1 });
  });
}

/** Undefined if a US keyboard has no key for it. */
export const keyFor = (char: string): KeyPress | undefined => KEYS.get(char);

/** Why a text can't be typed, or an empty string. */
export function typingProblem(text: string): string {
  if (!text) return 'There is no text on this computer\'s clipboard.';
  if (text.length > MOST_TYPED) {
    return `The text has ${text.length.toLocaleString('en')} characters. The app can type up to ${MOST_TYPED.toLocaleString('en')}.`;
  }
  const missing = [...text].find((char) => !keyFor(char));
  if (missing === undefined) return '';
  const number = missing.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0');
  // Some, such as a no-break space, can't be seen.
  const shown = /[\p{L}\p{M}\p{N}\p{P}\p{S}]/u.test(missing) ? `"${missing}" (U+${number})` : `U+${number}`;
  return `The text has a character that a US keyboard can't type: ${shown}.`;
}
