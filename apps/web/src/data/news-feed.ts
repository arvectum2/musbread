import type { OfficialMuseumNewsItem } from "./official-museum-news";
import type { MuseumEntry } from "./types";

export type NewsFeedItem = {slug:string; stamp:number; day:string; original?:OfficialMuseumNewsItem; entry?:MuseumEntry};
const dayFormat = new Intl.DateTimeFormat("sv-SE", {timeZone:"Europe/Moscow", year:"numeric", month:"2-digit", day:"2-digit"});

/** Carbon's toISOString() emits a UTC timestamp, with optional fractional
 * seconds in legacy published fixtures. Date.parse alone normalizes invalid
 * dates (e.g. February 30) and accepts date-only strings; neither is a valid
 * public publication instant. Keep the explicit UTC interpretation before
 * converting its calendar day to Moscow time. */
function publicationStamp(value:string):number {
  const match=/^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.(\d{1,6}))?Z$/.exec(value);
  if (!match) return NaN;
  const calendar=Date.parse(match[1]+"T00:00:00Z");
  if (!Number.isFinite(calendar) || new Date(calendar).toISOString().slice(0,10)!==match[1]) return NaN;
  // Date.parse truncates Carbon microseconds to milliseconds; retain the
  // remaining fraction so a future instant within this millisecond is excluded.
  const remainder=Number((match[2]??"").padEnd(6,"0").slice(3))/1000;
  return Date.parse(value)+remainder;
}

/** Only published entries exported by museum:export may be passed as entries.
 * Original archive dates remain historical, even for a later CMS revision.
 * Missing or invalid publication instants do not invent a publication date. */
export function buildNewsFeed(recent:readonly OfficialMuseumNewsItem[], archive:readonly OfficialMuseumNewsItem[], entries:readonly MuseumEntry[], now:number):NewsFeedItem[] {
  const items = new Map<string,NewsFeedItem>();
  const sourceUrls = new Set<string>();
  const seenSlugs = new Set<string>();
  for (const original of [...recent,...archive]) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(original.published_on)) continue;
    const stamp=Date.parse(original.published_on+"T00:00:00+03:00");
    if (!Number.isFinite(stamp) || stamp>now || dayFormat.format(stamp)!==original.published_on) continue;
    let identity:string;
    try {
      const url=new URL(original.source_url);
      identity=url.origin+url.pathname.replace(/\/$/,"")+url.search;
    } catch { continue; }
    if (seenSlugs.has(original.slug) || sourceUrls.has(identity)) continue;
    seenSlugs.add(original.slug);
    sourceUrls.add(identity);
    items.set(original.slug,{slug:original.slug,stamp,day:original.published_on,original});
  }
  for (const entry of entries) {
    if (entry.type!=="news" || !entry.published_at) continue;
    const stamp=publicationStamp(entry.published_at);
    if (!Number.isFinite(stamp) || stamp>now) continue;
    const prior=items.get(entry.slug);
    // Preserve the original publication day only for a true migrated overlap.
    items.set(entry.slug,prior?.original?{...prior,entry}:{slug:entry.slug,stamp,day:dayFormat.format(stamp),entry});
  }
  return [...items.values()].sort((a,b)=>b.stamp-a.stamp || (a.slug<b.slug?-1:a.slug>b.slug?1:0));
}
