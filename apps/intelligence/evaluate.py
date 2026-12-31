"""Backtest anonymized daily sales maps from stdin, with a common last complete date."""
import json
import sys
from collections import Counter
from datetime import date, timedelta
from forecast import Series, forecast


def evaluate(rows):
    end = date.fromisoformat(max(max(row) for row in rows))
    series = []
    for row in rows:
        days = min(730, (end - date.fromisoformat(min(row))).days + 1)
        series.append([row.get((end-timedelta(days=i)).isoformat(), 0)
                       for i in reversed(range(days))])
    for horizon in (7, 14, 28):
        volume = error = baseline = bias = covered = total_error = prior = 0
        models = Counter()
        for values in series:
            r = forecast(Series(through=end, values=values, horizon=horizon))
            e = r["evaluation"]
            if not e:
                continue
            models[r["model"]] += 1
            volume += sum(values[-horizon:])
            error += e["mae"] * horizon
            baseline += e["baselineMAE"] * horizon
            total_error += abs(e["actualTotal"]-e["predictedTotal"])
            prior += e["priorMAE"] * horizon
            bias += e["bias"] * horizon
            covered += e["coverage"]
        count = sum(models.values())
        print(dict(end=end.isoformat(), horizon=horizon, eligible=count, total=len(series),
                   models=dict(models), units=volume,
                   ordering_error=round(total_error/volume, 4) if volume else None,
                   previous_model=round(prior/volume, 4) if volume else None,
                   wape=round(error/volume, 4) if volume else None,
                   baseline=round(baseline/volume, 4) if volume else None,
                   bias=round(bias/(count*horizon), 3) if count else None,
                   coverage=round(covered/count, 3) if count else None), flush=True)


if __name__ == "__main__":
    evaluate(json.load(sys.stdin))
