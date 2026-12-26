This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://github.com/vercel/next.js/tree/canary/packages/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.js`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Database schema reference

Prisma is configured for introspection only; the application continues to use
`mysql2`. The CLI loads local Next.js environment files and requires
`PRISMA_DB_HOST`, `PRISMA_DB_PORT`, `PRISMA_DB_USER`, `PRISMA_DB_PASS`, and
`PRISMA_DB_SCHEMA`. Use the dedicated read-only introspection account and the
`rivercity_db` schema; Prisma does not use the application's `OVH_DB_*`
credentials.

Before introspecting, establish an encrypted SSH tunnel from `127.0.0.1:3307`
to MySQL's loopback interface on the database VPS, and verify the SSH host key.
The Prisma host and port must be `127.0.0.1` and `3307`; the CLI relies on the
tunnel rather than MySQL TLS. Keep the tunnel active while running the CLI.
After approval, run
`pnpm exec prisma db pull` to update `prisma/schema.prisma`. Review the schema
and CLI output before sharing them. Do not commit credentials or environment
files.

## Marketing attribution

With analytics consent, the first eligible landing in a tab is retained in
session storage. Approved campaign identifiers and other allowed values are
configured in `lib/analytics/attribution-config.ts`. Campaign and content values
are limited to the listed identifiers; the current campaign list contains test
identifiers. Register approved marketing campaign and content identifiers there
before expecting them in custom inquiry attribution.
Unlisted values are omitted from the inquiry and GHL payload. Search terms are
not stored. Attribution is cleared when analytics consent is withdrawn. Only
approved static landing paths are recorded; dynamic paths are excluded. The
contact form may attach validated attribution to an inquiry only while analytics
consent is granted.

The allowlists and existing URL filters minimize PII exposure but are not a
universal PII detection guarantee.

## Contact submissions

The form submits once to `/api/contact`, which uses
`lib/contact/submission.ts` to persist an inquiry before attempting delivery.
**Production has not been migrated.** Coordinate the approved production
database migration and deployment; this endpoint requires the new schema and
unique contact-email constraint. Do not deploy it against the old schema.

The workflow requires the form's name, email, ten-digit phone, company, message
(at most 5,000 Unicode code points),
SMS-consent boolean, honeypot, form-load timestamp, and a UUID `submissionId`.
Name and company are trimmed, email is lowercased, phone is reduced to digits,
and message line endings are normalized before persistence and idempotency
comparison. Message whitespace is preserved. SMS consent is recorded with
server-generated UTC time and version `contact-form-v1` when granted. Update
the version if the form's consent wording changes.

The API reads analytics consent from the consent cookie independently of SMS
consent. Invalid or unconsented attribution is omitted without blocking the
inquiry. A retry with changed contact details, message, or SMS consent conflicts;
attribution-only changes do not conflict or alter stored attribution. After an
ambiguous response, the form retains the UUID and normalized payload only in
memory and blocks edited retries. Attribution is omitted if consent is withdrawn.
The existing consent-withdrawal reload clears the in-memory retry state, so a
manual resubmission after a reload may duplicate an ambiguously captured inquiry.

Email and GHL are attempted only after commit; their statuses are independent
and provider acceptance does not guarantee delivery. Retries never resend them.
A crash or status-update failure can leave a delivery pending or processing
and require manual reconciliation; an ambiguous commit should be retried with
the same UUID. Spam rejection receives a deceptive success response but is not
counted as a capture. A consented, eligible browser sends `generate_lead` with
fixed non-personal parameters only after explicit confirmation of a new capture.
If the initial response is lost, the existing-submission retry will not emit an
event, so conversions may be undercounted. The GHL webhook includes the validated
submission UUID and available, consented attribution fields; GHL field mapping
must be configured separately.

Older tabs without a submission UUID, and all calls to `/api/contact/lead`,
receive `409 CLIENT_REFRESH_REQUIRED`; they must refresh and resubmit. Existing
tabs may display a generic error instead of the refresh instruction. Coordinate
this compatibility break with deployment. The honeypot, timing check, and request
size limit are not distributed rate limiting.

### Local contact rehearsal

This mode isolates **only the contact submission workflow**. Other application
routes retain their normal integrations and database configuration; do not use
them for rehearsal without separately verifying their targets.

First verify the SSH host key and establish the tunnel from `127.0.0.1:3307`
to the rehearsal database server. Make the existing `RCC_REHEARSAL_DB_HOST`,
`RCC_REHEARSAL_DB_PORT`, `RCC_REHEARSAL_DB_USER`, `RCC_REHEARSAL_DB_PASS`,
and `RCC_REHEARSAL_DB_SCHEMA` available securely through the environment or
Next.js local environment loading. The required host, port, user, and schema
are `127.0.0.1`, `3307`, `rcc_rehearsal_app`, and `rivercity_rehearsal`.
Never put the password in the command line.

From Git Bash, start a new local server bound to loopback:

```bash
RCC_CONTACT_REHEARSAL=1 pnpm exec next dev --hostname 127.0.0.1 --port 3000
```

Only development outside Vercel may enable this mode. Missing or invalid
configuration fails closed, without using production credentials. Each contact
database connection is checked with `DATABASE()` and `CURRENT_USER()` before
use. Verify the tunnel destination independently: database identity checks do
not authenticate the SSH server.

By default, email and GHL are simulated. Their normal status transitions are
recorded as `accepted` for the simulation; these statuses do **not** indicate
real provider acceptance.

To opt into real email and GHL requests, set `RCC_REHEARSAL_TEST_EMAIL` to a
test mailbox you control through the environment or local Next.js environment
loading, verify the SSH tunnel and GHL webhook target, and start with:

```bash
RCC_CONTACT_REHEARSAL=1 RCC_REHEARSAL_REAL_DELIVERY=1 pnpm exec next dev --hostname 127.0.0.1 --port 3000
```

Real delivery requires a valid test email, matching the submitted email, and
SMS consent must be unchecked. Nonmatching submissions are rejected before
persistence. The admin email is sent to the test mailbox instead of the normal
admin recipient; the GHL webhook uses the test contact email. GHL may trigger
external automations: verify the configured workflow is safe for testing and
does not send SMS independently of the submitted consent. Removing the real
delivery opt-in restores simulated delivery.

Use synthetic contact details, retain identifiers for controlled cleanup, and
stop the server when finished. Localhost is not an eligible analytics origin,
so neither attribution capture nor GA4 events occur there. The mode does not
change analytics eligibility.

### Rehearsal integration tests

The opt-in MySQL tests write synthetic `example.test` contacts and inquiries to
the migrated rehearsal database. They mock email and GHL, print fixture emails
and submission IDs for controlled cleanup, and do not delete records. Use the
dedicated `rcc_rehearsal_app` account and verify the SSH tunnel points to the
rehearsal server before running. Set `RCC_REHEARSAL_DB_HOST`,
`RCC_REHEARSAL_DB_PORT`, `RCC_REHEARSAL_DB_USER`, `RCC_REHEARSAL_DB_PASS`,
and `RCC_REHEARSAL_DB_SCHEMA` securely in the current environment; the harness
does not load environment files or use production credentials. Then run in
PowerShell:

```powershell
$env:RCC_RUN_REHEARSAL_TESTS = '1'
try { node --test .\tests\contact\submission.integration.test.cjs }
finally { Remove-Item Env:\RCC_RUN_REHEARSAL_TESTS }
```

The harness checks the exact host, port, user, schema, database identity, and
required unique indexes before writing. Retain its output for cleanup; never
put the password in a command, log, or repository file.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
