import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
const read=(relative:string)=>readFileSync(new URL(relative,import.meta.url),"utf8");
test("CMS exports a real publication instant (not update or event date)",()=>{
  const exporter=read("../../../cms/app/Console/Commands/ExportMuseumSnapshot.php");
  assert.match(exporter,/\['published_at' => \$entry->published_at\?->toISOString\(\)\]/);
});
test("news section delegates ALL cards to the unified feed, not a second CMS list",()=>{
  const section=read("../app/(ru)/[section]/page.tsx");
  assert.match(section,/const entries = section===\"news\" \? \[\] : entriesInSection\(section\)/);
  assert.doesNotMatch(section,/Другие публикации из CMS/);
});
test("home and news index use the same source component for latest three cards",()=>{
  const home=read("../app/(ru)/page.tsx");
  const component=read("../components/OfficialMuseumNews.tsx");
  assert.match(home,/<OfficialMuseumNews limit=\{3\}\/>/);
  assert.match(component,/buildNewsFeed\(/);
});

test("public news date is checked against the approved CMS model without weakening field guards",()=>{
  const verifier=read("../../../cms/app/Support/MuseumExportContentVerifier.php");
  assert.match(verifier,/\$model->published_at\?->toISOString\(\)/);
  assert.match(verifier,/\(\$row\['published_at'\] \?\? null\) !== \$expectedPublishedAt/);
  assert.match(verifier,/Export contains unexpected public-schema fields/);
  assert.match(verifier,/Exported content lacks current explicit approval/);
});
