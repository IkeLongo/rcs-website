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
configured in `lib/analytics/attribution-config.ts`; add campaign and content
identifiers there before using them. Search terms are not stored. Attribution is
cleared when analytics consent is withdrawn. Only approved static landing paths
are recorded; dynamic paths are excluded. This does not send an analytics event
or attach attribution to a lead.

The allowlists and existing URL filters minimize PII exposure but are not a
universal PII detection guarantee.

## Unified contact backend

`lib/contact/submission.ts` prepares a unified submission workflow but is not
wired to either existing contact endpoint. Production has not been migrated;
do not enable the workflow until the contact migration is approved and applied.
It requires the current form's name, email, ten-digit phone, company, message,
SMS-consent boolean, honeypot, form-load timestamp, and a UUID `submissionId`.
Name and company are trimmed, email is lowercased, phone is reduced to digits,
and message line endings are normalized before persistence and idempotency
comparison. Message whitespace is preserved. SMS consent is recorded with
server-generated UTC time and version `contact-form-v1` when granted. This
version assumes the existing form's consent wording; update the version if
that wording changes before the workflow is enabled.

The future endpoint must pass `{ analyticsConsent: true }` only when the current
analytics preference is granted. Otherwise optional attribution is omitted;
invalid attribution is also omitted without blocking the inquiry. Changing
normalized submission data, including retained attribution, for an existing UUID
returns a conflict. Reuse the same UUID and payload for retries.

Email and GHL are attempted only after commit; their statuses are independent
and provider acceptance does not guarantee delivery. Retries never resend them.
A crash or status-update failure can leave a delivery pending or processing
and require manual reconciliation; an ambiguous commit should be retried with
the same UUID. The future endpoint must map internal spam rejection without
revealing the spam check, and must not report it as a captured inquiry internally.
No GA4 event or GHL attribution field mapping is implemented.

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
