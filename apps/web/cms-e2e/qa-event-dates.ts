/** Synthetic browser fixture only: leave a UTC midnight buffer for the later static build. */
export function qaEventDates(now: Date): { published: string; draft: string } {
  const date = new Date(now.getTime());
  date.setUTCDate(date.getUTCDate() + 2);
  const published = date.toISOString().slice(0, 10);
  date.setUTCDate(date.getUTCDate() + 1);
  return { published, draft: date.toISOString().slice(0, 10) };
}
