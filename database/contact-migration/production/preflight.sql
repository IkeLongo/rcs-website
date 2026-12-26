-- PRODUCTION read-only preflight. Run with all database writers paused.
-- Do not print or export contact rows. A DBA must verify metadata visibility.
-- Compare all three values with independently verified production inventory;
-- stop if the selected database is not exactly rivercity_db.
SELECT DATABASE() AS selected_database, VERSION() AS server_version, @@server_uuid AS server_uuid,
       CURRENT_USER() AS authenticated_account;

-- All of these result sets must be empty before migration.
SELECT table_name, table_type
FROM information_schema.tables
WHERE table_schema = 'rivercity_db'
  AND table_name IN ('contact_duplicates_archive', 'contact_legacy_archive', 'contact_inquiries');

SELECT routine_name, routine_type
FROM information_schema.routines
WHERE routine_schema = 'rivercity_db' AND routine_name = 'rcc_migrate_contacts_v1';

SELECT table_name, constraint_name, constraint_type
FROM information_schema.table_constraints
WHERE constraint_schema = 'rivercity_db'
  AND constraint_name IN ('fk_contact_inquiries_contact', 'chk_contact_inquiries_sms_consent');

-- Must be 1. This mirrors the migration's automated contacts schema guard;
-- independently compare SHOW CREATE TABLE with the approved baseline as well.
SELECT (
  (SELECT COUNT(*) FROM information_schema.tables
   WHERE table_schema = 'rivercity_db' AND table_name = 'contacts'
     AND table_type = 'BASE TABLE' AND engine = 'InnoDB') = 1
  AND (SELECT COUNT(*) FROM information_schema.columns
       WHERE table_schema = 'rivercity_db' AND table_name = 'contacts') = 8
  AND (SELECT COUNT(*) FROM information_schema.columns
       WHERE table_schema = 'rivercity_db' AND table_name = 'contacts'
         AND (
           (column_name = 'id' AND data_type = 'int'
             AND column_type NOT LIKE '%unsigned%' AND is_nullable = 'NO'
             AND extra LIKE '%auto_increment%')
           OR (column_name = 'name' AND data_type = 'varchar'
             AND character_maximum_length = 100 AND is_nullable = 'NO')
           OR (column_name = 'email' AND data_type = 'varchar'
             AND character_maximum_length = 100 AND is_nullable = 'NO'
             AND collation_name = 'utf8mb4_unicode_ci')
           OR (column_name = 'phone' AND data_type = 'varchar'
             AND character_maximum_length = 20 AND is_nullable = 'YES')
           OR (column_name = 'source' AND data_type = 'varchar'
             AND character_maximum_length = 50 AND is_nullable = 'YES')
           OR (column_name = 'status' AND data_type = 'varchar'
             AND character_maximum_length = 50 AND is_nullable = 'YES')
           OR (column_name = 'created_at' AND data_type = 'timestamp'
             AND is_nullable = 'YES')
           OR (column_name = 'company' AND data_type = 'varchar'
             AND character_maximum_length = 100 AND is_nullable = 'YES')
         )) = 8
  AND (SELECT COUNT(*) FROM information_schema.statistics
       WHERE table_schema = 'rivercity_db' AND table_name = 'contacts'
         AND index_name = 'PRIMARY') = 1
  AND EXISTS (SELECT 1 FROM information_schema.statistics
              WHERE table_schema = 'rivercity_db' AND table_name = 'contacts'
                AND index_name = 'PRIMARY' AND column_name = 'id' AND seq_in_index = 1)
  AND NOT EXISTS (SELECT 1 FROM information_schema.statistics
                  WHERE table_schema = 'rivercity_db' AND table_name = 'contacts'
                    AND non_unique = 0 AND index_name <> 'PRIMARY')
  AND NOT EXISTS (SELECT 1 FROM information_schema.statistics
                  WHERE table_schema = 'rivercity_db' AND table_name = 'contacts'
                    AND index_name = 'uq_contacts_email')
  AND NOT EXISTS (SELECT 1 FROM information_schema.table_constraints
                  WHERE table_schema = 'rivercity_db' AND table_name = 'contacts'
                    AND constraint_type IN ('FOREIGN KEY', 'CHECK'))
) AS contacts_schema_compatible;

SHOW CREATE TABLE rivercity_db.contacts;

SELECT table_name, engine, table_collation
FROM information_schema.tables
WHERE table_schema = 'rivercity_db' AND table_type = 'BASE TABLE'
ORDER BY table_name;

SELECT column_name, column_type, is_nullable, column_default, collation_name, extra
FROM information_schema.columns
WHERE table_schema = 'rivercity_db' AND table_name = 'contacts'
ORDER BY ordinal_position;

SELECT constraint_name, constraint_type
FROM information_schema.table_constraints
WHERE table_schema = 'rivercity_db' AND table_name = 'contacts'
ORDER BY constraint_name;

SELECT index_name, non_unique, seq_in_index, column_name, sub_part
FROM information_schema.statistics
WHERE table_schema = 'rivercity_db' AND table_name = 'contacts'
ORDER BY index_name, seq_in_index;

-- Referencing foreign keys, including visible cross-schema references.
SELECT table_schema, table_name, constraint_name, column_name,
       referenced_table_schema, referenced_table_name, referenced_column_name
FROM information_schema.key_column_usage
WHERE referenced_table_schema = 'rivercity_db'
  AND referenced_table_name = 'contacts'
ORDER BY table_schema, table_name, constraint_name, ordinal_position;

-- Inventory schema objects and possible visible references; dynamic SQL and
-- objects hidden by privileges still require independent DBA review.
SELECT 'views_in_production' AS object_kind, COUNT(*) AS object_count
FROM information_schema.views WHERE table_schema = 'rivercity_db'
UNION ALL
SELECT 'triggers_in_production', COUNT(*)
FROM information_schema.triggers WHERE trigger_schema = 'rivercity_db'
UNION ALL
SELECT 'routines_in_production', COUNT(*)
FROM information_schema.routines WHERE routine_schema = 'rivercity_db'
UNION ALL
SELECT 'events_in_production', COUNT(*)
FROM information_schema.events WHERE event_schema = 'rivercity_db'
UNION ALL
SELECT 'visible_views_mentioning_contacts', COUNT(*)
FROM information_schema.views
WHERE REGEXP_LIKE(view_definition, '(^|[^[:alnum:]_])contacts([^[:alnum:]_]|$)', 'i')
UNION ALL
SELECT 'visible_triggers_mentioning_contacts', COUNT(*)
FROM information_schema.triggers
WHERE REGEXP_LIKE(action_statement, '(^|[^[:alnum:]_])contacts([^[:alnum:]_]|$)', 'i')
UNION ALL
SELECT 'visible_routines_mentioning_contacts', COUNT(*)
FROM information_schema.routines
WHERE REGEXP_LIKE(routine_definition, '(^|[^[:alnum:]_])contacts([^[:alnum:]_]|$)', 'i')
UNION ALL
SELECT 'visible_events_mentioning_contacts', COUNT(*)
FROM information_schema.events
WHERE REGEXP_LIKE(event_definition, '(^|[^[:alnum:]_])contacts([^[:alnum:]_]|$)', 'i');

-- The eligibility rule matches migration.sql; counts are not hardcoded.
WITH classified AS (
  SELECT email,
         email IS NOT NULL AND REGEXP_LIKE(
           email,
           '^[A-Za-z0-9_+%-]+([.][A-Za-z0-9_+%-]+)*@[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?([.][A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*[.][A-Za-z]{2,63}$',
           'c'
         ) AND NOT REGEXP_LIKE(email, '[[:space:]]', 'c')
           AND CHAR_LENGTH(SUBSTRING_INDEX(email, '@', 1)) <= 64 AS eligible
  FROM rivercity_db.contacts
)
SELECT COUNT(*) AS contact_rows,
       COUNT(DISTINCT email) AS distinct_emails,
       COALESCE(SUM(email = '' OR email IS NULL), 0) AS blank_emails,
       COALESCE(SUM(REGEXP_LIKE(email, '^[[:space:]]|[[:space:]]$', 'c')), 0)
         AS leading_or_trailing_whitespace,
       COALESCE(SUM(eligible = 0), 0) AS expected_excluded_rows,
       COALESCE(SUM(eligible = 1), 0) AS eligible_rows,
       COUNT(DISTINCT CASE WHEN eligible = 1 THEN email END) AS expected_active_contacts,
       COALESCE(SUM(eligible = 1), 0)
         - COUNT(DISTINCT CASE WHEN eligible = 1 THEN email END) AS expected_merged_rows
FROM classified;

-- These counts include excluded rows. Grouping uses the existing collation;
-- byte-distinct spellings and conflicting fields are informational.
SELECT COUNT(*) AS duplicate_groups,
       COALESCE(SUM(group_size), 0) AS rows_in_duplicate_groups,
       COALESCE(SUM(group_size - 1), 0) AS excess_rows,
       COALESCE(MAX(group_size), 0) AS largest_group,
       COALESCE(SUM(email_spellings > 1), 0) AS groups_with_distinct_email_bytes,
       COALESCE(SUM(names > 1), 0) AS groups_with_conflicting_names,
       COALESCE(SUM(phones > 1), 0) AS groups_with_conflicting_phones,
       COALESCE(SUM(companies > 1), 0) AS groups_with_conflicting_companies
FROM (
  SELECT COUNT(*) AS group_size,
         COUNT(DISTINCT BINARY email) AS email_spellings,
         COUNT(DISTINCT CASE WHEN REGEXP_LIKE(name, '[^[:space:]]', 'c')
                             THEN BINARY name END) AS names,
         COUNT(DISTINCT CASE WHEN REGEXP_LIKE(phone, '[^[:space:]]', 'c')
                             THEN BINARY phone END) AS phones,
         COUNT(DISTINCT CASE WHEN REGEXP_LIKE(company, '[^[:space:]]', 'c')
                             THEN BINARY company END) AS companies
  FROM rivercity_db.contacts
  GROUP BY email
  HAVING COUNT(*) > 1
) AS duplicate_groups;

SELECT group_size, COUNT(*) AS groups_of_this_size
FROM (
  SELECT COUNT(*) AS group_size
  FROM rivercity_db.contacts
  GROUP BY email
  HAVING COUNT(*) > 1
) AS duplicate_sizes
GROUP BY group_size ORDER BY group_size;

SELECT t.table_name, t.engine, t.table_collation,
       (SELECT COUNT(*) FROM information_schema.columns AS c
        WHERE c.table_schema = t.table_schema AND c.table_name = t.table_name) AS column_count,
       (SELECT COUNT(*) FROM information_schema.statistics AS s
        WHERE s.table_schema = t.table_schema AND s.table_name = t.table_name) AS index_part_count,
       (SELECT COUNT(*) FROM information_schema.table_constraints AS k
        WHERE k.table_schema = t.table_schema AND k.table_name = t.table_name) AS constraint_count
FROM information_schema.tables AS t
WHERE t.table_schema = 'rivercity_db' AND t.table_type = 'BASE TABLE'
  AND t.table_name <> 'contacts'
ORDER BY t.table_name;

-- Compare each value with verification.sql. CHECKSUM TABLE reads every row,
-- acquires read locks, is not collision-proof, and can be costly.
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
