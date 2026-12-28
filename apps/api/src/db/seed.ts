import { fileURLToPath } from 'node:url';
import { hash } from '@node-rs/argon2';
import { Pool, type PoolClient } from 'pg';
import { loadConfig } from '../config.js';

async function upsertDiocese(client: PoolClient, name: string, code: string): Promise<string> {
  const res = await client.query<{ id: string }>(
    `INSERT INTO dioceses (name, code)
     VALUES ($1, $2)
     ON CONFLICT (upper(code)) DO UPDATE SET name = EXCLUDED.name
     RETURNING id`,
    [name, code],
  );
  return res.rows[0]!.id;
}

async function upsertForane(
  client: PoolClient,
  dioceseId: string,
  name: string,
  code: string,
): Promise<string> {
  const res = await client.query<{ id: string }>(
    `INSERT INTO foranes (diocese_id, name, code)
     VALUES ($1, $2, $3)
     ON CONFLICT (diocese_id, upper(code)) DO UPDATE SET name = EXCLUDED.name
     RETURNING id`,
    [dioceseId, name, code],
  );
  return res.rows[0]!.id;
}

async function upsertChurch(
  client: PoolClient,
  dioceseId: string,
  foraneId: string,
  name: string,
  code: string,
  place: string,
): Promise<string> {
  const res = await client.query<{ id: string }>(
    `INSERT INTO churches (diocese_id, forane_id, name, code, place)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (diocese_id, upper(code)) DO UPDATE SET name = EXCLUDED.name, place = EXCLUDED.place
     RETURNING id`,
    [dioceseId, foraneId, name, code, place],
  );
  return res.rows[0]!.id;
}

async function upsertUser(
  client: PoolClient,
  email: string,
  fullName: string,
  passwordHash: string,
  locale: 'en' | 'ml' = 'en',
): Promise<string> {
  const res = await client.query<{ id: string }>(
    `INSERT INTO users (email, full_name, password_hash, preferred_locale)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (lower(email)) DO UPDATE SET full_name = EXCLUDED.full_name
     RETURNING id`,
    [email.toLowerCase(), fullName, passwordHash, locale],
  );
  return res.rows[0]!.id;
}

async function ensureRoleAssignment(
  client: PoolClient,
  params: {
    userId: string;
    role: string;
    dioceseId: string | null;
    foraneId: string | null;
    churchId: string | null;
    assignedBy: string;
    startsAt?: string;
    endsAt?: string | null;
  },
): Promise<void> {
  const existing = await client.query(
    `SELECT 1 FROM role_assignments
     WHERE user_id = $1
       AND role = $2::staff_role
       AND diocese_id IS NOT DISTINCT FROM $3::uuid
       AND forane_id IS NOT DISTINCT FROM $4::uuid
       AND church_id IS NOT DISTINCT FROM $5::uuid
       AND revoked_at IS NULL
       AND ends_at IS NOT DISTINCT FROM $6::timestamptz`,
    [
      params.userId,
      params.role,
      params.dioceseId,
      params.foraneId,
      params.churchId,
      params.endsAt ?? null,
    ],
  );
  if (existing.rowCount && existing.rowCount > 0) return;

  await client.query(
    `INSERT INTO role_assignments
       (user_id, role, diocese_id, forane_id, church_id, assigned_by, starts_at, ends_at)
     VALUES ($1, $2::staff_role, $3, $4, $5, $6, COALESCE($7::timestamptz, now()), $8::timestamptz)`,
    [
      params.userId,
      params.role,
      params.dioceseId,
      params.foraneId,
      params.churchId,
      params.assignedBy,
      params.startsAt ?? null,
      params.endsAt ?? null,
    ],
  );
}

export async function seedDatabase(connectionString: string): Promise<void> {
  const config = loadConfig();
  const pool = new Pool({ connectionString });
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // System default retention settings
    await client.query(
      `INSERT INTO retention_settings (scope_type, diocese_id)
       VALUES ('system', NULL)
       ON CONFLICT DO NOTHING`,
    );

    // Diocese
    const dioceseId = await upsertDiocese(client, 'Demo Diocese of St. Thomas', 'DIO-DEMO');

    // Two Foranes
    const foraneNorthId = await upsertForane(client, dioceseId, 'Pala Forane', 'FOR-PALA');
    const foraneSouthId = await upsertForane(client, dioceseId, 'Ernakulam Forane', 'FOR-EKM');

    // Four Churches (2 Forane seat churches + 2 parish churches)
    const seatNorthId = await upsertChurch(
      client,
      dioceseId,
      foraneNorthId,
      "St. Thomas Cathedral (Pala Seat)",
      'CH-PALA-01',
      'Pala',
    );
    const parishNorthId = await upsertChurch(
      client,
      dioceseId,
      foraneNorthId,
      "St. Mary's Church",
      'CH-PALA-02',
      'Bharananganam',
    );
    const seatSouthId = await upsertChurch(
      client,
      dioceseId,
      foraneSouthId,
      "St. George Forane Church (Seat)",
      'CH-EKM-01',
      'Ernakulam',
    );
    const parishSouthId = await upsertChurch(
      client,
      dioceseId,
      foraneSouthId,
      'Holy Family Church',
      'CH-EKM-02',
      'Kochi',
    );

    // Attach seat churches to Foranes (Forane seat IS a church record)
    await client.query('UPDATE foranes SET seat_church_id = $1 WHERE id = $2', [
      seatNorthId,
      foraneNorthId,
    ]);
    await client.query('UPDATE foranes SET seat_church_id = $1 WHERE id = $2', [
      seatSouthId,
      foraneSouthId,
    ]);

    // Hash dev passwords with Argon2id
    const adminHash = await hash(config.SEED_ADMIN_PASSWORD);
    const demoHash = await hash(config.SEED_DEMO_PASSWORD);

    const superAdminId = await upsertUser(
      client,
      config.SEED_ADMIN_EMAIL,
      'System Super Admin',
      adminHash,
      'en',
    );
    const dioceseApproverId = await upsertUser(
      client,
      'diocese@sslms.local',
      'Fr. Joseph Matthew (Diocese Approver)',
      demoHash,
      'en',
    );
    const foraneVicarNorthId = await upsertUser(
      client,
      'forane.pala@sslms.local',
      'Fr. Thomas Kurian (Pala Forane Vicar)',
      demoHash,
      'ml',
    );
    const foraneVicarSouthId = await upsertUser(
      client,
      'forane.ekm@sslms.local',
      'Fr. Antony George (Ernakulam Forane Vicar)',
      demoHash,
      'en',
    );
    const churchVicarNorthId = await upsertUser(
      client,
      'vicar.stmarys@sslms.local',
      "Fr. Sebastian Paul (St. Mary's Vicar)",
      demoHash,
      'ml',
    );
    const librarianNorthId = await upsertUser(
      client,
      'librarian.stmarys@sslms.local',
      "Mary Thomas (St. Mary's Librarian)",
      demoHash,
      'en',
    );
    const churchVicarSouthId = await upsertUser(
      client,
      'vicar.holyfamily@sslms.local',
      'Fr. Paul Varghese (Holy Family Vicar)',
      demoHash,
      'en',
    );

    await ensureRoleAssignment(client, {
      userId: superAdminId,
      role: 'super_admin',
      dioceseId: null,
      foraneId: null,
      churchId: null,
      assignedBy: superAdminId,
    });
    await ensureRoleAssignment(client, {
      userId: dioceseApproverId,
      role: 'diocese_approver',
      dioceseId,
      foraneId: null,
      churchId: null,
      assignedBy: superAdminId,
    });
    // Forane vicar also holds church_vicar for the Forane seat church
    await ensureRoleAssignment(client, {
      userId: foraneVicarNorthId,
      role: 'forane_vicar',
      dioceseId,
      foraneId: foraneNorthId,
      churchId: null,
      assignedBy: dioceseApproverId,
    });
    await ensureRoleAssignment(client, {
      userId: foraneVicarNorthId,
      role: 'church_vicar',
      dioceseId,
      foraneId: foraneNorthId,
      churchId: seatNorthId,
      assignedBy: dioceseApproverId,
    });
    await ensureRoleAssignment(client, {
      userId: foraneVicarSouthId,
      role: 'forane_vicar',
      dioceseId,
      foraneId: foraneSouthId,
      churchId: null,
      assignedBy: dioceseApproverId,
    });
    await ensureRoleAssignment(client, {
      userId: foraneVicarSouthId,
      role: 'church_vicar',
      dioceseId,
      foraneId: foraneSouthId,
      churchId: seatSouthId,
      assignedBy: dioceseApproverId,
    });
    await ensureRoleAssignment(client, {
      userId: churchVicarNorthId,
      role: 'church_vicar',
      dioceseId,
      foraneId: foraneNorthId,
      churchId: parishNorthId,
      assignedBy: dioceseApproverId,
    });
    // Historical ended posting to verify transfer history
    await ensureRoleAssignment(client, {
      userId: churchVicarNorthId,
      role: 'church_vicar',
      dioceseId,
      foraneId: foraneSouthId,
      churchId: parishSouthId,
      assignedBy: dioceseApproverId,
      startsAt: '2024-01-01T00:00:00Z',
      endsAt: '2025-01-01T00:00:00Z',
    });
    await ensureRoleAssignment(client, {
      userId: librarianNorthId,
      role: 'librarian',
      dioceseId,
      foraneId: foraneNorthId,
      churchId: parishNorthId,
      assignedBy: churchVicarNorthId,
    });
    await ensureRoleAssignment(client, {
      userId: churchVicarSouthId,
      role: 'church_vicar',
      dioceseId,
      foraneId: foraneSouthId,
      churchId: parishSouthId,
      assignedBy: dioceseApproverId,
    });

    await client.query('COMMIT');
    console.log('Seed completed cleanly.');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const config = loadConfig();
  seedDatabase(config.MIGRATOR_DATABASE_URL).catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  });
}
