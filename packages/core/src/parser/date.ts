/** A date as a journal writes it, `YYYY-MM-DD` or `YYYY/MM/DD`. */
export type CalendarDate = {
  readonly year: number;
  readonly month: number;
  readonly day: number;
};

const DATE_PATTERN = /^(\d{4})([-/])(\d{2})\2(\d{2})$/;

const MIN_YEAR = 1400;
const MAX_YEAR = 9999;

const isLeapYear = (year: number): boolean =>
  (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;

const daysInMonth = (year: number, month: number): number => {
  if (month === 2) {
    return isLeapYear(year) ? 29 : 28;
  }
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
};

export function parseCalendarDate(text: string): CalendarDate | undefined {
  const match = DATE_PATTERN.exec(text);
  if (match === null) {
    return undefined;
  }
  const year = Number(match[1]);
  const month = Number(match[3]);
  const day = Number(match[4]);
  if (year < MIN_YEAR || year > MAX_YEAR) {
    return undefined;
  }
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
    return undefined;
  }
  return { year, month, day };
}
