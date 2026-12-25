import Link from "@/components/MuseumLink";
import MuseumAnchor from "@/components/MuseumAnchor";
import OfficialMuseumSourcePhotos from "@/components/OfficialMuseumSourcePhotos";
import {content, entryPublicHref} from "@/data/content";
import {officialMuseumNews, officialMuseumArchiveNews} from "@/data/official-museum-news";

import {buildNewsFeed, type NewsFeedItem} from "@/data/news-feed";

function shortIntro(text:string){
  const plain=text.trim().replace(/\s+/gu," ");
  const words=plain.split(" ");
  let out="";
  for (const word of words) {
    const next=out ? out+" "+word : word;
    if (next.length>176) return out ? out.replace(/[,;:–—-]+$/u,"")+"…" : "…";
    out=next;
  }
  return out;
}

function NewsCards({items}:{items:NewsFeedItem[]}){
  return <div className="official-museum-program-grid">
      {items.map(({slug,day,entry,original})=>{
        const title=entry?.title?.trim()||original?.title||"";
        const href=entry?entryPublicHref(entry):"/news/"+slug+"/";
        const cover=entry?.media?.[0];
        const excerpt=entry?.excerpt?.trim()||original?.intro;
        return <article className="official-museum-program-card" key={slug} data-news-slug={slug}>
          <p className="official-museum-program-number"><time dateTime={day}>{day.split("-").reverse().join(".")}</time></p>
          <h3><Link href={href}>{title}</Link></h3>
          {cover
            ? <div className="official-museum-source-photos"><img src={cover.src} alt={cover.alt} loading="lazy" decoding="async" width={cover.width} height={cover.height}/></div>
            : <OfficialMuseumSourcePhotos photos={original?.image_links} label={title} limit={2}/>}
          {excerpt && <p>{shortIntro(excerpt)}</p>}
          <div className="official-museum-program-links">
            <Link className="text-link" href={href}>Читать новость →</Link>
            {original && <MuseumAnchor className="text-link" href={original.source_url} rel="noopener noreferrer">Оригинал ↗</MuseumAnchor>}
          </div>
        </article>;
      })}
  </div>;
}

const FIRST=12;
const GROUP=24;
const stampLabel=(d:string)=>d.split("-").reverse().join(".");
export default function OfficialMuseumNews({limit}:{limit?:number}={}){
  const rows=buildNewsFeed(officialMuseumNews,officialMuseumArchiveNews,content.entries,Date.now());
  if (!rows.length) return null;
  const rest=limit===undefined?rows.slice(FIRST):[];
  return <section className="official-museum-programs museum-news-source" aria-label="Лента новостей">
    {limit!==undefined && <div className="section-title-row"><h2>Последние новости</h2><Link href="/news/" className="text-link">Все новости →</Link></div>}
    {limit===undefined && <><h2>Публикации</h2><p>Дата публикации новости не означает дату проведения события.</p></>}
    <NewsCards items={rows.slice(0,limit??FIRST)}/>
    {rest.length>0 && <section className="museum-news-pages" aria-labelledby="news-more">
      <h2 id="news-more">Ранее в новостях</h2>
      <p>Всего публикаций: {rows.length}. Разверните нужную группу по датам.</p>
      {Array.from({length:Math.ceil(rest.length/GROUP)},(_,i)=>{
        const group=rest.slice(i*GROUP,(i+1)*GROUP);
        return <details className="museum-news-page" key={group[0].slug}>
          <summary>Показать публикации {FIRST+i*GROUP+1}–{FIRST+i*GROUP+group.length}
            <span> · {stampLabel(group[0].day)} — {stampLabel(group[group.length-1].day)}</span>
          </summary>
          <NewsCards items={group}/>
        </details>;
      })}
    </section>}
  </section>;
}
