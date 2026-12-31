from forecast import seasonal
from test_forecast import predict


def test_seasonal_history_and_direction():
    assert seasonal([4]*370, 7) == [4]*7
    assert seasonal([12]*30+[4]*341, 7) == [8]*7
    shock = predict([3]*520 + [6]*7)
    assert shock["evaluation"]["bias"] == -3
    assert shock["trend"]["change"] == 1
    assert shock["evaluation"]["seasonalMAE"] == 3
    assert predict([3]*520+[0]*7)["evaluation"]["wape"] is None
