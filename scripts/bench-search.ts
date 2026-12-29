import { performance } from 'node:perf_hooks';
import { Pool } from 'pg';
import { loadConfig } from '../apps/api/src/config.js';
import { normalizeSearchText } from '../packages/shared/dist/index.js';

/**
 * Benchmarks Malayalam + English catalog search with 100,000 synthetic copies.
 * Runs inside a rolled-back transaction or cleans up explicitly so dev/test data stays pristine.
 */
async function main() {
  const config = loadConfig();
  const pool = new Pool({ connectionString: config.MIGRATOR_DATABASE_URL });
  const client = await pool.connect();

  try {
    console.log('Preparing 100,000 synthetic copies benchmark...');
    await client.query('BEGIN');

    const churchRes = await client.query<{
      id: string;
      diocese_id: string;
      forane_id: string;
    }>(`SELECT id, diocese_id, forane_id FROM churches LIMIT 1`);
    const ch = churchRes.rows[0];
    if (!ch) throw new Error('No seeded church found. Run npm run db:seed first.');

    // Insert 5,000 synthetic titles (20 copies each = 100,000 copies)
    const sampleTitles = [
      ['ബൈബിൾ പഠനം വാല്യം', 'ഡോ. തോമസ്'],
      ['ആധ്യാത്മിക യാത്ര', 'ഫാ. മാത്യു'],
      ['കഥകൾ നാടകങ്ങൾ', 'ജോർജ്'],
      ['Gospel Reflections Vol', 'Fr. Joseph'],
      ['Bits Of Success Edition', 'Rev. Paul'],
    ];

    const titleIds: string[] = [];
    const batchValues: string[] = [];
    const params: unknown[] = [];
    let p = 1;
    for (let i = 0; i < 5000; i++) {
      const [baseTitle, baseAuthor] = sampleTitles[i % sampleTitles.length]!;
      const title = `${baseTitle} ${i}`;
      const author = `${baseAuthor} ${i % 50}`;
      batchValues.push(
        `($${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, 'ml', 'സുവിശേഷ ഗ്രന്ഥങ്ങൾ', 'All Ages')`,
      );
      params.push(
        ch.diocese_id,
        ch.forane_id,
        ch.id,
        title,
        normalizeSearchText(title),
        author,
        normalizeSearchText(author),
      );
    }
    const insTitles = await client.query<{ id: string }>(
      `INSERT INTO titles (diocese_id, forane_id, church_id, title, title_normalized, author, author_normalized, language, category, age_group)
       VALUES ${batchValues.join(',')}
       RETURNING id`,
      params,
    );
    for (const r of insTitles.rows) titleIds.push(r.id);

    // Generate 20 copies per title = 100,000 copies via fast SQL generate_series
    await client.query(
      `INSERT INTO copies (title_id, diocese_id, forane_id, church_id, accession_code, qr_token, condition, status)
       SELECT t_id, $2, $3, $4,
              'BENCH-' || t_ord || '-' || cp_num,
              'BENCH-QR-' || t_ord || '-' || cp_num,
              'good'::copy_condition,
              CASE WHEN cp_num % 5 = 0 THEN 'lent_local'::copy_status ELSE 'available'::copy_status END
       FROM unnest($1::uuid[]) WITH ORDINALITY AS u(t_id, t_ord)
       CROSS JOIN generate_series(1, 20) AS cp_num`,
      [titleIds, ch.diocese_id, ch.forane_id, ch.id],
    );

    const totalRes = await client.query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM copies`);
    console.log(`Total copies in benchmark tx: ${totalRes.rows[0]?.cnt}`);

    await client.query('ANALYZE titles;');
    await client.query('ANALYZE copies;');

    const queries = [
      { label: 'Malayalam trigram substring (ബൈബിൾ)', q: normalizeSearchText('ബൈബിൾ') },
      { label: 'Malayalam legacy ZWJ (ബൈബിള്‍ പഠനം)', q: normalizeSearchText('ബൈബി\u0D33\u0D4D\u200D പഠനം') },
      { label: 'Malayalam author (തോമസ്)', q: normalizeSearchText('തോമസ്') },
      { label: 'English title (Bits Of Success)', q: normalizeSearchText('Bits Of Success') },
    ];

    const timings: number[] = [];
    for (const test of queries) {
      for (let run = 0; run < 5; run++) {
        const start = performance.now();
        const res = await client.query(
          `SELECT * FROM fn_cross_church_availability($1, NULL, $2, '', '', '', true, 30)`,
          [ch.diocese_id, test.q],
        );
        const ms = performance.now() - start;
        timings.push(ms);
        if (run === 4) {
          console.log(`  ${test.label}: ${ms.toFixed(1)} ms (${res.rowCount} rows)`);
        }
      }
    }

    timings.sort((a, b) => a - b);
    const p50 = timings[Math.floor(timings.length * 0.5)]!;
    const p95 = timings[Math.floor(timings.length * 0.95)]!;
    console.log(`Summary across ${timings.length} runs -> p50: ${p50.toFixed(1)} ms, p95: ${p95.toFixed(1)} ms`);

    if (p95 >= 1000) {
      throw new Error(`FAIL: p95 latency ${p95.toFixed(1)}ms exceeded 1000ms target`);
    }
    console.log('PASS: Search p95 is strictly under 1,000 ms with 100,000 copies.');
  } finally {
    await client.query('ROLLBACK');
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error('Benchmark failed:', err);
  process.exit(1);
});
