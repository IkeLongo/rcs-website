-- REHEARSAL ONLY. Read README.md and preflight output before running.
-- Use a fresh, dedicated mysql client session without --force.
-- A schema-qualified procedure can be created before the selected-database
-- check runs. All persistent objects are nevertheless rehearsal-qualified.
SET @rcc_original_database = DATABASE();
SET time_zone = '+00:00';

DELIMITER //
CREATE PROCEDURE rivercity_rehearsal.rcc_migrate_contacts_v1()
SQL SECURITY INVOKER
BEGIN
  DECLARE v_before BIGINT DEFAULT 0;
  DECLARE v_active BIGINT DEFAULT 0;
  DECLARE v_actual BIGINT DEFAULT 0;
  DECLARE EXIT HANDLER FOR SQLEXCEPTION
  BEGIN
    ROLLBACK;
    RESIGNAL;
  END;

  -- DATABASE() inside a routine refers to the routine's schema, not
  -- necessarily the schema selected by the caller.
  IF @rcc_original_database IS NULL
     OR BINARY @rcc_original_database <> BINARY 'rivercity_rehearsal' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Select rivercity_rehearsal before running; stop and inspect.';
  END IF;

  IF (SELECT COUNT(*) FROM information_schema.tables
      WHERE table_schema = 'rivercity_rehearsal'
        AND table_name = 'contacts' AND table_type = 'BASE TABLE'
        AND engine = 'InnoDB') <> 1
     OR (SELECT COUNT(*) FROM information_schema.columns
         WHERE table_schema = 'rivercity_rehearsal' AND table_name = 'contacts') <> 8
     OR (SELECT COUNT(*) FROM information_schema.columns
         WHERE table_schema = 'rivercity_rehearsal' AND table_name = 'contacts'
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
           )) <> 8
     OR (SELECT COUNT(*) FROM information_schema.statistics
         WHERE table_schema = 'rivercity_rehearsal' AND table_name = 'contacts'
           AND index_name = 'PRIMARY') <> 1
     OR NOT EXISTS (SELECT 1 FROM information_schema.statistics
                    WHERE table_schema = 'rivercity_rehearsal'
                      AND table_name = 'contacts' AND index_name = 'PRIMARY'
                      AND column_name = 'id' AND seq_in_index = 1)
     OR EXISTS (SELECT 1 FROM information_schema.statistics
                WHERE table_schema = 'rivercity_rehearsal' AND table_name = 'contacts'
                  AND non_unique = 0 AND index_name <> 'PRIMARY')
     OR EXISTS (SELECT 1 FROM information_schema.statistics
                WHERE table_schema = 'rivercity_rehearsal' AND table_name = 'contacts'
                  AND index_name = 'uq_contacts_email')
     OR EXISTS (SELECT 1 FROM information_schema.table_constraints
                WHERE table_schema = 'rivercity_rehearsal' AND table_name = 'contacts'
                  AND constraint_type IN ('FOREIGN KEY', 'CHECK')) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Unexpected contacts schema; stop and review.';
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables
             WHERE table_schema = 'rivercity_rehearsal'
               AND table_name IN ('contact_duplicates_archive', 'contact_legacy_archive', 'contact_inquiries'))
     OR EXISTS (SELECT 1 FROM information_schema.table_constraints
                WHERE constraint_schema = 'rivercity_rehearsal'
                  AND constraint_name IN ('fk_contact_inquiries_contact',
                                          'chk_contact_inquiries_sms_consent'))
     OR EXISTS (SELECT 1 FROM information_schema.key_column_usage
                WHERE referenced_table_schema = 'rivercity_rehearsal'
                  AND referenced_table_name = 'contacts')
     OR EXISTS (SELECT 1 FROM information_schema.views
                WHERE table_schema = 'rivercity_rehearsal'
                   OR REGEXP_LIKE(view_definition, '(^|[^[:alnum:]_])contacts([^[:alnum:]_]|$)', 'i'))
     OR EXISTS (SELECT 1 FROM information_schema.triggers
                WHERE trigger_schema = 'rivercity_rehearsal'
                   OR REGEXP_LIKE(action_statement, '(^|[^[:alnum:]_])contacts([^[:alnum:]_]|$)', 'i'))
     OR EXISTS (SELECT 1 FROM information_schema.routines
                WHERE NOT (routine_schema = 'rivercity_rehearsal'
                           AND routine_name = 'rcc_migrate_contacts_v1')
                  AND (routine_schema = 'rivercity_rehearsal'
                       OR REGEXP_LIKE(routine_definition, '(^|[^[:alnum:]_])contacts([^[:alnum:]_]|$)', 'i')))
     OR EXISTS (SELECT 1 FROM information_schema.events
                WHERE event_schema = 'rivercity_rehearsal'
                   OR REGEXP_LIKE(event_definition, '(^|[^[:alnum:]_])contacts([^[:alnum:]_]|$)', 'i')) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Existing migration objects or visible dependencies; stop and review.';
  END IF;

  -- DDL commits implicitly. An empty archive can remain if later steps fail.
  CREATE TABLE rivercity_rehearsal.contact_legacy_archive
    LIKE rivercity_rehearsal.contacts;
  ALTER TABLE rivercity_rehearsal.contact_legacy_archive
    MODIFY COLUMN id INT NOT NULL,
    ADD COLUMN canonical_contact_id INT NULL,
    ADD COLUMN migration_disposition ENUM('retained', 'merged', 'excluded') NOT NULL,
    ADD COLUMN archived_at DATETIME(3) NOT NULL;

  START TRANSACTION;

  -- Temporary table creation does not implicitly commit; its definition is
  -- not rolled back. End the dedicated session on any error.
  -- The email test deliberately excludes some valid addresses. Grouping uses
  -- the existing email collation; no email values are normalized.
  CREATE TEMPORARY TABLE rivercity_rehearsal.rcc_contact_eligible AS
  SELECT c.*,
         MIN(id) OVER (PARTITION BY email) AS canonical_id,
         MIN(created_at) OVER (PARTITION BY email) AS earliest_created_at,
         ROW_NUMBER() OVER (
           PARTITION BY email
           ORDER BY created_at DESC, id DESC
         ) AS recent_rank
  FROM rivercity_rehearsal.contacts AS c
  WHERE email IS NOT NULL AND REGEXP_LIKE(
    email,
    '^[A-Za-z0-9_+%-]+([.][A-Za-z0-9_+%-]+)*@[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?([.][A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*[.][A-Za-z]{2,63}$',
    'c'
  ) AND NOT REGEXP_LIKE(email, '[[:space:]]', 'c')
    AND CHAR_LENGTH(SUBSTRING_INDEX(email, '@', 1)) <= 64;

  SELECT COUNT(*) INTO v_before FROM rivercity_rehearsal.contacts;
  SELECT COUNT(*) INTO v_active
  FROM rivercity_rehearsal.rcc_contact_eligible WHERE id = canonical_id;

  INSERT INTO rivercity_rehearsal.contact_legacy_archive
    (id, name, email, phone, source, status, created_at, company,
     canonical_contact_id, migration_disposition, archived_at)
  SELECT c.id, c.name, c.email, c.phone, c.source, c.status, c.created_at, c.company,
         e.canonical_id,
         CASE WHEN e.id IS NULL THEN 'excluded'
              WHEN e.id = e.canonical_id THEN 'retained' ELSE 'merged' END,
         UTC_TIMESTAMP(3)
  FROM rivercity_rehearsal.contacts AS c
  LEFT JOIN rivercity_rehearsal.rcc_contact_eligible AS e ON e.id = c.id;

  SELECT COUNT(*) INTO v_actual
  FROM rivercity_rehearsal.contact_legacy_archive;
  IF v_actual <> v_before OR EXISTS (
    SELECT 1
    FROM rivercity_rehearsal.contacts AS c
    LEFT JOIN rivercity_rehearsal.rcc_contact_eligible AS e ON e.id = c.id
    LEFT JOIN rivercity_rehearsal.contact_legacy_archive AS a ON a.id = c.id
    WHERE a.id IS NULL OR NOT (a.canonical_contact_id <=> e.canonical_id)
      OR NOT (a.migration_disposition <=> CASE
        WHEN e.id IS NULL THEN 'excluded'
        WHEN e.id = e.canonical_id THEN 'retained' ELSE 'merged' END)
      OR NOT (BINARY a.name <=> BINARY c.name)
      OR NOT (BINARY a.email <=> BINARY c.email)
      OR NOT (BINARY a.phone <=> BINARY c.phone)
      OR NOT (BINARY a.source <=> BINARY c.source)
      OR NOT (BINARY a.status <=> BINARY c.status)
      OR NOT (a.created_at <=> c.created_at)
      OR NOT (BINARY a.company <=> BINARY c.company)
  ) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Archive verification failed; transaction rolled back.';
  END IF;

  UPDATE rivercity_rehearsal.contacts AS c
  JOIN rivercity_rehearsal.rcc_contact_eligible AS e
    ON e.canonical_id = c.id AND e.recent_rank = 1
  SET c.name = e.name, c.phone = e.phone, c.company = e.company,
      c.created_at = e.earliest_created_at;

  DELETE c FROM rivercity_rehearsal.contacts AS c
  LEFT JOIN rivercity_rehearsal.rcc_contact_eligible AS e ON e.id = c.id
  WHERE e.id IS NULL OR e.id <> e.canonical_id;

  SELECT COUNT(*) INTO v_actual FROM rivercity_rehearsal.contacts;
  IF v_actual <> v_active
     OR EXISTS (SELECT 1 FROM rivercity_rehearsal.contacts
                GROUP BY email HAVING COUNT(*) > 1)
     OR EXISTS (
       SELECT 1 FROM rivercity_rehearsal.contact_legacy_archive AS a
       LEFT JOIN rivercity_rehearsal.contacts AS c ON c.id = a.id
       WHERE (a.migration_disposition IN ('excluded', 'merged') AND c.id IS NOT NULL)
          OR (a.migration_disposition = 'retained' AND c.id IS NULL)
     )
     OR EXISTS (
       SELECT 1
       FROM rivercity_rehearsal.rcc_contact_eligible AS e
       LEFT JOIN rivercity_rehearsal.contacts AS c ON c.id = e.canonical_id
       LEFT JOIN rivercity_rehearsal.contact_legacy_archive AS a ON a.id = e.canonical_id
       WHERE e.recent_rank = 1 AND (
          c.id IS NULL OR a.id IS NULL
          OR NOT (BINARY c.name <=> BINARY e.name)
          OR NOT (BINARY c.phone <=> BINARY e.phone)
          OR NOT (BINARY c.company <=> BINARY e.company)
          OR NOT (c.created_at <=> e.earliest_created_at)
          OR NOT (BINARY c.email <=> BINARY a.email)
          OR NOT (BINARY c.source <=> BINARY a.source)
          OR NOT (BINARY c.status <=> BINARY a.status)
       )
     ) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Consolidation verification failed; transaction rolled back.';
  END IF;
  COMMIT;

  -- These DDL steps are separate commits and cannot roll back consolidation.
  ALTER TABLE rivercity_rehearsal.contacts
    ADD UNIQUE KEY uq_contacts_email (email);

  CREATE TABLE rivercity_rehearsal.contact_inquiries (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    contact_id INT NOT NULL,
    submission_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    submitted_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    name VARCHAR(100) NOT NULL,
    email VARCHAR(100) NOT NULL,
    phone VARCHAR(20) NULL,
    company VARCHAR(100) NULL,
    message TEXT NOT NULL,
    sms_consent TINYINT(1) NOT NULL DEFAULT 0,
    sms_consented_at DATETIME(3) NULL,
    sms_consent_version VARCHAR(50) NULL,
    utm_source VARCHAR(100) NULL,
    utm_medium VARCHAR(100) NULL,
    utm_campaign VARCHAR(150) NULL,
    utm_content VARCHAR(150) NULL,
    landing_page VARCHAR(255) NULL,
    referring_domain VARCHAR(253) NULL,
    attribution_captured_at DATETIME(3) NULL,
    email_status ENUM('pending', 'processing', 'accepted', 'failed', 'unknown')
      NOT NULL DEFAULT 'pending',
    email_last_attempt_at DATETIME(3) NULL,
    ghl_status ENUM('pending', 'processing', 'accepted', 'failed', 'unknown')
      NOT NULL DEFAULT 'pending',
    ghl_last_attempt_at DATETIME(3) NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_contact_inquiries_submission_id (submission_id),
    KEY idx_contact_inquiries_contact_id (contact_id),
    CONSTRAINT chk_contact_inquiries_sms_consent CHECK (sms_consent IN (0, 1)),
    CONSTRAINT fk_contact_inquiries_contact FOREIGN KEY (contact_id)
      REFERENCES rivercity_rehearsal.contacts (id) ON DELETE RESTRICT ON UPDATE RESTRICT
  ) ENGINE = InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

  DROP TEMPORARY TABLE rivercity_rehearsal.rcc_contact_eligible;
END//
DELIMITER ;

CALL rivercity_rehearsal.rcc_migrate_contacts_v1();
DROP PROCEDURE rivercity_rehearsal.rcc_migrate_contacts_v1;
