-- Read-only. Run and save this output before migration, with writers paused.
-- Do not print or export contact rows. Metadata visibility must be verified by a DBA.
SELECT DATABASE() AS selected_database;

SELECT table_name, engine, table_collation
FROM information_schema.tables
WHERE table_schema = 'rivercity_rehearsal' AND table_type = 'BASE TABLE'
ORDER BY table_name;

SELECT column_name, column_type, is_nullable, column_default, collation_name, extra
FROM information_schema.columns
WHERE table_schema = 'rivercity_rehearsal' AND table_name = 'contacts'
ORDER BY ordinal_position;

SELECT constraint_name, constraint_type
FROM information_schema.table_constraints
WHERE table_schema = 'rivercity_rehearsal' AND table_name = 'contacts'
ORDER BY constraint_name;

SELECT index_name, non_unique, seq_in_index, column_name, sub_part
FROM information_schema.statistics
WHERE table_schema = 'rivercity_rehearsal' AND table_name = 'contacts'
ORDER BY index_name, seq_in_index;

-- Referencing foreign keys, including visible cross-schema references.
SELECT table_schema, table_name, constraint_name, column_name,
       referenced_table_schema, referenced_table_name, referenced_column_name
FROM information_schema.key_column_usage
WHERE referenced_table_schema = 'rivercity_rehearsal'
  AND referenced_table_name = 'contacts'
ORDER BY table_schema, table_name, constraint_name, ordinal_position;

-- Inventory schema objects and possible visible references; dynamic SQL and
-- objects hidden by privileges still require independent DBA review.
SELECT 'views_in_rehearsal' AS object_kind, COUNT(*) AS object_count
FROM information_schema.views WHERE table_schema = 'rivercity_rehearsal'
UNION ALL
SELECT 'triggers_in_rehearsal', COUNT(*)
FROM information_schema.triggers WHERE trigger_schema = 'rivercity_rehearsal'
UNION ALL
SELECT 'routines_in_rehearsal', COUNT(*)
FROM information_schema.routines WHERE routine_schema = 'rivercity_rehearsal'
UNION ALL
SELECT 'events_in_rehearsal', COUNT(*)
FROM information_schema.events WHERE event_schema = 'rivercity_rehearsal'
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
  FROM rivercity_rehearsal.contacts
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
  FROM rivercity_rehearsal.contacts
  GROUP BY email
  HAVING COUNT(*) > 1
) AS duplicate_groups;

SELECT group_size, COUNT(*) AS groups_of_this_size
FROM (
  SELECT COUNT(*) AS group_size
  FROM rivercity_rehearsal.contacts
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
WHERE t.table_schema = 'rivercity_rehearsal' AND t.table_type = 'BASE TABLE'
  AND t.table_name <> 'contacts'
ORDER BY t.table_name;

-- Compare each value with verification.sql. CHECKSUM TABLE reads every row,
-- acquires read locks, is not collision-proof, and can be costly.
CHECKSUM TABLE
  rivercity_rehearsal.chat_faqs,
  rivercity_rehearsal.chat_lead_messages,
  rivercity_rehearsal.chat_leads,
  rivercity_rehearsal.chat_routes,
  rivercity_rehearsal.chat_service_recommendations,
  rivercity_rehearsal.chat_services,
  rivercity_rehearsal.newsletter_signups,
  rivercity_rehearsal.roles,
  rivercity_rehearsal.seo_leads,
  rivercity_rehearsal.user_accounts,
  rivercity_rehearsal.users;
