import asyncio
from httpx import ASGITransport, AsyncClient
from main import app


def test_health():
    async def check():
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            response = await client.get("/health")
            assert response.json() == {"status": "ready"}

    asyncio.run(check())
