import { test, expect, vi } from "vitest";
import { forecastActions, runForecast } from "./forecast.js";
import { accountActions } from "./account.js";
test("forecasting keeps simulated predictions out of persistence and sends no identity to Python", async () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const live = {
    organizationId: id,
    locationId: id,
    variantId: id,
    horizon: 7,
  };
  const demo = { organizationId: id, horizon: 7, values: Array(337).fill(3) };
  expect(
    forecastActions.forecast.safeParse({ ...live, values: demo.values })
      .success,
  ).toBe(false);
  expect(accountActions).not.toContain("forecastSave");
  const account = vi.fn(async (_actor: string, op: string) =>
    op === "forecastSave"
      ? { result: { issued: "now" } }
      : { through: "2025-12-03", values: demo.values },
  );
  const response = {
    through: "2025-12-03",
    days: 337,
    positive: 56,
    horizon: 7,
    peak: null,
    version: "demand-v2",
    model: "weekday",
    evaluation: null,
    points: Array.from({ length: 7 }, (_, i) => ({
      day: new Date(Date.UTC(2025, 11, 4 + i)).toISOString().slice(0, 10),
      units: 3,
      low: null,
      high: null,
    })),
  };
  const http = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
    async () => Response.json(response),
  );
  vi.stubGlobal("fetch", http);
  vi.stubEnv("STOCKWEAVE_INTERNAL_KEY", "internal");
  try {
    expect(
      await runForecast(account, id, "forecastDemo", demo, "http://localhost"),
    ).toEqual(response);
    expect(account).toHaveBeenCalledTimes(1);
    expect(account).toHaveBeenCalledWith(id, "forecastDemo", {
      organizationId: id,
    });
    expect(http.mock.calls[0][1].body).not.toContain(id);
    expect(
      await runForecast(account, id, "forecast", live, "http://localhost"),
    ).toEqual({ issued: "now" });
    expect(account.mock.calls[2][1]).toBe("forecastSave");
    account.mockClear();
    expect(
      await runForecast(account, id, "forecast", live, "http://localhost", {
        readOnly: true,
      }),
    ).toEqual(response);
    expect(account.mock.calls.map((c) => c[1])).toEqual(["forecast"]);
    expect(http).toHaveBeenCalledTimes(2);
    account.mockRejectedValueOnce({ code: "42501" });
    await expect(
      runForecast(account, id, "forecast", live, "http://localhost"),
    ).rejects.toMatchObject({ code: "42501" });
    expect(http).toHaveBeenCalledTimes(2);
    http.mockRejectedValueOnce(Error("offline"));
    expect(
      await runForecast(
        account,
        id,
        "forecast",
        { ...live, horizon: 14 },
        "http://localhost",
      ),
    ).toBeNull();
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
