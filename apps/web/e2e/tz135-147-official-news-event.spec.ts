import {expect,test} from "@playwright/test";
import recent from "../src/data/official-museum-news.json";
import archive from "../src/data/official-museum-news-archive.json";

test("TZ-135: unified list preserves recent source news with original link, date and full detail",async({page})=>{
  await page.goto("/news/");
  const feed=page.getByRole("region",{name:"Лента новостей"});
  const card=feed.locator('article[data-news-slug="noch-iskusstv-v-muzee-hleba"]');
  await expect(card).toHaveCount(1);
  await expect(card).toContainText("Ночь искусств");
  await expect(card).toContainText("16.10.2026");
  await expect(feed).toContainText("События в музее с 12 по 19 октября");
  await expect(card.locator('a[href="https://muzei-xleb.ru/novosty/2026-10-16/noch-iskusstv-v-muzee-hleba"]')).toHaveCount(1);
  await expect(card.locator('img')).toHaveCount(0);
  await expect(card.locator('a[href="/news/noch-iskusstv-v-muzee-hleba/"]').first()).toHaveCount(1);
  await page.goto('/news/noch-iskusstv-v-muzee-hleba/');
  await expect(page.locator('main')).toContainText("Петербург гостеприимный");
  await expect(page.locator('main')).toContainText("3 ноября 2026 г.");
});

test("TZ-147: real museum night of arts appears separately from three demo CMS events",async({page})=>{
  await page.goto("/events/");
  const area=page.getByRole("region",{name:"Официальный анонс Ночи искусств"});
  await expect(area).toContainText("Ночь искусств в Музее Хлеба");
  await expect(area).toContainText("3 ноября 2026 г., 18:00–20:00");
  await expect(area).toContainText("16.10.2026");
  await expect(area).toContainText("Эта карточка не осуществляет продажи билетов");
  await expect(area.locator('a[href^="https://muzei-xleb.ru/novosty/"]')).toHaveCount(1);
  await expect(area.locator("img")).toHaveCount(0);
});

test("TZ-147: real night event is visible in source afisha category without pretending CMS approval",async({page})=>{
  await page.goto("/guide/agenda-events/");
  await expect(page.getByRole("region",{name:"Официальный анонс Ночи искусств"}))
    .toContainText("3 ноября 2026 г., 18:00–20:00");
  await expect(page.getByRole("link",{name:"Открыть афишу и архив мероприятий →"}))
    .toHaveAttribute("href","/events/");
});

test("original news and source-based Night Arts event work on 320px",async({page})=>{
  await page.setViewportSize({width:320,height:700});
  for(const route of ["/news/","/events/","/guide/agenda-events/"]){
    await page.goto(route);
    const x=await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth);
    expect(x).toBeLessThanOrEqual(1);
  }
});

test("TZ-135: one chronological feed retains every source article and home shows its first three",async({page})=>{
  await page.goto("/news/");
  const feed=page.getByRole("region",{name:"Лента новостей"});
  const cards=feed.locator("article[data-news-slug]");
  const slugs=await cards.evaluateAll(nodes=>nodes.map(x=>x.getAttribute("data-news-slug")));
  expect(slugs.length).toBe(new Set(slugs).size);
  for(const source of [...recent.articles,...archive.articles]) expect(slugs).toContain(source.slug);
  const dates=await cards.locator('time').evaluateAll(nodes=>nodes.map(x=>x.getAttribute('datetime')||''));
  expect(dates).toEqual([...dates].sort().reverse());
  const firstArchived=feed.locator(`article[data-news-slug="${archive.articles[0].slug}"]`);
  await expect(firstArchived).toContainText("31.08.2026");
  await expect(firstArchived.locator('a[href="https://muzei-xleb.ru/novosty/2026-08-31/sobytiya-v-muzee-s-31-avgusta-po-7-sentyabrya"]')).toHaveCount(1);
  const image=feed.locator('.museum-news-pages img').first();
  await expect(image).toHaveAttribute("src",/^\/media\/museum-source\/[a-f0-9]{64}\.webp$/);
  await expect(image).toHaveAttribute("loading","lazy");
  await expect(page.getByText("Другие публикации из CMS",{exact:true})).toHaveCount(0);
  await page.goto("/");
  const home=page.getByRole("region",{name:"Лента новостей"});
  await expect(home.locator('article[data-news-slug]')).toHaveCount(3);
  expect(await home.locator('article[data-news-slug]').evaluateAll(nodes=>nodes.map(x=>x.getAttribute('data-news-slug')))).toEqual(slugs.slice(0,3));
});
