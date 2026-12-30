"""Robust same-weekday outlier detection on completed outlet days."""
from datetime import date, timedelta
from statistics import median
from pydantic import BaseModel, ConfigDict, Field


class Observation(BaseModel):
    model_config = ConfigDict(extra="forbid")
    sold: float = Field(ge=0, le=1e12)
    stocked: bool
    trading: bool


class Window(BaseModel):
    model_config = ConfigDict(extra="forbid")
    through: date
    days: list[Observation] = Field(min_length=63, max_length=63)


def evaluate(window, i):
    current = window.days[i]
    sample = [day.sold for day in window.days[i-56:i:7]
              if day.trading and day.stocked]
    row = dict(day=window.through - timedelta(days=62-i), sold=current.sold,
               stocked=current.stocked, samples=len(sample), expected=None,
               change=None, direction="insufficient")
    if not current.trading:
        return dict(row, direction="closed")
    if len(sample) < 4 or sum(x > 0 for x in sample) < 3:
        return row
    center = median(sample)
    if center <= 0:
        return row
    # Scale median absolute deviation to resist single-day spikes in training.
    spread = 1.4826 * median(abs(x-center) for x in sample)
    delta = current.sold - center
    threshold = max(center * .5, 2.5 * spread, 2)
    direction = "normal"
    if delta >= threshold:
        direction = "surge"
    elif not current.stocked:
        direction = "limited"
    elif -delta >= threshold:
        direction = "decline"
    return dict(row, direction=direction, expected=round(center, 3),
                change=round(delta / center * 100, 1))


def detect(window: Window):
    evidence = [evaluate(window, i) for i in range(56, 63)]
    recent = [r["direction"] for r in evidence if r["direction"] != "closed"][-5:]
    current = evidence[-1]["direction"]
    matches = recent.count(current) if current in ("surge", "decline") else 0
    pattern = "none"
    if matches:
        pattern = "sustained" if matches >= 3 else "single" if matches == 1 else "repeated"
    elif current == "normal" and recent[-2:] == ["normal", "normal"]:
        pattern = "recovered"
    return dict(version="weekday-mad-v1", direction=current, pattern=pattern,
                matches=matches, evidence=evidence)
