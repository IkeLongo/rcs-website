import type { Metadata } from "next";
import PrivateFeedbackForm from "@/app/components/reviews/PrivateFeedbackForm";
import { googleReviewUrl } from "@/lib/review";

export const metadata: Metadata = {
  title: "Share Private Feedback",
  description: "Send private feedback to RiverCity Creatives.",
  robots: {
    index: false,
    follow: false,
  },
};

type FeedbackPageProps = {
  searchParams: Promise<{ rating?: string | string[] }>;
};

export default async function FeedbackPage({
  searchParams,
}: FeedbackPageProps) {
  const { rating: ratingParam } = await searchParams;
  const initialRating =
    typeof ratingParam === "string" && /^[1-5]$/.test(ratingParam)
      ? Number(ratingParam)
      : 0;

  return (
    <main className="flex min-h-[calc(100svh-22rem)] items-center justify-center bg-alice-blue-500 px-2 py-8 md:min-h-[calc(100svh-16rem)]">
      <section className="mx-auto w-full max-w-[560px] rounded-2xl border border-navy-50 bg-white p-6 shadow-sm sm:p-8">
        <h1 className="text-left font-maven-pro text-[24px] font-semibold leading-tight text-navy-500">
          Share your feedback
        </h1>
        <p className="mt-2 text-left font-avenir !text-sm font-normal leading-relaxed !text-navy-700">
          Thank you for sharing your experience. Your feedback helps us improve
          our services.
        </p>
        <a
          href={googleReviewUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-3 inline-block rounded font-maven-pro text-sm font-semibold text-blue-700 underline underline-offset-2 hover:text-blue-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy-500 focus-visible:ring-offset-2"
        >
          Leave a Google review instead
        </a>
        <PrivateFeedbackForm initialRating={initialRating} />
      </section>
    </main>
  );
}
