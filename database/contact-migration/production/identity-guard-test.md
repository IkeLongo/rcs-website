# Read-only production identity guard test

Run this manually on the OVH VPS over SSH as `ubuntu`, using the established
local `sudo mysql` access. It extracts the bootstrap guard from the reviewed
`migration.sql` into shell memory, checks its exact contents, and appends a
harmless `SELECT` sentinel. It does **not** execute the migration, create
objects or modify persistent database data. Its `SET`, `PREPARE`, `EXECUTE`
and `DEALLOCATE` statements affect only each client session.

From PowerShell in the repository root, replace `YOUR_VPS` with the approved
SSH host and copy the reviewed file, then connect:

```powershell
scp ".\database\contact-migration\production\migration.sql" ubuntu@YOUR_VPS:~/rcc-migration.sql
ssh ubuntu@YOUR_VPS
```

In the Bash commands below, replace `SQL` with its actual path if different and
`SOCKET` with the verified local MySQL socket. Confirm the VPS and server
identity independently before running. The test uses the existing
`information_schema` and `rivercity_db` schemas; it does not create or alter
either one. Do not use a client with `--force` or automatic reconnect.

Run this setup in a fresh Bash session and review the printed guard:

```bash
set -euo pipefail
SQL="$HOME/rcc-migration.sql"
SOCKET=/var/run/mysqld/mysqld.sock
test -r "$SQL"
test -S "$SOCKET"

guard=$(awk '{
  sub(/\r$/, "")
  if ($0 == "SET @rcc_original_database = DATABASE();") copy = 1
  if (copy && $0 ~ /^SET time_zone = /) exit
  if (copy) print
}' "$SQL")
expected=8189c6beae712451ae9115343e599119914e2797e4548a499e095443e8791160
actual=$(printf '%s\n' "$guard" | sha256sum | cut -d ' ' -f 1)
if [[ "$actual" != "$expected" ]]; then
  echo 'Guard differs from the reviewed read-only bootstrap; stop.' >&2
  exit 1
fi
printf '%s\n' 'Extracted guard for review:' "$guard"
```

In the **same** Bash session, run the seven cases:

```bash
mysql_cmd=(sudo mysql --no-defaults --protocol=SOCKET --socket="$SOCKET"
  --batch --skip-force --skip-reconnect)
identity=$("${mysql_cmd[@]}" --skip-column-names \
  -e 'SELECT @@server_uuid, CURRENT_USER();')
IFS=$'\t' read -r uuid account <<< "$identity"
[[ "$uuid" =~ ^[[:xdigit:]]{8}-[[:xdigit:]]{4}-[[:xdigit:]]{4}-[[:xdigit:]]{4}-[[:xdigit:]]{12}$ ]]
[[ "$account" =~ ^[a-zA-Z0-9_.-]+@[a-zA-Z0-9_.%-]+$ ]]
[[ "$uuid" != 00000000-0000-0000-0000-000000000000 ]]
[[ "$account" != rcc_identity_test@localhost ]]
printf 'Connected server UUID: %s; authenticated account: %s\n' "$uuid" "$account"

run_case() {
  local label="$1" db="$2" init="$3" expected_result="$4" output rc
  local -a args=(--database="$db")
  if [[ -n "$init" ]]; then args+=(--init-command="$init"); fi
  if output=$(printf "%s\n%s\n" "$guard" \
      "SELECT 'GUARD_REACHED_SENTINEL' AS guard_marker;" |
      "${mysql_cmd[@]}" "${args[@]}" 2>&1); then rc=0; else rc=$?; fi
  if [[ "$expected_result" == blocked ]]; then
    if [[ "$rc" -eq 0 || "$output" == *GUARD_REACHED_SENTINEL* ||
          "$output" != *"ERROR 1064"* || "$output" != *RCC_PRODUCTION_IDENTITY_GUARD_FAILED* ]]; then
      printf 'FAIL: %s\n%s\n' "$label" "$output" >&2
      return 1
    fi
  else
    if [[ "$rc" -ne 0 || "$output" != *GUARD_REACHED_SENTINEL* ]]; then
      printf 'FAIL: %s\n%s\n' "$label" "$output" >&2
      return 1
    fi
  fi
  printf 'PASS: %s (client exit %s)\n' "$label" "$rc"
}

good="SET @rcc_expected_server_uuid='$uuid', @rcc_expected_account='$account'"
wrong_uuid="SET @rcc_expected_server_uuid='00000000-0000-0000-0000-000000000000', @rcc_expected_account='$account'"
wrong_account="SET @rcc_expected_server_uuid='$uuid', @rcc_expected_account='rcc_identity_test@localhost'"
uuid_only="SET @rcc_expected_server_uuid='$uuid'"
account_only="SET @rcc_expected_account='$account'"

run_case 'incorrect database' information_schema "$good" blocked
run_case 'incorrect server UUID' rivercity_db "$wrong_uuid" blocked
run_case 'incorrect account' rivercity_db "$wrong_account" blocked
run_case 'both variables missing' rivercity_db '' blocked
run_case 'account missing' rivercity_db "$uuid_only" blocked
run_case 'UUID missing' rivercity_db "$account_only" blocked
run_case 'correct identity' rivercity_db "$good" allowed
```

Each case starts a fresh, noninteractive MySQL client. The first six must
return a nonzero exit status with the guard's syntax error and **no** sentinel;
the last must exit zero with the sentinel. Stop on any failure. The displayed
server UUID and account must also match independently verified production
inventory; the test's self-derived identity values do not establish that the
connection is the intended server.

This tests only the bootstrap guard and client fail-stop behavior. It does not
run the migration or test the separate guard inside its stored procedure. The
reviewed guard hash is intentionally fixed: if the guard changes, review its
contents and update the test rather than bypassing the check.
