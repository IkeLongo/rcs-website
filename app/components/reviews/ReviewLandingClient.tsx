"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import StarRating from "./StarRating";

type ReviewLandingClientProps = {
  googleReviewUrl: string;
  initialRating: number;
};

export default function ReviewLandingClient({
  googleReviewUrl,
  initialRating,
}: ReviewLandingClientProps) {
  const [selectedRating, setSelectedRating] = useState(initialRating);
  const router = useRouter();
  const navigating = useRef(false);

  useEffect(() => {
    function handlePageShow() {
      navigating.current = false;
    }

    window.addEventListener("pageshow", handlePageShow);
    return () => window.removeEventListener("pageshow", handlePageShow);
  }, []);

  function handleActivate(rating: number) {
    if (navigating.current) return;
    navigating.current = true;

    if (rating >= 4) {
      window.location.assign(googleReviewUrl);
    } else {
      router.push(`/review/feedback?rating=${rating}`);
    }
  }

  return (
    <section className="mx-auto w-full max-w-[480px] rounded-2xl border border-navy-50 bg-white p-6 shadow-sm sm:p-8">
      <h1 className="text-left font-maven-pro text-[24px] font-semibold leading-tight text-navy-500">
        Leave a review
      </h1>
      <p className="mt-2 text-left font-avenir !text-sm font-normal leading-relaxed !text-gray-900">
        How was your experience with RiverCity Creatives?
      </p>

      <div className="mt-6">
        <StarRating
          selected={selectedRating}
          onSelect={setSelectedRating}
          onActivate={handleActivate}
        />
      </div>
    </section>
  );
}
