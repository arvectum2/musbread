import assert from "node:assert/strict";
import test from "node:test";
import {buildNewsFeed} from "./news-feed.ts";
import type {OfficialMuseumNewsItem} from "./official-museum-news";
import type {MuseumEntry} from "./types";
const now=Date.parse("2026-12-25T09:00:00+03:00");
const original=(slug:string,published_on:string,source_url=`https://example.invalid/news/${slug}`):OfficialMuseumNewsItem=>({slug,published_on,source_url,title:`Original ${slug}`,intro:"Fixture intro",html:"<p>Fixture</p>",html_sha256:"synthetic",image_links:[],photos_rights_confirmed:false});
const cms=(slug:string,published_at?:string,type:MuseumEntry["type"]="news"):MuseumEntry=>({type,slug,title:`CMS ${slug}`,h1:null,parent_slug:null,excerpt:"Fixture excerpt",body:"<p>Fixture</p>",seo_title:null,seo_description:null,sort_order:0,published_at});

test("new CMS material first: one chronological feed retains original and archive",()=>{
  const rows=buildNewsFeed([original("recent","2026-12-20")],[original("old","2026-11-01")],[cms("new","2026-12-25T05:30:00Z")],now);
  assert.deepEqual(rows.map(x=>x.slug),["new","recent","old"]);
  assert.deepEqual(rows.map(x=>x.day),["2026-12-25","2026-12-20","2026-11-01"]);
});
test("identical instants sort by stable slug, independent of input order",()=>{
  const t="2026-12-24T10:00:00Z";
  const a=[cms("zeta",t),cms("alpha",t)];
  assert.deepEqual(buildNewsFeed([],[],a,now).map(x=>x.slug),["alpha","zeta"]);
  assert.deepEqual(buildNewsFeed([],[],[...a].reverse(),now).map(x=>x.slug),["alpha","zeta"]);
});
test("archive dedup by slug or normalized original URI without losing provenance",()=>{
  const first=original("original","2026-12-20","https://example.invalid/news/item/");
  const rows=buildNewsFeed([first],[original("alias","2026-12-19","https://example.invalid/news/item"),original("original","2026-12-18"),original("unique","2026-12-17")],[],now);
  assert.deepEqual(rows.map(x=>x.slug),["original","unique"]);
  assert.equal(rows[0].original,first);
});
test("an edited migrated article preserves historical date and link, without a duplicate",()=>{
  const prior=original("overlap","2026-10-01");
  const edit=cms("overlap","2026-12-24T12:00:00Z");
  const rows=buildNewsFeed([], [prior], [edit,cms("new","2026-12-20T12:00:00Z")],now);
  assert.deepEqual(rows.map(x=>x.slug),["new","overlap"]);
  assert.equal(rows[1].day,"2026-10-01"); assert.equal(rows[1].original,prior); assert.equal(rows[1].entry,edit);
});
test("future, invalid or missing publication instants and non-news never enter the feed",()=>{
  const rows=buildNewsFeed([original("future-source","2026-12-26"),original("bad-date","2026-02-30")],[],[
    cms("future","2026-12-25T06:00:01Z"),cms("invalid","none"),cms("missing"),cms("other","2026-12-24T05:00:00Z","page"),cms("boundary","2026-12-25T06:00:00Z")],now);
  assert.deepEqual(rows.map(x=>x.slug),["boundary"]);
});
test("newly published item enters on next snapshot then disappears when omitted by unpublish; originals survive",()=>{
  const old=[original("original","2026-12-20")]; const published=[cms("fresh","2026-12-25T05:00:00Z")];
  assert.deepEqual(buildNewsFeed(old,[],[],now).map(x=>x.slug),["original"]);
  assert.deepEqual(buildNewsFeed(old,[],published,now).map(x=>x.slug),["fresh","original"]);
  assert.deepEqual(buildNewsFeed(old,[],[],now).map(x=>x.slug),["original"]);
});
test("home's first three are the exact first three of the full feed, no source mutation",()=>{
  const source=[original("older","2026-12-20"),original("oldest","2026-11-20")]; const entries=[cms("new","2026-12-25T05:00:00Z"),cms("next","2026-12-24T05:00:00Z")];
  const before=JSON.stringify([source,entries]); const list=buildNewsFeed(source,[],entries,now);
  assert.deepEqual(list.slice(0,3).map(x=>x.slug),["new","next","older"]);
  assert.equal(JSON.stringify([source,entries]),before);
});
test("Moscow day on publication uses timezone not UTC date",()=>{
  const rows=buildNewsFeed([],[],[cms("late","2026-12-24T21:10:00Z")],now);
  assert.equal(rows[0].day,"2026-12-25");
});


test("invalid ISO calendar date such as February 30 is not normalized into a publication",()=>{
  const rows=buildNewsFeed([],[],[cms("invalid-day","2026-02-30T00:00:00.000000Z"),cms("invalid-clock","2026-01-02T24:00:00Z")],now);
  assert.deepEqual(rows,[]);
});
test("date-only, timezone-less or malformed publication fields are not an instant",()=>{
  const rows=buildNewsFeed([],[],[cms("date-only","2026-01-02"),cms("timezone-less","2026-01-02T01:00:00"),cms("malformed","2026-01-02 01:00:00Z")],now);
  assert.deepEqual(rows,[]);
});
test("valid leap day and exact canonical UTC boundary remain valid, future stays excluded",()=>{
  const leap=Date.parse("2028-02-29T21:00:00.000Z");
  const rows=buildNewsFeed([],[],[cms("valid-leap","2028-02-29T20:59:59.000000Z"),cms("boundary","2028-02-29T21:00:00.000000Z"),cms("future","2028-02-29T21:00:01.000000Z"),cms("future-micro","2028-02-29T21:00:00.000001Z"),cms("invalid-common-year","2027-02-29T00:00:00.000000Z")],leap);
  assert.deepEqual(rows.map(x=>x.slug),["boundary","valid-leap"]);
  assert.deepEqual(rows.map(x=>x.day),["2028-03-01","2028-02-29"]);
});
