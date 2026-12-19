from datetime import date
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


class StrictContractModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class SampledWinter(StrictContractModel):
    scenario_id: int = Field(gt=0)
    closure_start: date
    closure_end: date
    duration_days: int = Field(gt=0)
    weight: float = Field(default=1.0, gt=0)

    @field_validator("closure_start", "closure_end", mode="before")
    @classmethod
    def parse_iso_date(cls, value):
        if isinstance(value, str):
            return date.fromisoformat(value)
        return value


class Centre(StrictContractModel):
    centre_id: str
    name: str
    district: str
    circle: str
    lat: float
    lon: float
    altitude_m: float
    souls_phh: int = Field(ge=0)
    cards_aay: int = Field(ge=0)
    souls_npnh: int = Field(ge=0)
    households: int = Field(ge=0)
    road_distance_km: float = Field(ge=0)
    walk_hours: float = Field(ge=0)
    access_class: Literal["road", "track", "walk_in"]
    storage_capacity_mt: float = Field(ge=0)
    depot: str
