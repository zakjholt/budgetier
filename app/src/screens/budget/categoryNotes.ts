// A category's notes hold its goal lines (#template, #goal) beside what you
// wrote. Pure, for tests.

const GOAL_LINE = /^\s*#(template|goal)\b/;

/** What you wrote, and the goal lines kept as they are. */
export function splitGoalLines(note: string): { text: string; goalLines: string[] } {
  const lines = note.split('\n');
  return {
    text: lines.filter(l => !GOAL_LINE.test(l)).join('\n').trim(),
    goalLines: lines.filter(l => GOAL_LINE.test(l)),
  };
}
