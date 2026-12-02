// Keep fixture periods open while allowing tests to exercise historical dates.
export const fixtureEnd = `${new Date().getUTCFullYear() + 1}-12-31`;
