/** Rules for a new PIN or password. The server enforces the same ones
 *  (`MIN_PIN_CHARS` / `MAX_PIN_CHARS` in src/auth/pincode.rs). PINs set
 *  before 0.63 can be 4 digits, so never check the one used to sign in. */
export const MIN_PASSCODE_CHARS = 6;
export const MAX_PASSCODE_CHARS = 128;

/** The same accented letter can be typed as one character or two, depending on
 *  the device. Always send the one-character form, so it matches everywhere. */
export function normalizePasscode(value: string): string {
  return value.normalize('NFC');
}

/** What's wrong with a new PIN or password, or null when it's fine. */
export function newPasscodeProblem(value: string): string | null {
  const chars = [...normalizePasscode(value)].length;
  if (chars < MIN_PASSCODE_CHARS) return `Use at least ${MIN_PASSCODE_CHARS} characters.`;
  if (chars > MAX_PASSCODE_CHARS) return `Use at most ${MAX_PASSCODE_CHARS} characters.`;
  return null;
}
