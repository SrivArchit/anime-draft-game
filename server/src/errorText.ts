// What an error may look like in the log. Use this for every error that is logged.

/**
 * The full text and where it happened, because that is what finds a bug. But
 * MongoDB and Mongoose quote saved data in their messages, such as a rating that
 * is out of range, so for those it is only the name and the code.
 */
export function errorText(error: unknown): string {
  if (!(error instanceof Error)) return 'Something that is not an Error was thrown.';
  return isDatabaseError(error) ? nameAndCode(error) : (error.stack ?? error.message);
}

export function nameAndCode(error: Error): string {
  const { code } = error as { code?: unknown };
  return typeof code === 'number' ? `${error.name} (code ${code})` : error.name;
}

// Every error from the two libraries is based on one of these classes.
const databaseErrors = ['MongoError', 'MongooseError', 'BSONError'];

/** Goes through the classes an error is based on. Looking at their names avoids loading Mongoose here. */
function isDatabaseError(error: Error): boolean {
  for (let base = Object.getPrototypeOf(error); base !== null; base = Object.getPrototypeOf(base)) {
    if (databaseErrors.includes(base.constructor.name)) return true;
  }
  return false;
}
