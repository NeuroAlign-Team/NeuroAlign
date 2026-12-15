"""Shared Pydantic schema base configuration and domain enums."""

from typing import Literal

from pydantic import BaseModel, ConfigDict
from pydantic.alias_generators import to_camel

Mode = Literal["stroke", "frozen", "gym"]
Exercise = Literal["front_raise", "side_raise"]
Side = Literal["left", "right"]
Language = Literal["en", "ta"]
Reason = Literal["lean", "shrug", "forward"]
PatientCondition = Literal["stroke", "frozen", "fracture", "general"]
PatientReach = Literal["none", "waist", "chest", "shoulder", "above"]
PlanStatus = Literal["ready", "assessment", "paused"]
PlanAdjustment = Literal["initial", "progress", "hold", "reduce", "posture", "pain"]
JobStatus = Literal["queued", "processing", "completed", "failed"]


class CamelModel(BaseModel):
    """Base schema supporting both snake_case inputs and camelCase JSON output."""

    model_config = ConfigDict(
        alias_generator=to_camel,
        populate_by_name=True,
        from_attributes=True,
    )
