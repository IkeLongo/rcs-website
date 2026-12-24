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

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
