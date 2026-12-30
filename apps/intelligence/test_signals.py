from datetime import date
from signals import Window, detect


def check(tail, base=10, **last):
    days = [dict(sold=x, stocked=True, trading=True)
            for x in [base]*(63-len(tail)) + tail]
    days[-1].update(last)
    return detect(Window(through=date(2025, 11, 1), days=days))


def test_spikes_and_recovery():
    assert check([25])["pattern"] == "single"
    assert check([25, 11, 25])["pattern"] == "repeated"
    result = check([25, 10, 25, 25])
    assert result["direction"] == "surge" and result["pattern"] == "sustained"
    assert check([20, 11])["pattern"] == "none"
    assert check([20, 11, 10])["pattern"] == "recovered"
    assert check([0, 1, 2])["direction"] == "decline"


def test_unavailable_and_sparse():
    assert check([0], stocked=False)["direction"] == "limited"
    assert check([20], stocked=False)["direction"] == "surge"
    assert check([0], trading=False)["direction"] == "closed"
    assert check([30], base=0)["direction"] == "insufficient"
    assert check([2], base=1)["direction"] == "normal"


def test_weekday_and_outlier_robustness():
    result = check([2, 3, 4, 5, 6, 7, 40]*9)
    assert result["direction"] == "normal"
    result = check([1000, 10, 10, 10, 10, 10, 10, 20])
    assert result["evidence"][-1]["expected"] == 10
    assert result["evidence"][-1]["change"] == 100
