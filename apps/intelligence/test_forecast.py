from datetime import date
from math import isfinite

import pytest
import asyncio
from httpx import ASGITransport, AsyncClient

from forecast import Series, baseline, forecast
from main import app


def predict(values, h=7):
    return forecast(Series(through=date(2024, 12, 31), values=values, horizon=h))


def test_short_or_intermittent_history():
    for values in [[], [2]*27, [0]*52 + [1]*4]:
        assert predict(values)["model"] == "insufficient"
    estimate = predict([1]*28)
    assert estimate["evaluation"] is None
    assert estimate["points"][0]["low"] is None


@pytest.mark.parametrize("h", [7, 14, 28])
def test_weekly_pattern_and_dates(h):
    week = [8, 3, 2, 7, 4, 2, 1]
    result = predict(week * 32, h)
    assert result["model"] == "weekday"
    assert result["evaluation"]["mae"] == 0
    assert result["peak"] == 2
    assert result["points"][0]["day"] == date(2025, 1, 1)
    assert [p["units"] for p in result["points"]] == week * (h // 7)


def test_holdout_is_not_used_for_selection():
    data = [i / 3 + i % 7 for i in range(140)]
    a = predict(data + [0]*7)
    b = predict(data + [300]*7)
    assert a["model"] == b["model"] == "ridge"
    assert a["evaluation"]["wape"] is None
    assert b["evaluation"]["mae"] != a["evaluation"]["mae"]
    assert a["evaluation"]["baselineMAE"] == round(sum(baseline(data, 7))/7, 3)
    for point in b["points"]:
        assert 0 <= point["low"] <= point["units"] <= point["high"]
        assert isfinite(point["high"])


def test_internal_only(monkeypatch):
    monkeypatch.setenv("STOCKWEAVE_INTERNAL_KEY", "test")

    async def check():
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            body = {"through": "2025-12-31", "values": [4]*30, "horizon": 7}
            assert (await client.post("/internal/forecast", json=body)).status_code == 403
            client.headers["Authorization"] = "Bearer test"
            assert (await client.post("/internal/forecast", json=body)).status_code == 200
            for patch in [{"values": [-1]}, {"values": [0]*731}, {"horizon": 9}]:
                assert (await client.post("/internal/forecast", json=body | patch)).status_code == 422

    asyncio.run(check())
