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
`mysql2`. The CLI loads local Next.js environment files and uses the existing
`OVH_DB_*` connection settings. It requires TLS with certificate validation;
set `OVH_DB_SSL_CA` to the local CA certificate path if needed.

Before introspecting, confirm OVH's TLS and CA requirements and use a
least-privilege, read-only database account. After approval, run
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
