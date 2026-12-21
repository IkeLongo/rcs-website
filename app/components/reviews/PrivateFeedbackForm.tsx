"use client";

import Link from "next/link";
import { useState } from "react";
import StarRating from "./StarRating";

type PrivateFeedbackFormProps = {
  initialRating: number;
};

type FieldErrors = {
  firstName?: string;
  lastName?: string;
  email?: string;
  message?: string;
};

type SubmissionStatus = "idle" | "submitting" | "error";

export default function PrivateFeedbackForm({
  initialRating,
}: PrivateFeedbackFormProps) {
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [rating, setRating] = useState(initialRating);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [submissionStatus, setSubmissionStatus] =
    useState<SubmissionStatus>("idle");
  const [formError, setFormError] = useState("");

  const backHref = rating ? `/review?rating=${rating}` : "/review";

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError("");

    const errors: FieldErrors = {};
    if (!firstName.trim()) errors.firstName = "Please enter your first name.";
    if (!lastName.trim()) errors.lastName = "Please enter your last name.";
    if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      errors.email = "Please enter a valid email address.";
    }
    if (!message.trim()) errors.message = "Please enter your feedback.";

    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      setSubmissionStatus("idle");
      return;
    }

    setSubmissionStatus("error");
    setFormError(
      "Submission is not connected yet. Your feedback has not been sent.",
    );
  }

  return (
    <form
      onSubmit={handleSubmit}
      noValidate
      className="mt-5 space-y-4 text-left"
    >
      <div className="rounded-xl border border-blue-100 bg-blue-50 px-3 py-2">
        <p className="text-left font-avenir !text-sm leading-relaxed !text-navy-700">
          This form is not connected yet, so anything entered here will not be
          sent. Once connected, your feedback will be sent privately to
          RiverCity Creatives.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label
            htmlFor="review-first-name"
            className="mb-1.5 block font-maven-pro text-sm font-semibold text-navy-700"
          >
            First name <span aria-hidden="true">*</span>
          </label>
          <input
            id="review-first-name"
            name="firstName"
            type="text"
            autoComplete="given-name"
            required
            maxLength={100}
            value={firstName}
            onChange={(event) => setFirstName(event.target.value)}
            aria-invalid={Boolean(fieldErrors.firstName)}
            aria-describedby={
              fieldErrors.firstName ? "review-first-name-error" : undefined
            }
            className="h-11 w-full rounded-xl border border-gray-200 bg-white px-4 font-avenir text-base text-navy-500 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-200"
          />
          {fieldErrors.firstName && (
            <p
              id="review-first-name-error"
              role="alert"
              className="mt-1.5 font-avenir text-sm text-red-700"
            >
              {fieldErrors.firstName}
            </p>
          )}
        </div>

        <div>
          <label
            htmlFor="review-last-name"
            className="mb-1.5 block font-maven-pro text-sm font-semibold text-navy-700"
          >
            Last name <span aria-hidden="true">*</span>
          </label>
          <input
            id="review-last-name"
            name="lastName"
            type="text"
            autoComplete="family-name"
            required
            maxLength={100}
            value={lastName}
            onChange={(event) => setLastName(event.target.value)}
            aria-invalid={Boolean(fieldErrors.lastName)}
            aria-describedby={
              fieldErrors.lastName ? "review-last-name-error" : undefined
            }
            className="h-11 w-full rounded-xl border border-gray-200 bg-white px-4 font-avenir text-base text-navy-500 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-200"
          />
          {fieldErrors.lastName && (
            <p
              id="review-last-name-error"
              role="alert"
              className="mt-1.5 font-avenir text-sm text-red-700"
            >
              {fieldErrors.lastName}
            </p>
          )}
        </div>
      </div>

      <div>
        <label
          htmlFor="review-email"
          className="mb-1.5 block font-maven-pro text-sm font-semibold text-navy-700"
        >
          Email address{" "}
          <span className="font-normal text-gray-700">(optional)</span>
        </label>
        <input
          id="review-email"
          name="email"
          type="email"
          autoComplete="email"
          maxLength={254}
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          aria-invalid={Boolean(fieldErrors.email)}
          aria-describedby={
            fieldErrors.email ? "review-email-error" : undefined
          }
          className="h-11 w-full rounded-xl border border-gray-200 bg-white px-4 font-avenir text-base text-navy-500 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-200"
        />
        {fieldErrors.email && (
          <p
            id="review-email-error"
            role="alert"
            className="mt-1.5 font-avenir text-sm text-red-700"
          >
            {fieldErrors.email}
          </p>
        )}
      </div>

      <fieldset>
        <legend className="mb-2 block font-maven-pro text-sm font-semibold text-navy-700">
          Your rating{" "}
          <span className="font-normal text-gray-700">(optional)</span>
        </legend>
        <StarRating selected={rating} onSelect={setRating} />
        {rating > 0 && (
          <div className="mt-2 flex items-center justify-center gap-3">
            <span className="font-avenir text-sm text-navy-700">
              {rating} out of 5 stars
            </span>
            <button
              type="button"
              onClick={() => setRating(0)}
              className="rounded font-avenir text-sm text-blue-700 underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy-500"
            >
              Clear rating
            </button>
          </div>
        )}
      </fieldset>

      <div>
        <label
          htmlFor="review-message"
          className="mb-1.5 block font-maven-pro text-sm font-semibold text-navy-700"
        >
          Feedback message <span aria-hidden="true">*</span>
        </label>
        <textarea
          id="review-message"
          name="message"
          required
          rows={4}
          maxLength={4000}
          value={message}
          onChange={(event) => setMessage(event.target.value)}
          aria-invalid={Boolean(fieldErrors.message)}
          aria-describedby={
            fieldErrors.message ? "review-message-error" : undefined
          }
          className="min-h-[120px] w-full resize-y rounded-xl border border-gray-200 bg-white px-4 py-3 font-avenir text-base text-navy-500 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-200"
        />
        {fieldErrors.message && (
          <p
            id="review-message-error"
            role="alert"
            className="mt-1.5 font-avenir text-sm text-red-700"
          >
            {fieldErrors.message}
          </p>
        )}
      </div>

      {formError && (
        <p
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 font-avenir text-sm text-red-800"
        >
          {formError}
        </p>
      )}

      <div className="flex flex-col-reverse gap-3 pt-1 sm:flex-row sm:items-center sm:justify-between">
        <Link
          href={backHref}
          className="inline-flex min-h-12 items-center justify-center rounded-xl border border-blue-200 bg-white px-5 py-3 font-maven-pro text-base font-semibold text-navy-500 transition-colors hover:bg-blue-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy-500 focus-visible:ring-offset-2 motion-reduce:transition-none"
        >
          Back
        </Link>
        <button
          type="submit"
          disabled={submissionStatus === "submitting"}
          className="inline-flex min-h-12 items-center justify-center rounded-xl bg-lime-500 px-6 py-3 font-maven-pro text-base font-semibold text-navy-800 transition-colors hover:bg-light-green-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60 motion-reduce:transition-none"
        >
          {submissionStatus === "submitting"
            ? "Sending..."
            : "Send private feedback"}
        </button>
      </div>
    </form>
  );
}
