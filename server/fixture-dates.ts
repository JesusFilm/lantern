// Keep fixture periods open while allowing tests to exercise historical dates.
export const fixtureYear = new Date().getUTCFullYear() + 1;
export const fixtureEnd = `${fixtureYear}-12-31`;
