# Production contact migration: review and execution

The owner accepts the risk of concurrent writes during a short, low-traffic
migration window. The underlying migration was rehearsed on a restored
production database; these production-specific files have **not** been run
against production. The rehearsal does not establish the behavior of the new
bootstrap or the current production schema. Before approval, review these
files and complete the [read-only identity guard test](identity-guard-test.md)
using the same MySQL client options planned for the migration. Do not modify
the rehearsal scripts or bypass their guards.

## Differences from rehearsal

- Every migration target and metadata filter is explicitly `rivercity_db`.
- Before creating the persistent bootstrap procedure, the migration compares
  the caller's selected schema, `@@server_uuid`, and `CURRENT_USER()` with
  independently verified production identity values. The procedure checks
  them again before table changes. The initial check uses a deliberately invalid
  prepared statement on mismatch: **a noninteractive MySQL client that stops
  on errors is essential**. `--force`, interactive execution, reconnect, or
  continuing after an error can defeat this bootstrap safeguard.
- Preflight explicitly reports existing migration tables, the bootstrap
  routine, named constraints, and an automated contacts compatibility result.
  It also outputs `SHOW CREATE TABLE` for independent schema review.
  Verification checks that the bootstrap procedure was removed and displays
  the complete definitions of all three contact tables. Both show the connected
  database, server version, server UUID, and account for operator confirmation.
- Counts and checksum comparisons come from the current production preflight,
  not rehearsal results. Consolidation, archive and inquiry definitions, and
  other verification logic are otherwise the rehearsed logic.

The email eligibility rule is intentionally conservative: it can exclude
legitimate addresses and does not prove deliverability. Excluded rows are
preserved, not labeled spam. Eligible addresses are grouped by the existing
collation. The lowest eligible ID is canonical; its source, status, and email
remain unchanged, its creation time becomes the earliest non-null time, and
the latest eligible row by creation time and ID supplies name, phone, and
company together. The intended result archives all originals; concurrent writes
can defeat that guarantee. No historical inquiries, consent, or attribution
are invented.

## Before the maintenance window

1. Obtain explicit owner and DBA approval. Independently establish the exact
   production server UUID and migration account as returned by `CURRENT_USER()`
   from trusted inventory; do not copy them blindly from the connection being
   checked. Confirm the selected schema is exactly `rivercity_db`. A proxy or
   failover that changes the server UUID requires revalidation and approval;
   never disable the check to get past it.
2. Prepare a fresh cutover backup and verify it using the established backup
   process. Review the prior restore rehearsal, confirm where the current
   backup can be restored safely, and preserve schema-only output for
   comparison. Do not claim a fresh backup was restore-tested unless it was.
3. Confirm MySQL 8.0.16 or later, client behavior, server identity, time zone
   and privileges. The operator uses the established Ubuntu SSH account and
   local `sudo mysql` socket access. This administrative account can affect
   other databases: review every
   command and schema qualification. If a scoped migration account is used
   instead, a DBA must verify its DML, DDL, temporary-table, routine and
   metadata privileges, and remove temporary privileges afterward.
4. The application's OVH MySQL account needs `SELECT`, `INSERT`, and `UPDATE`
   on `contacts` and `contact_inquiries`, including the contact upsert and
   delivery-status updates. It does not need migration DDL or archive access
   for this workflow. Confirm these grants and the `OVH_DB_*` production
   configuration without exposing credentials. Ensure rehearsal mode is off.
5. Identify known writers, active deployments, integrations and scheduled
   jobs, and select a low-traffic period. Avoid unrelated schema changes during
   backup and migration. No account locks, application maintenance feature or
   server-wide write freeze are assumed.

## Concurrent-write risk

Use a short, low-traffic window and coordinate the database and application
cutover promptly. Other business databases remain online; do not use global
MySQL `read_only`, stop MySQL, block the VPS, or lock accounts for this plan.

The scripts do **not** prevent concurrent writes. A contact submitted while
the archive snapshot and consolidation run may be omitted from the archive,
lost, changed, or cause the migration to fail. Passing the script's checks
does not prove that no such loss occurred. Preflight counts and unrelated-table
checksums can change during the window. A restore from the cutover backup can
also discard writes made after its snapshot. The owner accepts these risks;
minimize activity where practical and investigate discrepancies rather than
assuming every mismatch is benign.

Older Vercel deployments, direct deployment URLs, browser tabs, API endpoints,
jobs and external integrations may continue writing. In particular, the old
`/api/contact` can send email before `/api/contact/lead` writes to the database,
so a notification does not prove a complete capture. Once the new app is
deployed, old browser tabs can show a generic error for their legacy payload;
users need to refresh and resubmit. Without blocking old deployment URLs, old
writers can remain reachable after cutover; review that exposure separately.

## Execution and acceptance

Take and verify a fresh cutover backup immediately before preflight. From an
SSH session as `ubuntu`, use the established local `sudo mysql` socket
authentication. Copy only the reviewed SQL files to a private directory on the
VPS and compare their hashes with the approved originals. Prepare a private, new working directory
for backup and output files. Set `SQLDIR`, `WORKDIR` and `MYSQL_SOCKET` to the
verified paths on the VPS and use `umask 077`; never put passwords in commands
or logs. Restrict backup and output access: metadata and errors may be sensitive.

The examples below run **on the VPS**, not on Windows. The explicit local socket
must identify the independently verified production instance. Use the same
MySQL client/version and options exercised by the read-only guard test. Each
command uses `--no-defaults`, `--skip-force`, and `--skip-reconnect`; validate socket
authentication with these options in advance. Use fresh noninteractive sessions;
never source the migration interactively, use `--force`, retry automatically,
or proceed after an error. Inspect each command's exit status and stop on any
failure. `sudo` reads SQL through shell redirection; output files are created by
the `ubuntu` shell in the protected working directory.

A possible single-database logical backup (schema and data) is:

```bash
sudo mysqldump --no-defaults --protocol=SOCKET --socket="$MYSQL_SOCKET" \
  --single-transaction --routines --events --triggers --no-tablespaces \
  --set-gtid-purged=OFF --databases rivercity_db \
  > "$WORKDIR/rivercity-cutover.sql" 2> "$WORKDIR/backup.err"
```

Check its exit status, confirm a nonempty file, retain a secure checksum and
verify it through the established backup process. `--single-transaction`
provides a consistent snapshot only for transactional tables; concurrent DDL
and non-InnoDB tables need separate DBA handling. A checksum or a successful
dump does not prove restorability. If an already available isolated restore
target can be used, test this exact backup there; otherwise record that this
backup has not itself been restore-tested and rely on the documented recovery
plan and prior rehearsal, subject to owner approval. Account for definers,
binary logs and point-in-time recovery. Never restore this dump to the shared
VPS for testing; it names `rivercity_db`. Never include other business databases
in a production restore.

1. Run preflight:

   ```bash
   sudo mysql --no-defaults --protocol=SOCKET --socket="$MYSQL_SOCKET" \
     --batch --skip-force --skip-reconnect --database=rivercity_db \
     < "$SQLDIR/preflight.sql" > "$WORKDIR/preflight.txt" 2> "$WORKDIR/preflight.err"
   ```

   Confirm the displayed identity against independent inventory. All three
   migration-artifact result sets must be empty and
   `contacts_schema_compatible` must be `1`. Compare `SHOW CREATE TABLE`,
   columns, indexes, constraints and table inventory with the approved
   production baseline, not just the automated check. The migration rejects
   any extra unique index, contacts foreign key or check constraint.
   Stop on any unexpected schema, artifact or constraint.

   The referencing foreign key result must be empty. Every production
   view/trigger/routine/event count and every visible object mentioning
   `contacts` must be zero. A DBA must independently assess cross-schema
   metadata visibility, hidden objects, dynamic SQL, application consumers and
   indirect dependencies; these queries cannot prove their absence. Stop on
   any dependency or uncertainty. Save the expected active, merged and excluded
   counts and unrelated-table metadata and checksum results. Confirm the
   checksum list covers the complete current unrelated table inventory;
   checksum errors, missing tables or NULL values are not successful checks.
   If the inventory differs, stop and review equivalent read-only checks
   before proceeding.

2. After reviewing the output and obtaining explicit approval, execute the
   migration **once**:

   ```bash
   sudo mysql --no-defaults --protocol=SOCKET --socket="$MYSQL_SOCKET" \
     --batch --skip-force --skip-reconnect --database=rivercity_db \
     --init-command="SET @rcc_expected_server_uuid='APPROVED_SERVER_UUID', @rcc_expected_account='APPROVED_ACCOUNT_AT_HOST'" \
     < "$SQLDIR/migration.sql" > "$WORKDIR/migration.txt" 2> "$WORKDIR/migration.err"
   ```

   Replace both placeholders with the independently approved server UUID and
   the exact `CURRENT_USER()` value of the local administrative connection,
   including its host part, correctly escaped as SQL strings. Do not copy
   identity values blindly from the connection being checked.

   An identity mismatch, missing variable or SQL error must stop the client.
   The schema-qualified bootstrap routine itself is persistent and is created
   only after the client-side fail-stop identity check succeeds. Its own guard
   then rechecks identity before it touches the tables. Do not ignore a failure
   or rerun the file.

3. In a fresh session run verification:

   ```bash
   sudo mysql --no-defaults --protocol=SOCKET --socket="$MYSQL_SOCKET" \
     --batch --skip-force --skip-reconnect --database=rivercity_db \
     < "$SQLDIR/verification.sql" > "$WORKDIR/verification.txt" 2> "$WORKDIR/verification.err"
   ```

   Independently confirm the same production identity. The routine result must
   be empty. Compare archive count with preflight contact rows; compare retained,
   merged and excluded counts with preflight's expected active, merged and
   excluded counts; and compare active contacts with retained rows. Duplicate,
   mapping/disposition, removed-ID-present, missing-canonical,
   canonical-value and orphan counts should be zero; inquiries should initially
   be empty. Investigate and reconcile every mismatch with reliable evidence
   before accepting the migration; concurrent writes can change these numbers.
   Even matching counts cannot prove no concurrent inquiry was lost. Confirm
   the unique email and submission indexes, inquiry foreign key, enforced SMS
   check, delivery enums and complete table definitions.

   Compare every unrelated-table metadata row and checksum with preflight and
   compare schema-only snapshots. Concurrent legitimate writes can change
   checksums; investigate and document differences rather than treating them
   automatically as corruption or ignoring them. Checksums scan tables, take
   read locks, are not collision-proof and do not compare full definitions.
   The migration checks archived originals against its transactional view, but
   does not establish completeness in the presence of concurrent writes. The
   optional commented queries compare against a separately restored, verified
   preflight snapshot; have a DBA review access, provenance and concurrent
   changes before using them.

4. After verification and review, promptly deploy the coordinated application
   release. The unique email constraint makes the old contact writer unsafe;
   direct access to older deployments remains a risk until separately
   restricted. Confirm the release, grants and environment. Verify an
   authorized synthetic submission and its persisted inquiry through the
   approved operational process, then confirm normal delivery without exposing
   customer details. Old browser tabs must refresh and resubmit; legacy UI may
   not display the API's refresh-required message.

## Transaction boundaries and recovery

Creating and altering the archive, adding the unique index, creating the inquiry
table, and routine DDL cause implicit commits. Archive inserts, canonical contact
updates and deletions run in one InnoDB transaction; its handler rolls back
active DML on error, but cannot undo DDL or a prior commit. Temporary table
definitions survive rollback until the session ends. A connection loss near a
commit can make the outcome uncertain.

On **any** error, identity uncertainty or unexplained verification mismatch,
stop, close the session, and securely record the phase and error. Do not rerun
or drop individual artifacts as a shortcut. Have a DBA inspect the state and,
if restoration is required, restore only `rivercity_db` from the verified
cutover backup using the approved recovery procedure, including checking
routines and other objects. Verify the restore and obtain new approval before
another attempt. The bootstrap routine may require DBA-managed cleanup as part
of restoration.

Because writers were not paused, restoring the backup can discard inquiries
and other changes made **during** the window as well as afterward. Before any
restore, coordinate stopping affected writers and have a DBA preserve and
reconcile subsequent data; recovery may not be lossless. Rolling the
application back alone is not safe against the new unique constraint or older
browser sessions; coordinate rollback with the database state and recovery plan.
