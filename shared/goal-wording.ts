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

/** Older coached goals store their deadline in the "By 1 February 2027," prefix. */
export function legacyGoalDate(text: string | undefined) {
  const deadline = /^By (\d{1,2} [A-Za-z]+ \d{4}),/i.exec(text ?? "")?.[1];
  const parsed = deadline ? Date.parse(deadline + " 12:00 UTC") : NaN;
  return Number.isFinite(parsed) ? new Date(parsed).toISOString().slice(0, 10) : undefined;
}
