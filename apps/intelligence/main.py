import os
import secrets
from typing import Annotated

from fastapi import FastAPI, Header, HTTPException

from forecast import Series, forecast

app = FastAPI(title="StockWeave Intelligence")


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ready"}


@app.post("/internal/forecast")
def predict(series: Series, authorization: Annotated[str, Header()] = ""):
    key = os.getenv("STOCKWEAVE_INTERNAL_KEY")
    if not key or not secrets.compare_digest(
        authorization.encode(), ("Bearer " + key).encode()
    ):
        raise HTTPException(status_code=403)
    return forecast(series)
