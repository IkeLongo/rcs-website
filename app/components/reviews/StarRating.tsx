"use client";

import { useRef, useState } from "react";

type StarRatingProps = {
  selected: number;
  onSelect: (rating: number) => void;
  onActivate?: (rating: number) => void;
};

const STAR_COUNT = 5;

export default function StarRating({
  selected,
  onSelect,
  onActivate,
}: StarRatingProps) {
  const [hovered, setHovered] = useState<number | null>(null);
  const starRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const filled = hovered ?? selected ?? 0;

  function handleKeyDown(
    event: React.KeyboardEvent<HTMLButtonElement>,
    rating: number,
  ) {
    let nextRating: number;

    switch (event.key) {
      case "ArrowRight":
      case "ArrowUp":
        nextRating = rating === STAR_COUNT ? 1 : rating + 1;
        break;
      case "ArrowLeft":
      case "ArrowDown":
        nextRating = rating === 1 ? STAR_COUNT : rating - 1;
        break;
      default:
        return;
    }

    event.preventDefault();
    onSelect(nextRating);
    starRefs.current[nextRating - 1]?.focus();
  }

  return (
    <div
      role="radiogroup"
      aria-label="Rate your experience"
      className="flex max-w-full items-center justify-center gap-2 max-[320px]:gap-1 sm:gap-3"
      onPointerLeave={() => setHovered(null)}
    >
      {Array.from({ length: STAR_COUNT }, (_, index) => {
        const rating = index + 1;
        const isFilled = rating <= filled;
        const isEmphasized = rating === hovered || rating === selected;

        return (
          <button
            key={rating}
            ref={(element) => {
              starRefs.current[index] = element;
            }}
            type="button"
            role="radio"
            aria-label={`${rating} ${rating === 1 ? "star" : "stars"}`}
            aria-checked={selected === rating}
            tabIndex={
              selected === rating || (selected === 0 && rating === 1) ? 0 : -1
            }
            onClick={() => {
              onSelect(rating);
              onActivate?.(rating);
            }}
            onKeyDown={(event) => handleKeyDown(event, rating)}
            onPointerEnter={(event) => {
              if (event.pointerType !== "touch") setHovered(rating);
            }}
            onPointerCancel={() => setHovered(null)}
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl outline-none transition-transform duration-100 active:scale-90 focus-visible:ring-2 focus-visible:ring-navy-500 focus-visible:ring-offset-2 motion-reduce:!transition-none motion-reduce:active:scale-100"
          >
            <svg
              aria-hidden="true"
              width="48"
              height="48"
              viewBox="0 0 24 24"
              className={`h-12 w-12 motion-reduce:!transform-none motion-reduce:!transition-none ${
                isFilled ? "fill-[#F5A623]" : "fill-[#CBD2E0]"
              } ${isEmphasized ? "scale-[1.12]" : "scale-100"}`}
              style={{
                transition: "fill 0.1s, transform 0.1s, filter 0.1s",
                filter: isFilled
                  ? "drop-shadow(0 1px 3px rgba(245, 166, 35, 0.3))"
                  : "none",
                transformBox: "fill-box",
                transformOrigin: "center",
              }}
            >
              <path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" />
            </svg>
          </button>
        );
      })}
    </div>
  );
}
