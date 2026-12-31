"""Daily sales forecasting. All features at an origin use its training prefix only."""
from datetime import date, timedelta
from math import ceil, cos, pi, sin
from statistics import mean
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, FiniteFloat, model_validator
from sklearn.linear_model import Ridge


class Series(BaseModel):
    model_config = ConfigDict(extra="forbid")
    through: date
    values: list[FiniteFloat] = Field(max_length=730)
    horizon: Literal[7, 14, 28]

    @model_validator(mode="after")
    def validate_sales(self):
        if not 1900 <= self.through.year <= 9900 or any(
            x < 0 or x > 1e12 for x in self.values
        ):
            raise ValueError("Invalid history")
        return self


def baseline(values, horizon):
    # The four most recent observations for the same day of the week.
    return [mean(values[-7 + i % 7::-7][:4]) for i in range(horizon)]


def seasonal(values, horizon):
    # Blend a stable local level with the same calendar period 52 weeks ago.
    level = mean(values[-28:])
    if len(values) < 371:
        return [level] * horizon
    return [0.5 * level + 0.5 * mean(values[len(values)-371+i:len(values)-356+i])
            for i in range(horizon)]


def regression(values, horizon):
    # Train a separate direct model per horizon using only known lag windows.
    # The weekly and annual calendar terms repeat forward without future sales.
    features = {}
    def row(origin, lead):
        day = origin + lead
        angle = 2 * pi * day / 365.25
        weekly = [int(day % 7 == j) for j in range(7)]
        annual = [sin(angle), cos(angle), sin(2 * angle), cos(2 * angle)]
        if origin not in features:
            features[origin] = (mean(values[origin-7:origin]), mean(values[origin-28:origin]),
                                baseline(values[:origin], 7))
        weekly_mean, monthly_mean, weekdays = features[origin]
        weekday_mean = weekdays[lead % 7]
        return weekly + (annual if len(values) >= 365 else []) + [
            weekly_mean, monthly_mean, weekday_mean
        ]

    examples = [(i, j) for i in range(28, len(values) - horizon + 1, 7)
                for j in range(horizon)]
    model = Ridge(alpha=3, solver="cholesky")
    model.fit([row(i, j) for i, j in examples], [values[i + j] for i, j in examples])
    return [max(0.0, float(x)) for x in model.predict(
        [row(len(values), j) for j in range(horizon)]
    )]


def errors(actual, prediction):
    return [abs(x - y) for x, y in zip(actual, prediction, strict=True)]


def forecast(series: Series):
    y, h = series.values, series.horizon
    n = len(y)
    recent = y[-56:]
    positive = sum(x > 0 for x in recent)
    result = dict(version="demand-v2", days=n, positive=positive,
                  through=series.through, horizon=h, evaluation=None,
                  peak=None, points=[], model="insufficient")
    if n < 28 or positive < 7:
        return result

    # Non-overlapping rolling windows. Reserve the newest block for reporting
    # only; it never selects the winner or sets the uncertainty band.
    origins = sorted(i for i in range(n - h, 27 + h, -h))[-7:]
    selected = "weekday"
    models = {"weekday": baseline, "ridge": regression, "seasonal": seasonal}
    radius = None
    if len(origins) >= 4:
        scores = {key: [] for key in models}
        for i in origins[:-1]:
            actual = y[i:i + h]
            for key, predict in models.items():
                scores[key].extend(errors(actual, predict(y[:i], h)))
        selected = min(scores, key=lambda key: sum(scores[key]))
        residuals = sorted(scores[selected])
        radius = residuals[min(len(residuals), ceil(.9 * (len(residuals) + 1))) - 1]
        test = y[-h:]
        b = errors(test, baseline(y[:-h], h))
        r = errors(test, regression(y[:-h], h))
        prediction = models[selected](y[:-h], h)
        chosen = errors(test, prediction)
        result["evaluation"] = dict(
            bias=round(mean(prediction)-mean(test), 3),
            predictedTotal=round(sum(prediction), 3), actualTotal=round(sum(test), 3),
            priorMAE=round(mean(r if sum(scores["ridge"]) < sum(scores["weekday"]) else b), 3),
            seasonalMAE=round(mean(errors(test, seasonal(y[:-h], h))), 3),
            windows=len(origins) - 1, baselineMAE=round(mean(b), 3),
            ridgeMAE=round(mean(r), 3), mae=round(mean(chosen), 3),
            coverage=round(sum(e <= radius for e in chosen) / h, 3),
            wape=round(sum(chosen) / sum(test), 4) if sum(test) else None,
            holdoutStart=series.through - timedelta(days=h - 1),
        )

    result["model"] = selected
    predictions = models[selected](y, h)
    previous = sum(y[-28:-7]) / 3
    result["trend"] = dict(lastWeek=sum(y[-7:]), typicalWeek=round(previous, 3),
                           change=round(sum(y[-7:])/previous-1, 3) if previous else None)
    weekday = [mean(recent[i::7]) for i in range(7)]
    if max(weekday) > min(weekday):
        result["peak"] = (series.through.weekday() - len(recent) + 1 +
                          weekday.index(max(weekday))) % 7
    result["points"] = [
        dict(day=series.through + timedelta(days=i + 1), units=round(v, 3),
             low=round(max(0, v - radius), 3) if radius is not None else None,
             high=round(v + radius, 3) if radius is not None else None)
        for i, v in enumerate(predictions)
    ]
    return result