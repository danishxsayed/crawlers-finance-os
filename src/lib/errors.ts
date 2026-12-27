/**
 * Expected business errors (bad input, rule broken, no permission).
 * Their message is safe to show to the user. Anything else is a bug and is
 * logged instead of shown.
 */
export class BusinessError extends Error {}
