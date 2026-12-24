# Contact migration: rehearsal only

These scripts are **prepared, not executed or tested against MySQL**. They target
`rivercity_rehearsal`, not production. Do not copy or rename the rehearsal
database to evade the guard. Production requires a separately reviewed migration
and explicit approval after a successful rehearsal. Prisma remains a schema
reference; mysql2 remains the runtime database library.

## Before any execution

- Have a DBA review the scripts and test the MySQL 8.0.46 syntax, privileges,
  failure paths, and recovery on an isolated disposable copy first. Use a fresh,
  verified restorable rehearsal backup and preserve it separately.
- Pause **all** writers, integrations, jobs, and administrative changes to the
  rehearsal database from immediately before preflight through verification.
  The scripts do not enforce this lock. Do not point the running website at
  rehearsal during the operation.
- Use a dedicated fresh connection, a trusted MySQL client, and a least-privilege
  migration account restricted to rehearsal. The account needs the relevant
  read, write, DDL, temporary-table, and routine privileges. A DBA must
  independently verify metadata visibility across schemas: `information_schema`
  can omit objects the account cannot see, and text searches cannot discover
  dynamic SQL, application-level references, or every indirect dependency.
- Store preflight/verification output, backups, archive data, and any error logs
  securely. They may contain sensitive metadata or error details. Do not put
  credentials in commands, logs, or this repository.

The email check is deliberately conservative, not a complete email validator:
it can exclude legitimate addresses and cannot prove an address is valid or
deliverable. Blank and questionable addresses are archived as `excluded`, not
classified as spam. They do not block migration. Eligible addresses are grouped
using the existing email collation, including byte-distinct spellings that
compare equal; email values are not normalized. A shared email can represent
different people, but eligible groups are consolidated automatically.

## Execution and acceptance

Run each file in order using a noninteractive `mysql` client in a fresh session
with `rivercity_rehearsal` already selected. Use a protected external MySQL
option file or another secure credential mechanism; never use `--force` or
automatic retries. Redirect output to protected storage and check the client
exit status after each file. Do not proceed after an error.

1. Run `preflight.sql` and save its output. Confirm the selected database,
   contacts schema, collation, primary key, all table inventory, constraints,
   metadata visibility, and dependencies. Any visible foreign key to contacts,
   rehearsal view/trigger/routine/event, or visible object mentioning contacts
   stops the migration. Investigate false positives and hidden or indirect
   dependencies before any revised procedure is approved. Save the expected
   active, merged, and excluded counts; conflicting fields and byte-distinct
   spellings are informational. Previously reported counts, including 432
   contacts and 15 questionable emails, are context, **not** fixed acceptance
   counts.
2. Save the unrelated-table metadata and checksum output. The checksum list
   covers the unrelated tables in the introspected schema; stop and add
   equivalent read-only checks if the inventory has changed. Checksums scan
   tables and take read locks; allow for their cost. They are not collision-proof
   or a full schema comparison. Also preserve a schema-only backup for an
   independent before/after comparison.
3. Only after approval, run `migration.sql` once. It captures the caller's
   selected database before creating the procedure, rejects anything other than
   `rivercity_rehearsal`, and qualifies every persistent mutation with that
   schema. The bootstrap procedure itself is created in rehearsal **before**
   the selected-database guard runs; a wrong selection or any later error can
   therefore leave that procedure behind. Stop immediately; do not retry.
4. Run `verification.sql`. Archived rows must equal preflight contact rows;
   retained, merged, and excluded archive counts must equal the corresponding
   expected counts from preflight. Active contacts must equal retained rows.
   All mapping, value, missing, duplicate, removed-ID-present, and orphan
   counts must be zero. Inquiries should initially be empty. Confirm the
   unique email and submission indexes, signed contact foreign key, check
   constraint, delivery enums, and table
   definitions. Confirm the procedure has been removed. Compare unrelated
   table inventories and checksums, and compare the schema-only backup to the
   post-migration schema. The migration compares every archive row and original
   field against contacts before deleting anything. Optional commented queries
   independently compare the archive to a verified preflight snapshot.
   Investigate any differences before resuming writers.

`contact_legacy_archive` retains every original row and ID, a UTC archival
timestamp, a nullable canonical ID, and a `retained`, `merged`, or `excluded`
disposition. Excluded rows have no canonical ID and remain recoverable in the
archive. Per eligible email group, the lowest ID is canonical; its creation
timestamp becomes the earliest non-null timestamp (or null if all are null).
The latest eligible row by creation timestamp, then highest ID, supplies name,
phone, and company together, including any empty or null values. Null timestamps
sort last. Canonical email, source, and status remain unchanged. No historical
inquiries, consent, or attribution are fabricated.

## Failure and recovery

MySQL DDL implicitly commits. Creating/altering the archive, adding the unique
index, and creating the inquiry table are separate irreversible-by-transaction
steps. Archive inserts and contact changes are one InnoDB transaction; its
exception handler rolls back active DML, but cannot undo committed DDL or a
previously committed consolidation. Temporary table definitions also survive a
rollback until the session ends. A connection loss after a commit can leave the
outcome uncertain.

On **any** failure, stop, keep writers paused, end the dedicated session, and
record the phase and error securely. Do not rerun or manually remove individual
objects as a shortcut. A DBA must inspect the rehearsal state and restore the
entire rehearsal database from the verified backup, then verify the restore and
obtain renewed approval before another attempt. The bootstrap procedure may
need DBA-managed cleanup as part of that recovery; database restores must be
checked for routines as well as tables. Never restore over production.

## Future application work and decisions

- An inquiry's unique `submission_id` is intended for a validated UUID reused
  for retries. The unique index alone does not implement idempotent request
  handling, payload conflict detection, or exactly-once events/delivery.
- `accepted` means a provider accepted a request, not final email delivery or
  completed GHL synchronization. `unknown` is for ambiguous outcomes. Retry
  policy and delivery workers are not implemented. Future writers must use UTC
  consistently for the nullable `DATETIME(3)` fields.
- Attribution columns alone do not enforce consent or the approved allowlists;
  the eventual endpoint must validate them. The schema deliberately omits
  `utm_term`, matching the current attribution utility.
- A unique email changes the existing lead endpoint's upsert: repeat submissions
  update contact fields and can overwrite values with empty ones or reset
  source/status. A future unified endpoint must atomically persist contact and
  inquiry with mysql2 transactions, and separately report delivery outcomes.
  Coordinate this behavior and deployment before any production migration.
- Decide archive access and retention/deletion policy and consent-version
  semantics before production. Introspect the approved production schema
  afterward; do not manually edit `prisma/schema.prisma`.
