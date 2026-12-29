import { expect, test } from "vitest";
import { networkActions as schemas } from "./network.js";
test("locations require valid geometry, day selections and local dispatch windows", () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const site = {
    organizationId: id,
    regionId: id,
    name: "Central",
    kind: "outlet",
    timezone: "Asia/Kolkata",
    address: "",
    capacity: null,
    status: "operating",
    days: [1, 2],
    latitude: null,
    longitude: null,
    opens: "10:00",
    closes: "17:00",
    cutoff: "15:00",
  };
  expect(schemas.location.safeParse(site).success).toBe(true);
  for (const change of [
    { latitude: 30 },
    { latitude: 92, longitude: 15 },
    { days: [] },
    { days: [1, 1] },
    { cutoff: "18:00" },
    { capacity: -1 },
    { kind: "unknown" },
  ]) {
    expect(schemas.location.safeParse({ ...site, ...change }).success).toBe(
      false,
    );
  }
  expect(
    schemas.route.safeParse({
      organizationId: id,
      sourceId: id,
      destinationId: id,
      hours: 1,
    }).success,
  ).toBe(false);
});
