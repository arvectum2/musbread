<?php

namespace App\Console\Commands;

use App\Support\MuseumVideoUrlPolicy;
use App\Models\MuseumEvent;
use App\Models\MuseumEntry;
use App\Models\MuseumSection;
use App\Models\MuseumFixedPageSeo;
use App\Models\MuseumVisitorContacts;
use App\Support\MuseumDocumentInspector;
use App\Support\MuseumPublishedSections;
use App\Support\MuseumSnapshotPreflight;
use App\Support\MuseumSnapshotSerializer;
use App\Support\MuseumStaticAssetPublisher;
use App\Support\MuseumSnapshotStagedCommit;
use Illuminate\Console\Command;

class ExportMuseumSnapshot extends Command
{
    protected $signature = 'museum:export {--output= : Path to generated JSON} {--manifest= : Path to integrity manifest} {--media-output-dir= : Destination for static WebP assets} {--document-output-dir= : Destination for downloadable approved documents} {--preflight-strict : Abort before writing when public-ready entries or events have critical editorial issues} {--review-pack= : Require an unchanged full admin review JSON before generating output}';
    protected $description = 'Publish approved CMS content into an offline static-site snapshot';

    public function handle(): int
    {
        // The verifier performs a nested ephemeral museum:export. Capture the
        // operator's destinations BEFORE that invocation, otherwise Laravel's
        // shared command instance may replace this call's bound options.
        $reviewPack = $this->option('review-pack');
        $preflightStrict = (bool) $this->option('preflight-strict');
        // Derive a canonical-looking sibling path without dot segments.
        // The staged-commit guard intentionally rejects '..' and symlinked
        // parents; do not weaken that security boundary to accommodate
        // base_path('../web') on Linux CI or museum production.
        $webRoot = dirname(base_path()).'/web';
        $output = $this->option('output') ?: $webRoot.'/src/data/published.json';
        $manifest = $this->option('manifest') ?: $webRoot.'/public/snapshot-manifest.json';
        $mediaDir = $this->option('media-output-dir') ?: $webRoot.'/public/media';
        $documentDir = $this->option('document-output-dir') ?: $webRoot.'/public/documents';

        if ($reviewPack !== null) {
            $result = app(\App\Support\MuseumReviewPackVerifier::class)
                ->verify((string) $reviewPack);
            if (! $result['ok']) {
                $this->error('Экспорт остановлен до записи файлов: '.$result['message'].' ['.$result['code'].']');
                return self::FAILURE;
            }
        }
        if ($preflightStrict
            && app(\App\Support\MuseumContentPreflight::class)->report()['errors'] > 0) {
            $this->error('Предпубликационная проверка выявила критические ошибки. Экспорт не выполнялся. См. museum:preflight.');
            return self::FAILURE;
        }
        // Fail before ANY generated files are touched, including media/documents.
        // Opt-in only: existing pre-contract fixture export is unchanged.
        try {
            $approvedSet = app(\App\Support\MuseumExplicitApprovalGate::class)->capture();
        } catch (\RuntimeException $exception) {
            $this->error('Approval gate denied export: '.$exception->getMessage());
            return self::FAILURE;
        }
        // All generated assets live in private CMS staging until approval
        // has been checked again. Failed exports never prune public directories.
        $transaction = app(MuseumSnapshotStagedCommit::class);
        $stage = $transaction->begin();
        $destinationMediaDir = $mediaDir;
        $destinationDocumentDir = $documentDir;
        $mediaDir = $stage.'/media';
        $documentDir = $stage.'/documents';
        try {
            $mediaFiles = [];
            $documentFiles = [];
            $inspector = app(MuseumDocumentInspector::class);
            $assets = app(MuseumStaticAssetPublisher::class);

            // A section is public only when all its ancestors are approved as well.
            // No editing rights, user emails or permission mappings leave the CMS.
            $allSections = MuseumSection::query()->orderByRaw('CASE WHEN parent_id IS NULL THEN 0 ELSE 1 END')->orderBy('sort_order')->orderBy('slug')->get();
            $byId = $allSections->keyBy('id');
            $publishedSections = MuseumPublishedSections::filter($allSections);
            $approvedIds = $publishedSections->modelKeys();
            $publicEvents = MuseumEvent::query()->public()->with(['relatedEntries', 'section', 'coverMedia.entry'])
                ->orderBy('starts_at')->orderBy('slug')->get()
                ->filter(static fn (MuseumEvent $event) =>
                    $event->museum_section_id === null || in_array($event->museum_section_id, $approvedIds, true));
            $sections = $publishedSections->map(static fn (MuseumSection $section) => [
                'slug' => $section->slug,
                'title' => $section->title,
                'parent_slug' => $section->parent_id === null ? null : $byId->get($section->parent_id)?->slug,
                'sort_order' => $section->sort_order,
                'legacy_path' => $section->legacy_path,
                // Add only filled optional fields: old seed JSON remains stable
                // and empty placeholders cannot override the page's fallback.
                ...array_filter([
                    'h1' => $section->h1,
                    'seo_title' => $section->seo_title,
                    'seo_description' => $section->seo_description,
                ], static fn ($value): bool => trim((string) $value) !== ''),
            ])->values()->all();

            $publicEntries = MuseumEntry::query()
                ->public()
                ->orderBy('type')
                ->orderBy('sort_order')
                ->orderBy('slug')
                ->with(['media', 'videos', 'documents', 'section', 'relatedEntries', 'linkedEvents'])
                ->get()
                ->filter(static fn (MuseumEntry $entry) =>
                    $entry->museum_section_id === null || in_array($entry->museum_section_id, $approvedIds, true));

            // Check every public entry before generated media/documents are touched.
            app(MuseumSnapshotPreflight::class)->validate($publicEntries);

            // Resolve relation links ONLY among approved public records (including
            // the section ancestor check). IDs and CMS pivot rows stay private.
            $entryById = $publicEntries->keyBy('id');
            $eventById = $publicEvents->keyBy('id');
            $typePaths = [
                'page' => 'museum', 'news' => 'news', 'excursion' => 'excursions',
                'exhibition' => 'exhibitions', 'document' => 'documents',
            ];
            $entryLink = static function (MuseumEntry $candidate) use ($typePaths): ?array {
                if (! isset($typePaths[$candidate->type])
                    || ! preg_match('/^[a-z0-9]+(?:-[a-z0-9]+)*$/D', $candidate->slug)) return null;
                return [
                    'type' => $candidate->type, 'title' => $candidate->title,
                    'href' => '/'.$typePaths[$candidate->type].'/'.$candidate->slug.'/',
                ];
            };
            $publicLinks = static function ($related, $byId, $link): array {
                return $related->filter(static fn ($candidate) => $byId->has($candidate->id))
                    ->sortBy(static fn ($candidate) => $candidate->title.'|'.$candidate->id)
                    ->map($link)->filter()->values()->all();
            };
            $eventLink = static function (MuseumEvent $event): ?array {
                if (! preg_match('/^[a-z0-9]+(?:-[a-z0-9]+)*$/D', $event->slug)) return null;
                return ['title' => $event->title, 'href' => '/events/'.$event->slug.'/'];
            };

            $events = $publicEvents->map(static function (MuseumEvent $event) use ($entryById, $entryLink, $publicLinks): array {
                $out = [
                    'slug' => $event->slug, 'title' => $event->title,
                    ...array_filter([
                        'h1' => $event->h1,
                        'seo_title' => $event->seo_title,
                        'seo_description' => $event->seo_description,
                    ], static fn ($value): bool => trim((string) $value) !== ''),
                    'category' => $event->category,
                    'date' => $event->starts_at->format('Y-m-d'),
                    'excerpt' => $event->excerpt, 'body' => $event->body,
                ];
                // A manually selected cover may be exported ONLY if the owner
                // entry is in the SAME approved public snapshot and same
                // editorial section. A withdrawn/draft entry cannot leak an
                // image into the event page, however stale the foreign key.
                $cover=$event->coverMedia;
                if ($cover!==null && !$cover->source_rights_pending && $cover->entry!==null
                    && $entryById->has($cover->museum_entry_id)
                    && $cover->entry->museum_section_id===$event->museum_section_id
                    && preg_match('/^[a-f0-9]{64}$/D',$cover->sha256)) {
                    $out['cover_image'] = [
                        'src'=>'/media/'.$cover->sha256.'.webp',
                        'alt'=>$cover->alt,
                        'width'=>$cover->width,'height'=>$cover->height,
                        'caption'=>$cover->caption,
                        ...($cover->long_description!==null && trim($cover->long_description)!==''
                            ? ['long_description'=>$cover->long_description] : []),
                    ];
                }
                // Section assignment exists only when specified; legacy JSON remains compatible.
                if ($event->section !== null) $out['section_slug'] = $event->section->slug;
                // Preserve stable snapshot hashes and old contracts for one-day events.
                if ($event->ends_at !== null) $out['ends_on'] = $event->ends_at->format('Y-m-d');
                $related = $publicLinks($event->relatedEntries, $entryById, $entryLink);
                if ($related !== []) $out['related_entries'] = $related;
                return $out;
            })->all();

            $entries = $publicEntries
                ->map(function (MuseumEntry $entry) use (&$mediaFiles, &$documentFiles, $mediaDir, $documentDir, $inspector,
                    $entryById, $eventById, $entryLink, $eventLink, $publicLinks, $assets): array {
                    $images = $assets->publishImages($entry, $mediaDir, $mediaFiles);

                    // Editor inserts [[museum-video:code]] as a standalone
                    // WYSIWYG paragraph. Unapproved/missing media must fail a
                    // publication, never become an uncontrolled third-party iframe.
                    $usedCodes = [];
                    preg_match_all('/\\[\\[museum-video:([a-z0-9]+(?:-[a-z0-9]+)*)\\]\\]/D',
                        (string) $entry->body, $matches);
                    foreach ($matches[1] as $code) $usedCodes[$code] = true;
                    $videos = [];
                    foreach ($entry->videos as $video) {
                        if ($video->status !== 'published' || !isset($usedCodes[$video->code])) continue;
                        $safe = MuseumVideoUrlPolicy::safeEmbed((string)$video->embed_url);
                        if ($safe === null || $safe !== $video->embed_url
                            || !MuseumVideoUrlPolicy::sourceValid((string)$video->source_url)
                            || !$video->rights_confirmed
                            || mb_strlen(trim((string)$video->transcript)) < 60) {
                            throw new \RuntimeException('Editorial video validation failed for material '.$entry->slug);
                        }
                        $videos[] = [
                            'code' => $video->code, 'title' => $video->title,
                            'embed_url' => $safe, 'source_url' => $video->source_url,
                            'transcript' => $video->transcript,
                        ];
                        unset($usedCodes[$video->code]);
                    }
                    if($usedCodes !== [] || preg_match('/\\[\\[museum-video:/D', (string)$entry->body)
                        && count($matches[0]) !== substr_count((string)$entry->body,'[[museum-video:')) {
                        throw new \RuntimeException('A video token is invalid or not approved for '.$entry->slug);
                    }
                    $documents = $assets->publishDocuments(
                        $entry, $documentDir, $inspector, $documentFiles
                    );

                    return array_filter([
                    'type' => $entry->type,
                    'slug' => $entry->slug,
                    'title' => $entry->title,
                    'h1' => $entry->h1,
                    'parent_slug' => $entry->parent_slug,
                    'section_slug' => $entry->section?->slug,
                    'excerpt' => $entry->excerpt,
                    'body' => $entry->body,
                    'seo_title' => $entry->seo_title,
                    'seo_description' => $entry->seo_description,
                    'sort_order' => $entry->sort_order,
                    ...($entry->type === 'news' ? ['published_at' => $entry->published_at?->toISOString()] : []),
                    'related_entries' => $publicLinks($entry->relatedEntries, $entryById, $entryLink),
                    'related_events' => $publicLinks($entry->linkedEvents, $eventById, $eventLink),
                    'media' => $images,
                    'videos' => $videos,
                    'documents' => $documents,
                    'translations' => trim((string) $entry->title_en) !== ''
                        && trim((string) $entry->body_en) !== '' ? [
                            'en' => [
                                'title' => $entry->title_en,
                                'excerpt' => $entry->excerpt_en,
                                'body' => $entry->body_en,
                                ...($entry->h1_en !== null && trim($entry->h1_en) !== '' ? ['h1' => $entry->h1_en] : []),
                                'seo_title' => $entry->seo_title_en,
                                'seo_description' => $entry->seo_description_en,
                            ],
                        ] : null,
                ], static function ($value, $key): bool {
                    if (in_array($key, ['media', 'videos', 'documents', 'related_entries', 'related_events'], true)) return count($value) > 0;
                    if ($key === 'section_slug' || $key === 'translations') return $value !== null;
                    return true;
                }, ARRAY_FILTER_USE_BOTH);
                })->values()->all();

            // Public files are NEVER pruned before the final editorial recheck.
            // Staging starts empty; the transaction derives withdrawn SHA assets
            // from the final manifest only after approval succeeds.

            // Public export intentionally excludes draft/private properties, role info and PII.
            $data = [
                'schema_version' => 1,
                'site' => [
                    'name' => 'Музей Хлеба',
                    'subtitle' => 'Демонстрационная версия · концепция не утверждена',
                    'description' => 'Предконтрактный прототип информационного сайта музея.',
                ],
                'events' => $events,
                'entries' => $entries,
            ];
            // Official visitor contact facts are a single complete, approved
            // CMS-owned card. Never export draft details or split-brain mixed
            // reference/CMS values. Legacy fixture export remains unchanged.
            $visitorContacts = MuseumVisitorContacts::query()
                ->where('scope','primary')->where('status','published')->first();
            if ($visitorContacts !== null) {
                // Reapply server-side validation to records imported before the
                // current form rules, so no partial contact card is published.
                foreach (MuseumVisitorContacts::FACTS as $field) {
                    if (trim((string)$visitorContacts->$field)==='') {
                        throw new \RuntimeException('Incomplete approved visitor contacts: '.$field);
                    }
                }
                $data['visitor_contacts'] = collect(MuseumVisitorContacts::FACTS)
                    ->mapWithKeys(static fn(string $field):array=>[$field=>$visitorContacts->$field])->all();
            }
            // Preserve the original schema for fixture parity when the seed is absent.
            // CMS-controlled navigation becomes authoritative once sections are created.
            if ($allSections->isNotEmpty()) {
                $data['sections'] = $sections;
            }
            // Fixed page metadata is optional. Do not duplicate content entry
            // SEO: entries and event pages have their own editorial owners.
            $fixedSeo = MuseumFixedPageSeo::query()->where('status', 'published')
                ->orderBy('path')->get()->mapWithKeys(static fn (MuseumFixedPageSeo $page) => [
                    $page->path => array_filter([
                        'h1' => $page->h1,
                        'seo_title' => $page->seo_title,
                        'seo_description' => $page->seo_description,
                    ], static fn ($value): bool => trim((string) $value) !== ''),
                ])->filter(static fn (array $values): bool => $values !== [])->all();
            if ($fixedSeo !== []) $data['fixed_page_seo'] = $fixedSeo;

            // Canonical JSON + SHA manifest must match the Python fixture exporter
            // byte for byte. Do not expose raw CMS attributes in either artifact.
            $serializer = app(MuseumSnapshotSerializer::class);
            $payload = $serializer->encode($data);
            $manifestData = $serializer->manifest(
                $payload, $mediaFiles, $documentFiles, count($events), count($entries),
                $allSections->isNotEmpty() ? count($sections) : null
            );

            // Detect edits/attachment changes occurring during snapshot construction.
            // This is a second safety check, not a substitute for an immutable DB snapshot.
            try {
                app(\App\Support\MuseumExplicitApprovalGate::class)->assertUnchanged($approvedSet);
            } catch (\RuntimeException $exception) {
                $this->error('Approval gate denied export after snapshot build: '.$exception->getMessage());
                return self::FAILURE;
            }
            // Apply approved files only now; errors during promotion trigger
            // file-level rollback to the previous snapshot and manifest.
            if (file_put_contents($stage.'/published.json', $payload, LOCK_EX) === false
                || file_put_contents($stage.'/snapshot-manifest.json', $manifestData, LOCK_EX) === false) {
                throw new \RuntimeException('Cannot write prepared JSON into private stage');
            }
            $transaction->commit(
                $stage, $output, $manifest,
                $destinationMediaDir, $destinationDocumentDir, $mediaFiles, $documentFiles
            );
        } finally {
            $transaction->cleanup($stage);
        }
        $this->info('Published '.count($events).' events and '.count($entries).' entries; SHA-256='.hash('sha256', $payload));
        return self::SUCCESS;
    }
}
