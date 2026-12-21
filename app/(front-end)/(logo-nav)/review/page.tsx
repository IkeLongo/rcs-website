import type { Metadata } from "next";
import ReviewLandingClient from "@/app/components/reviews/ReviewLandingClient";
import { googleReviewUrl } from "@/lib/review";

export const metadata: Metadata = {
  title: "Leave a Review",
  description: "Share your experience with RiverCity Creatives.",
  robots: {
    index: false,
    follow: false,
  },
};

type ReviewPageProps = {
  searchParams: Promise<{ rating?: string | string[] }>;
};

export default async function ReviewPage({ searchParams }: ReviewPageProps) {
  const { rating: ratingParam } = await searchParams;
  const initialRating =
    typeof ratingParam === "string" && /^[1-5]$/.test(ratingParam)
      ? Number(ratingParam)
      : 0;
  return (
    <main className="flex min-h-[calc(100svh-22rem)] items-center justify-center bg-alice-blue-500 px-2 py-8 md:min-h-[calc(100svh-16rem)]">
      <div className="w-full max-w-xl">
        <ReviewLandingClient
          googleReviewUrl={googleReviewUrl}
          initialRating={initialRating}
        />
      </div>
    </main>
  );
}
