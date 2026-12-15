"use client";

import { memo } from "react";
import { ArrowUpRight, Check } from "@phosphor-icons/react";
import type { Exercise } from "@/types";

export const ExerciseIllustration = memo(function ExerciseIllustration({
  movement,
}: {
  movement: Exercise;
}) {
  return (
    <svg
      className={`exercise-illustration exercise-illustration-${movement}`}
      viewBox="0 0 280 185"
      aria-hidden="true"
    >
      {movement === "front_raise" ? (
        <>
          <path
            className="exercise-drawing-muted"
            d="M82 70l7 54-3 42M82 70l4 2 7 52m-3 40 3-36m-5-4h50q3 0 3 3v2q0 2-3 2H90m44 0v35m-7-35v33"
          />
          <path
            className="exercise-drawing-body"
            d="M99 54c-4-5-5-15-2-22 3-8 11-11 18-10 6 1 9 6 9 11l2 4-2 2v5c0 3-3 4-6 4l-2 7m-17-1c-6 3-8 9-7 20l2 37q14 3 28 0l-1-37m-5-19c4 2 6 5 7 8m-17-3q12-1 25 2v12q-12 1-22-1"
          />
          <path
            className="exercise-drawing-muted"
            d="M155 118c4 2 5 6 5 12v29l8 1c3 1 4 3 4 5h-6"
          />
          <path
            className="exercise-drawing-body"
            d="M94 111c-2 8 1 13 9 13h38l3 9v26m-22-48 30 2c4 1 4 5 3 10l-1 36m-10 0v7h22c0-4-5-7-12-7"
          />
          <path className="exercise-angle-guide" d="M130 26v35h65" />
          <path className="exercise-angle-arc" d="M135 36a26 26 0 0 1 20 20" />
          <path className="exercise-arrow-head" d="M139 39l-4-3 4-3M152 52l3 4 3-4" />
          <text className="exercise-angle-label" x="154" y="38">
            90°
          </text>
          <path
            className="exercise-drawing-active"
            d="M131 63l47 1 7-2c2-1 3 1 2 2l9 1c2 0 2 3 0 3l-1 2c0 1-2 1-5 1h-12l-47 1"
          />
        </>
      ) : (
        <>
          <path
            className="exercise-drawing-muted"
            d="M90 124V68q0-6 6-6h36q6 0 6 6v56m-53 0h58v6H85Zm4 6v36m50-36v36m-44-36v31m38-31v31"
          />
          <path
            className="exercise-drawing-body"
            d="M114 21c-8 0-12 6-12 14 0 9 5 14 12 14s12-5 12-14c0-8-4-14-12-14Zm-12 12c-2 0-2 6 0 6m24-6c2 0 2 6 0 6m-17 9v7m10-7v7m-11 0q6 6 12 0m-12 0-16 4-7 16 9 4 3-7m23-17 16 4 10 1v12h-15m-34 0 1 40q16 3 32 0l1-40"
          />
          <path
            className="exercise-drawing-body"
            d="m87 76-5 21c-1 4 1 7 5 10l14 10c3 2 6 1 5-2l-10-10-6-9 4-17"
          />
          <path
            className="exercise-drawing-body"
            d="M98 112c-4 4-4 10-2 16l1 31m15-33v33m18-47c4 4 4 10 2 16l-1 31m-15-33v33m-2-45v12m-17 33c-3 2-4 5-3 7h17v-4l-2-3Zm34 0c3 2 4 5 3 7h-17v-4l2-3Z"
          />
          <path
            className="exercise-drawing-active"
            d="M146 61l39 1 5-2c2-1 3 1 2 2l8 1c2 0 2 3 0 3l-1 2c-1 1-3 1-6 1h-9l-38 1"
          />
          <path className="exercise-motion-arrow" d="M148 107a44 44 0 0 0 28-28" />
          <path className="exercise-arrow-head" d="M171 81l5-2 2 5" />
          <path className="exercise-motion-arrow" d="M151 117a55 55 0 0 0 35-35" />
          <path className="exercise-arrow-head" d="M181 84l5-2 2 5" />
        </>
      )}
    </svg>
  );
});

export function ExerciseCard({
  pressed,
  movement,
  title,
  detail,
  disabled = false,
  onClick,
}: {
  pressed: boolean;
  movement: Exercise;
  title: string;
  detail: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      className="exercise-choice-card"
      type="button"
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
    >
      {pressed && (
        <Check className="exercise-selected-mark" size={20} weight="bold" aria-hidden="true" />
      )}
      <span className="exercise-artwork">
        <ExerciseIllustration movement={movement} />
      </span>
      <span className="exercise-choice-footer">
        <span className="exercise-choice-copy">
          <span className="exercise-choice-title">{title}</span>
          <span className="exercise-choice-detail">{detail}</span>
        </span>
        {!pressed && (
          <ArrowUpRight className="exercise-choice-arrow" size={18} weight="bold" aria-hidden="true" />
        )}
      </span>
    </button>
  );
}

export const ChecklistIllustration = memo(function ChecklistIllustration({
  kind,
}: {
  kind: "distance" | "fullView" | "lighting";
}) {
  return (
    <svg className={`placement-art placement-art-${kind}`} viewBox="0 0 64 56" aria-hidden="true">
      {kind === "distance" && (
        <>
          <path className="placement-art-muted" d="M20 39v6m-6 0 10 2 7-3-7-2Z" />
          <path
            className="placement-art-body"
            d="M14 14q0-3 3-2l9 3q2 1 2 4v21q0 2-3 1l-9-3q-2-1-2-4Z"
          />
          <path className="placement-art-muted" d="M16.5 16.5l9 3V37l-9-3Z" />
          <circle className="placement-art-accent-dot" cx="21" cy="16" r="1" />
          <path className="placement-art-guide" d="M28 21l30-7M28 33l30 11" />
          <path className="placement-art-muted" d="M56 16q3 13 0 26" />
          <text className="placement-art-label" x="31" y="30">
            1.5–2 m
          </text>
        </>
      )}
      {kind === "fullView" && (
        <>
          <path
            className="placement-art-accent"
            d="M12 17v-7q0-2 2-2h7m22 0h7q2 0 2 2v7M12 39v7q0 2 2 2h7m22 0h7q2 0 2-2v-7"
          />
          <path
            className="placement-art-fill"
            d="M32 14c-3 0-5 2.5-5 6s2 6 5 6 5-2.5 5-6-2-6-5-6Zm-2.5 11.5V28L22 30.5c-2 .7-3 2.5-3 5V43h26v-7.5c0-2.5-1-4.3-3-5L34.5 28v-2.5"
          />
          <path
            className="placement-art-body"
            d="M32 14c-3 0-5 2.5-5 6s2 6 5 6 5-2.5 5-6-2-6-5-6Zm-2.5 11.5V28L22 30.5c-2 .7-3 2.5-3 5V43m15.5-17.5V28l7.5 2.5c2 .7 3 2.5 3 5V43m-16-15q3 3 6 0M24 35v8.5h16V35"
          />
        </>
      )}
      {kind === "lighting" && (
        <>
          <defs>
            <linearGradient
              id="placement-lamp-beam"
              x1="33"
              y1="24"
              x2="55"
              y2="42"
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0%" stopColor="#8ce0ff" stopOpacity=".4" />
              <stop offset="55%" stopColor="#FFFEF2" stopOpacity=".16" />
              <stop offset="100%" stopColor="#8ce0ff" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path fill="url(#placement-lamp-beam)" d="M29 28l11-6 18 16-18 10Z" />
          <path className="placement-art-guide" d="M35 28l11 12m-8-14 13 9" />
          <path
            className="placement-art-body"
            d="M14 48h16q2 0 1-2H15q-1 0-1 2Zm6-2-4-16 10-13m-1-1 4-3m-2 2c3-4 8-3 10 0l3 7-11 6-3-8Z"
          />
          <path className="placement-art-accent" d="M29 28l11-6" />
          <circle className="placement-art-accent-dot" cx="16" cy="30" r="1.6" />
          <circle className="placement-art-accent-dot" cx="26" cy="17" r="1.6" />
        </>
      )}
    </svg>
  );
});
