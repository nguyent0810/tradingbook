/**
 * Read-only check used by .github/workflows/prospective-recorder.yml before its
 * "Record the settled session" step: does the registry's decisions file already
 * hold a row for this session?
 *
 * It exists because the recorder's own duplicate guard is per symbol AND
 * session. A second run for a session that is already recorded therefore
 * appends any symbol that newly qualifies (bars that arrived late or were
 * corrected), which changes a record that was supposed to be final. The
 * workflow skips the record step when this returns rows.
 *
 * This file never writes, and does not touch the recorder, the registry store
 * or the protocol. It only reads the `session` field of each line.
 *
 * Known limit: a session on which no symbol qualified leaves no row at all, so
 * it cannot be told apart from a session that was never recorded. For such a
 * session the record step runs again on every later run.
 */

/**
 * @param {string} ndjson  contents of decisions.ndjson ("" when the file is missing)
 * @param {string} session YYYY-MM-DD
 * @returns {{ rows: number, malformed: number }} rows already recorded for the
 *   session, and how many non-empty lines could not be read as JSON
 */
export function countSessionRows(ndjson, session) {
  let rows = 0;
  let malformed = 0;
  for (const line of ndjson.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      // The recorder itself refuses to append to a file with unreadable lines.
      // Counting them is enough here: they never count as "recorded".
      malformed += 1;
      continue;
    }
    if (entry !== null && typeof entry === "object" && entry.session === session) rows += 1;
  }
  return { rows, malformed };
}

export const isSessionDate = (value) =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
