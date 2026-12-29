import { expect, test } from "vitest";
import { frontendOrigin } from "./config.ts";

test("accepts local and hosted web origins and rejects non-web URLs", () => {
  expect(frontendOrigin.parse("http://localhost:3000")).toBe(
    "http://localhost:3000",
  );
  expect(frontendOrigin.parse("http://127.0.0.1:3000/")).toBe(
    "http://127.0.0.1:3000",
  );
  expect(frontendOrigin.parse("https://example.com/")).toBe(
    "https://example.com",
  );
  for (const value of ["localhost:3000", "file:///tmp", "ftp://example.com"]) {
    expect(frontendOrigin.safeParse(value).success).toBe(false);
  }
});
