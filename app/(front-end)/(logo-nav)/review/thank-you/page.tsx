import Link from "next/link";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Thank You",
  description: "Thank you for sharing your feedback with RiverCity Creatives.",
  robots: {
    index: false,
    follow: false,
  },
};

export default function ReviewThankYouPage() {
  return (
    <main className="flex min-h-[calc(100svh-22rem)] items-center justify-center bg-alice-blue-500 px-2 py-8 md:min-h-[calc(100svh-16rem)]">
      <section className="mx-auto w-full max-w-[480px] rounded-2xl border border-navy-50 bg-white p-6 text-center shadow-sm sm:p-8">
        <div
          aria-hidden="true"
          className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-light-green-100 text-green-800"
        >
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none">
            <path
              d="m5 12 4 4L19 6"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </div>
        <h1 className="mt-4 font-maven-pro text-[24px] font-semibold leading-tight text-navy-500">
          Thank you for your feedback!
        </h1>
        <p className="mt-2 font-avenir !text-base leading-relaxed !text-navy-700">
          Your feedback has been received. We appreciate you taking the time to
          share your experience and help us improve.
        </p>
        <Link
          href="/"
          className="mt-6 inline-flex min-h-12 w-full items-center justify-center rounded-xl bg-lime-500 px-6 py-3 font-maven-pro text-base font-semibold text-navy-800 transition-colors hover:bg-light-green-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy-500 focus-visible:ring-offset-2 motion-reduce:transition-none"
        >
          Return to home
        </Link>
      </section>
    </main>
  );
}
