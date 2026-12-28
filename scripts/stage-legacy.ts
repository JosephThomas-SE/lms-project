import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeSearchText, sanitizeSpreadsheetCell } from '../packages/shared/dist/index.js';

interface LegacyBookRecord {
  Bid: number;
  BookName: string;
  Author?: string;
  Genre?: string;
  Price?: number | null;
  libraryNumber?: string;
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const inputPath = path.join(repoRoot, 'src', 'data', 'books.json');
const outDir = path.join(repoRoot, 'staging');
const outPath = path.join(outDir, 'books_json_staging.csv');

const KNOWN_AUTHOR_NOTES: Record<number, string> = {
  3: 'Check typo vs PDF register: ഫാ. ഡെസ്. എം. മൂഴൂർ vs ഫാ. സെഡ്. എം. മൂഴൂർ',
  11: 'Author field contains place name (പാലാരിവട്ടം)',
  47: 'Author field contains category description (ബൈബിൾ കഥ)',
  34: 'Spelling variant: കല്ലറങ്ങാട് vs കല്ലറങ്ങാട്ട് (Bid 12, 17)',
};

function csvCell(v: unknown): string {
  const s = sanitizeSpreadsheetCell(v);
  return `"${s.replaceAll('"', '""')}"`;
}

async function main() {
  const raw = await fs.readFile(inputPath, 'utf8');
  const records = JSON.parse(raw) as LegacyBookRecord[];

  const groupCounts = new Map<string, number>();
  for (const r of records) {
    const key = `${normalizeSearchText(r.BookName)}::${normalizeSearchText(r.Author ?? '')}`;
    groupCounts.set(key, (groupCounts.get(key) ?? 0) + 1);
  }

  const header = [
    'source_type',
    'source_ref',
    'legacy_bid',
    'accession_code',
    'title',
    'author',
    'language',
    'category',
    'age_group',
    'replacement_price_inr',
    'duplicate_group_size',
    'needs_review',
    'review_notes',
  ];

  const rows = records.map((r) => {
    const key = `${normalizeSearchText(r.BookName)}::${normalizeSearchText(r.Author ?? '')}`;
    const dupCount = groupCounts.get(key) ?? 1;
    const notes: string[] = [];
    if (!r.libraryNumber) notes.push('Generated accession code from Bid (legacy libraryNumber missing)');
    if (!r.Author || !r.Author.trim()) notes.push('Blank author in legacy JSON');
    if (dupCount > 1) notes.push(`Duplicate title/author group (${dupCount} copies)`);
    if (KNOWN_AUTHOR_NOTES[r.Bid]) notes.push(KNOWN_AUTHOR_NOTES[r.Bid]!);

    const accessionCode = r.libraryNumber?.trim() || `SSLMS-LEGACY-${String(r.Bid).padStart(4, '0')}`;
    const needsReview = !r.Author?.trim() || !!KNOWN_AUTHOR_NOTES[r.Bid] || dupCount > 1;

    return [
      'books_json',
      `books.json:Bid=${r.Bid}`,
      r.Bid,
      accessionCode,
      r.BookName,
      r.Author ?? '',
      'ml',
      r.Genre ?? 'പലവക',
      'All Ages',
      r.Price ?? '',
      dupCount,
      needsReview ? 'true' : 'false',
      notes.join('; '),
    ]
      .map(csvCell)
      .join(',');
  });

  await fs.mkdir(outDir, { recursive: true });
  await fs.writeFile(outPath, `\uFEFF${[header.join(','), ...rows].join('\n')}\n`, 'utf8');

  console.log(`Staged ${records.length} records -> ${path.relative(repoRoot, outPath)}`);
  console.log(
    `Unique (title_normalized, author_normalized) groups: ${groupCounts.size}`,
  );
}

main().catch((err) => {
  console.error('Staging failed:', err);
  process.exit(1);
});
