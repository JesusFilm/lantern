// An ordinary word is one capital followed by lower-case letters, optionally with an
// apostrophe suffix ("Build", "Don't"), or the article "A" followed by a space
// ("A short video"). "I", "I'm", acronyms ("QA") and mixed-case
// names ("GitHub") are left as typed. A Title-case proper noun such as "Playwright"
// cannot be told apart from an ordinary word and is lower-cased.
const ordinaryWord = /^(?:A(?= )|[A-Z][a-z]+(?:['’][a-z]+)?(?![A-Za-z0-9]))/;

/** Lower-cases the first letter of an action that follows a date, such as "By 31 March 2027, build…". */
export function lowerCaseOrdinaryOpening(action: string): string {
  return ordinaryWord.test(action) ? action[0]!.toLowerCase() + action.slice(1) : action;
}

export const goalMonth = /(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?/.source;
const legacyPrefix = new RegExp(`^By (\\d{1,2}) (${goalMonth}) (\\d{4}),`, "i");

/** Older coached goals store their deadline in the "By 1 February 2027," prefix. */
export function legacyGoalDate(text: string | undefined) {
  const parts = legacyPrefix.exec(text ?? "");
  if (!parts) return undefined;
  const [, day, month, year] = parts;
  const parsed = new Date(day + " " + month!.replace(".", "") + " " + year + " 12:00 UTC");
  // Date parsing can roll a non-leap 29 February into March.
  if (parsed.getUTCDate() !== Number(day) || parsed.getUTCFullYear() !== Number(year)) return undefined;
  return parsed.toISOString().slice(0, 10);
}
