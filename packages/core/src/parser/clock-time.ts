/** A time of day, as `HH:MM:SS` on a `P` directive. */
export type ClockTime = {
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
};

const TIME_PATTERN = /^(\d{2}):(\d{2}):(\d{2})$/;

const MAX_HOUR = 23;
const MAX_MINUTE_OR_SECOND = 59;

export function parseClockTime(text: string): ClockTime | undefined {
  const match = TIME_PATTERN.exec(text);
  if (match === null) {
    return undefined;
  }
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  const second = Number(match[3]);
  if (hour > MAX_HOUR || minute > MAX_MINUTE_OR_SECOND || second > MAX_MINUTE_OR_SECOND) {
    return undefined;
  }
  return { hour, minute, second };
}
