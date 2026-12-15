"use client";

import { useMemo, type Ref } from "react";
import { Eye, EyeSlash, VideoCamera } from "@phosphor-icons/react";
import type { Light } from "@/types";
import { t, type Language } from "@/ui/i18n";

export function CameraView({
  videoRef,
  light,
  cameraReady,
  poseCanvasRef,
  poseOverlayEnabled,
  onTogglePoseOverlay,
  language,
  onSwitchCamera,
  cameraFacingMode,
  showHud = true,
  placeholder = "viewfinder",
}: {
  videoRef: Ref<HTMLVideoElement>;
  light: Light;
  cameraReady: boolean;
  poseCanvasRef: Ref<HTMLCanvasElement>;
  poseOverlayEnabled: boolean;
  onTogglePoseOverlay: () => void;
  language: Language;
  onSwitchCamera?: () => void;
  cameraFacingMode: "user" | "environment";
  showHud?: boolean;
  placeholder?: "viewfinder" | "camera";
}) {
  return (
    <div className="camera-panel" data-light={light} data-ready={cameraReady}>
      {cameraReady ? (
        <>
          <video
            ref={videoRef}
            className="camera-video"
            data-facing={cameraFacingMode}
            autoPlay
            playsInline
            muted
            aria-label={t(language, "cameraPreviewLabel")}
          />
          <canvas
            ref={poseCanvasRef}
            className="pose-overlay"
            data-facing={cameraFacingMode}
            data-visible={poseOverlayEnabled}
            aria-hidden="true"
          />
          {onSwitchCamera && (
            <button
              type="button"
              className="camera-switch"
              onClick={onSwitchCamera}
              aria-label={t(language, "switchCamera")}
              title={t(language, "switchCamera")}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M20 7v5h-5M4 17v-5h5M5.6 9A7 7 0 0 1 18 6l2 2M4 16l2 2a7 7 0 0 0 12.4-3" />
              </svg>
            </button>
          )}
          <button
            type="button"
            className="camera-pose-toggle"
            aria-pressed={poseOverlayEnabled}
            aria-label={t(language, poseOverlayEnabled ? "hidePoseGuide" : "showPoseGuide")}
            onClick={onTogglePoseOverlay}
          >
            {poseOverlayEnabled ? (
              <EyeSlash size={17} aria-hidden="true" />
            ) : (
              <Eye size={17} aria-hidden="true" />
            )}
            <span>{t(language, poseOverlayEnabled ? "hidePoseGuide" : "showPoseGuide")}</span>
          </button>
        </>
      ) : placeholder === "camera" ? (
        <div className="camera-placeholder camera-placeholder-minimal" aria-hidden="true">
          <div className="camera-idle-frame">
            <VideoCamera className="camera-idle-icon" size={44} weight="regular" />
          </div>
        </div>
      ) : (
        <div className="camera-placeholder" aria-hidden="true">
          <div className="camera-viewfinder">
            <span className="viewfinder-corner" />
            <span className="viewfinder-corner" />
            <span className="viewfinder-corner" />
            <span className="viewfinder-corner" />
            <span className="viewfinder-focus">
              <i />
              <i />
              <i />
              <i />
              <b />
            </span>
          </div>
        </div>
      )}
      {showHud && (
        <div className="camera-hud">
          <span className="pill">
            <span className="status-dot" aria-hidden="true" /> {t(language, cameraReady ? "cameraOn" : "cameraOff")}
          </span>
          <span className="pill">
            {t(
              language,
              cameraReady
                ? light === "red"
                  ? "formCheck"
                  : light === "yellow"
                    ? "adjust"
                    : "readyStatus"
                : "cameraOff",
            )}
          </span>
        </div>
      )}
    </div>
  );
}

export function LeanChart({ values, label }: { values: number[]; label: string }) {
  const points = useMemo(() => {
    if (!values.length) return "0,96 600,96";
    return values
      .map(
        (value, index) =>
          `${(index / Math.max(1, values.length - 1)) * 600},${150 - Math.min(value, 12) * 9}`,
      )
      .join(" ");
  }, [values]);
  return (
    <div className="surface chart-wrap">
      <div className="mb-2 flex items-center justify-between">
        <strong>{label}</strong>
        <span className="pill" aria-hidden="true">°</span>
      </div>
      <svg
        viewBox="0 0 600 170"
        role="img"
        aria-label={label}
        className="h-36 w-full overflow-visible"
      >
        {[42, 78, 114, 150].map((y) => (
          <line
            key={y}
            x1="0"
            x2="600"
            y1={y}
            y2={y}
            stroke="rgba(255,255,255,.07)"
            strokeDasharray="4 7"
          />
        ))}
        <polyline
          points={points}
          fill="none"
          stroke="#FFFEF2"
          strokeWidth="4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
}
