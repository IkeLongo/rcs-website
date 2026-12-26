-- PRODUCTION read-only verification. Compare with the saved production
-- preflight output while all database writers remain paused.
SET time_zone = '+00:00';
SELECT DATABASE() AS selected_database, VERSION() AS server_version, @@server_uuid AS server_uuid,
       CURRENT_USER() AS authenticated_account;

-- Must be empty; the migration normally removes its bootstrap procedure.
SELECT routine_name, routine_type
FROM information_schema.routines
WHERE routine_schema = 'rivercity_db' AND routine_name = 'rcc_migrate_contacts_v1';

SELECT COUNT(*) AS contact_rows,
       COUNT(DISTINCT email) AS distinct_emails,
       COUNT(*) - COUNT(DISTINCT email) AS excess_rows
FROM rivercity_db.contacts;

SELECT COUNT(*) AS duplicate_groups
FROM (
  SELECT email FROM rivercity_db.contacts
  GROUP BY email HAVING COUNT(*) > 1
) AS duplicates;

-- Reconstruct eligibility, mappings and the latest-record merge independently
-- from the complete archive. No contact values are returned.
WITH eligible AS (
  SELECT a.*,
         MIN(id) OVER (PARTITION BY email) AS expected_canonical_id,
         MIN(created_at) OVER (PARTITION BY email) AS earliest_created_at,
         ROW_NUMBER() OVER (PARTITION BY email ORDER BY created_at DESC, id DESC) AS recent_rank
  FROM rivercity_db.contact_legacy_archive AS a
  WHERE email IS NOT NULL AND REGEXP_LIKE(
    email,
    '^[A-Za-z0-9_+%-]+([.][A-Za-z0-9_+%-]+)*@[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?([.][A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*[.][A-Za-z]{2,63}$',
    'c'
  ) AND NOT REGEXP_LIKE(email, '[[:space:]]', 'c')
    AND CHAR_LENGTH(SUBSTRING_INDEX(email, '@', 1)) <= 64
)
SELECT COUNT(*) AS archived_rows,
       COALESCE(SUM(e.id IS NULL), 0) AS excluded_rows,
       COALESCE(SUM(e.id = e.expected_canonical_id), 0) AS retained_rows,
       COALESCE(SUM(e.id <> e.expected_canonical_id), 0) AS merged_rows,
       COALESCE(SUM(
         NOT (a.canonical_contact_id <=> e.expected_canonical_id)
         OR NOT (a.migration_disposition <=> CASE
           WHEN e.id IS NULL THEN 'excluded'
           WHEN e.id = e.expected_canonical_id THEN 'retained' ELSE 'merged' END)
       ), 0) AS mapping_or_disposition_mismatches,
       COALESCE(SUM((e.id IS NULL OR e.id <> e.expected_canonical_id)
                    AND active_original.id IS NOT NULL), 0) AS removed_ids_still_active,
       COALESCE(SUM(e.id IS NOT NULL AND canonical.id IS NULL), 0) AS missing_canonical_rows,
       COALESCE(SUM(e.recent_rank = 1 AND (
         canonical.id IS NULL OR original.id IS NULL
         OR NOT (BINARY canonical.name <=> BINARY e.name)
         OR NOT (BINARY canonical.phone <=> BINARY e.phone)
         OR NOT (BINARY canonical.company <=> BINARY e.company)
         OR NOT (canonical.created_at <=> e.earliest_created_at)
         OR NOT (BINARY canonical.email <=> BINARY original.email)
         OR NOT (BINARY canonical.source <=> BINARY original.source)
         OR NOT (BINARY canonical.status <=> BINARY original.status)
       )), 0) AS canonical_value_mismatches
FROM rivercity_db.contact_legacy_archive AS a
LEFT JOIN eligible AS e ON e.id = a.id
LEFT JOIN rivercity_db.contacts AS active_original ON active_original.id = a.id
LEFT JOIN rivercity_db.contacts AS canonical ON canonical.id = e.expected_canonical_id
LEFT JOIN rivercity_db.contact_legacy_archive AS original ON original.id = e.expected_canonical_id;

SELECT COUNT(*) AS inquiry_rows,
       COALESCE(SUM(c.id IS NULL), 0) AS orphaned_inquiries
FROM rivercity_db.contact_inquiries AS i
LEFT JOIN rivercity_db.contacts AS c ON c.id = i.contact_id;

SELECT table_name, engine, table_collation
FROM information_schema.tables
WHERE table_schema = 'rivercity_db'
  AND table_name IN ('contacts', 'contact_legacy_archive', 'contact_inquiries')
ORDER BY table_name;

SELECT table_name, column_name, column_type, is_nullable, column_default, collation_name, extra
FROM information_schema.columns
WHERE table_schema = 'rivercity_db'
  AND table_name IN ('contacts', 'contact_legacy_archive', 'contact_inquiries')
ORDER BY table_name, ordinal_position;

SELECT table_name, constraint_name, constraint_type
FROM information_schema.table_constraints
WHERE table_schema = 'rivercity_db'
  AND table_name IN ('contacts', 'contact_legacy_archive', 'contact_inquiries')
ORDER BY table_name, constraint_name;

SELECT table_name, index_name, non_unique, seq_in_index, column_name, sub_part
FROM information_schema.statistics
WHERE table_schema = 'rivercity_db'
  AND table_name IN ('contacts', 'contact_legacy_archive', 'contact_inquiries')
ORDER BY table_name, index_name, seq_in_index;

SELECT table_schema, table_name, constraint_name, column_name,
       referenced_table_schema, referenced_table_name, referenced_column_name
FROM information_schema.key_column_usage
WHERE referenced_table_schema = 'rivercity_db'
  AND referenced_table_name = 'contacts'
ORDER BY table_schema, table_name, constraint_name, ordinal_position;

SHOW CREATE TABLE rivercity_db.contacts;
SHOW CREATE TABLE rivercity_db.contact_legacy_archive;
SHOW CREATE TABLE rivercity_db.contact_inquiries;

SELECT t.table_name, t.engine, t.table_collation,
       (SELECT COUNT(*) FROM information_schema.columns AS c
        WHERE c.table_schema = t.table_schema AND c.table_name = t.table_name) AS column_count,
       (SELECT COUNT(*) FROM information_schema.statistics AS s
        WHERE s.table_schema = t.table_schema AND s.table_name = t.table_name) AS index_part_count,
       (SELECT COUNT(*) FROM information_schema.table_constraints AS k
        WHERE k.table_schema = t.table_schema AND k.table_name = t.table_name) AS constraint_count
FROM information_schema.tables AS t
WHERE t.table_schema = 'rivercity_db' AND t.table_type = 'BASE TABLE'
  AND t.table_name NOT IN ('contacts', 'contact_legacy_archive', 'contact_inquiries')
ORDER BY t.table_name;

-- Compare each checksum with preflight. This checks data, not full schema
-- definitions; it is not collision-proof and takes read locks.
CHECKSUM TABLE
  rivercity_db.chat_faqs,
  rivercity_db.chat_lead_messages,
  rivercity_db.chat_leads,
  rivercity_db.chat_routes,
  rivercity_db.chat_service_recommendations,
  rivercity_db.chat_services,
  rivercity_db.newsletter_signups,
  rivercity_db.roles,
  rivercity_db.seo_leads,
  rivercity_db.user_accounts,
  rivercity_db.users;

-- Optional independent comparison against a separately restored, verified
-- preflight snapshot. Replace verified_snapshot with that snapshot's schema
-- only after a DBA has reviewed access and provenance. Do not use a live
-- production database as the baseline. Both mismatch counts must be zero.
/*
SELECT COUNT(*) AS archived_original_mismatches
FROM verified_snapshot.contacts AS o
LEFT JOIN rivercity_db.contact_legacy_archive AS a ON a.id = o.id
WHERE a.id IS NULL
    OR NOT (BINARY a.name <=> BINARY o.name)
    OR NOT (BINARY a.email <=> BINARY o.email)
    OR NOT (BINARY a.phone <=> BINARY o.phone)
    OR NOT (BINARY a.source <=> BINARY o.source)
    OR NOT (BINARY a.status <=> BINARY o.status)
    OR NOT (a.created_at <=> o.created_at)
    OR NOT (BINARY a.company <=> BINARY o.company);

SELECT COUNT(*) AS archive_rows_missing_from_original
FROM rivercity_db.contact_legacy_archive AS a
LEFT JOIN verified_snapshot.contacts AS o ON o.id = a.id
WHERE o.id IS NULL;
*/
