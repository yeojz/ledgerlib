function twoDigits(number: number): string {
  return String(number).padStart(2, "0");
}

/** The local date and time as `--now` takes them. */
export function formatMoment(moment: Date): string {
  const date = `${moment.getFullYear()}-${twoDigits(moment.getMonth() + 1)}-${twoDigits(moment.getDate())}`;
  const time = `${twoDigits(moment.getHours())}:${twoDigits(moment.getMinutes())}:${twoDigits(moment.getSeconds())}`;
  return `${date} ${time}`;
}
