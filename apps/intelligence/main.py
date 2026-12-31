import os
import secrets
from typing import Annotated

from fastapi import FastAPI, Header, HTTPException

from signals import Window, detect
from forecast import Series, forecast

app = FastAPI(title="StockWeave Intelligence", docs_url=None, redoc_url=None, openapi_url=None)


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ready"}


def authenticate(authorization: str):
    key = os.getenv("STOCKWEAVE_INTERNAL_KEY")
    if not key or not secrets.compare_digest(
        authorization.encode(), ("Bearer " + key).encode()
    ):
        raise HTTPException(status_code=403)


@app.post("/internal/forecast")
def predict(series: Series, authorization: Annotated[str, Header()] = ""):
    authenticate(authorization)
    return forecast(series)


@app.post("/internal/signals")
def signals(windows: list[Window], authorization: Annotated[str, Header()] = ""):
    authenticate(authorization)
    if not 1 <= len(windows) <= 20:
        raise HTTPException(status_code=422)
    return [detect(w) for w in windows]