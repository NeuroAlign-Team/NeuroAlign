"""Random Forest rep classifier and kinematic session embedding service."""

from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any

from app.schemas.ml import PredictRepRequest, PredictRepResponse
from app.schemas.session import SessionSummaryPayload

EXPECTED_CLASSES = ("clean", "lean", "shrug", "combined")
EXPECTED_FEATURES = (
    "peakLean",
    "peakShrug",
    "minTorso",
    "peakArm",
    "durationMs",
    "riseSpeed",
)


def _model_is_ready(model: dict[str, Any] | None) -> bool:
    if not isinstance(model, dict):
        return False
    if model.get("algorithm") != "random_forest":
        return False
    if tuple(model.get("classes", ())) != EXPECTED_CLASSES:
        return False
    if tuple(model.get("features", ())) != EXPECTED_FEATURES:
        return False
    mean = model.get("mean", [])
    std = model.get("std", [])
    trees = model.get("trees", [])
    if len(mean) != len(EXPECTED_FEATURES) or len(std) != len(EXPECTED_FEATURES) or not trees:
        return False
    if not all(isinstance(v, (int, float)) and math.isfinite(v) for v in [*mean, *std]):
        return False
    return all(v > 0 for v in std)


class MLService:
    """Loads the Random Forest model and computes rep predictions & kinematic vectors."""

    def __init__(self, model_path: str | Path) -> None:
        self._model_path = Path(model_path)
        self._model: dict[str, Any] | None = None
        self.reload()

    def reload(self) -> None:
        """Load and validate model.json from disk."""
        if not self._model_path.exists():
            self._model = None
            return
        try:
            loaded = json.loads(self._model_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            self._model = None
            return
        self._model = loaded if _model_is_ready(loaded) else None

    @property
    def is_ready(self) -> bool:
        """Return True when the Random Forest model is loaded and valid."""
        return self._model is not None

    def predict_rep(self, payload: PredictRepRequest) -> PredictRepResponse:
        """Classify a repetition using the exact decision-tree ensemble in model.json."""
        if not self._model:
            return PredictRepResponse(label="unknown", probs={})

        raw_values = [
            payload.peak_lean,
            payload.peak_shrug,
            payload.min_torso,
            payload.peak_arm,
            payload.duration_ms,
            payload.rise_speed,
        ]
        if not all(math.isfinite(v) for v in raw_values):
            return PredictRepResponse(label="unknown", probs={})

        mean = self._model["mean"]
        std = self._model["std"]
        trees = self._model["trees"]
        classes = self._model["classes"]

        standardized = [(val - mean[i]) / std[i] for i, val in enumerate(raw_values)]
        probabilities = [0.0] * len(classes)
        tree_count = len(trees)

        for tree in trees:
            left = tree["childrenLeft"]
            right = tree["childrenRight"]
            features = tree["feature"]
            thresholds = tree["threshold"]
            values = tree["values"]
            node = 0
            steps = 0
            node_count = len(left)
            while left[node] != -1:
                if steps >= node_count:
                    return PredictRepResponse(label="unknown", probs={})
                steps += 1
                feat_idx = features[node]
                node = left[node] if standardized[feat_idx] <= thresholds[node] else right[node]
                if node < 0 or node >= node_count:
                    return PredictRepResponse(label="unknown", probs={})
            leaf_values = values[node]
            for idx in range(len(classes)):
                probabilities[idx] += leaf_values[idx] / tree_count

        probs = {name: probabilities[idx] for idx, name in enumerate(classes)}
        best_idx = max(range(len(classes)), key=lambda i: probabilities[i])
        return PredictRepResponse(label=classes[best_idx], probs=probs)

    @staticmethod
    def compute_kinematic_vector(summary: SessionSummaryPayload) -> list[float]:
        """Compute an 8-dimensional normalized vector for pgvector/cosine session similarity."""
        total = max(1, summary.true_reps + summary.blocked_reps)
        reps = summary.reps
        if reps:
            mean_lean = sum(r.peak_lean for r in reps) / len(reps)
            mean_shrug = sum(r.peak_shrug for r in reps) / len(reps)
            mean_torso = sum(r.min_torso for r in reps) / len(reps)
            mean_duration = sum(r.duration_ms for r in reps) / len(reps)
            mean_speed = sum(r.rise_speed for r in reps) / len(reps)
        else:
            mean_lean = mean_shrug = mean_duration = mean_speed = 0.0
            mean_torso = 1.0

        return [
            round(summary.true_reps / total, 6),
            round(summary.form_score / 100.0, 6),
            round(summary.max_pain_free_angle / 180.0, 6),
            round(min(1.0, max(0.0, mean_lean / 30.0)), 6),
            round(min(1.0, max(0.0, mean_shrug / 30.0)), 6),
            round(min(1.0, max(0.0, mean_torso)), 6),
            round(min(1.0, max(0.0, mean_duration / 10000.0)), 6),
            round(min(1.0, max(0.0, mean_speed / 120.0)), 6),
        ]
