from fastapi import FastAPI

app = FastAPI(title="StockWeave Intelligence")


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ready"}
