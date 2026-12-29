import { expect, test } from "vitest";
import { catalogActions } from "./catalog.js";
test("catalog validates minor currency units, variants, identifiers and batch limits", () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const v = {
    size: "",
    color: "",
    style: "",
    sku: "sku-001",
    barcode: "",
    cost: 25,
    price: 120,
  };
  const p = {
    categoryId: id,
    name: "Shirt",
    unit: "piece",
    manufacturer: "",
    shelfDays: null,
    variants: [v],
  };
  const value = { organizationId: id, products: [p] };
  expect(
    catalogActions.saveProduct.parse(value).products[0].variants[0].sku,
  ).toBe("SKU-001");
  for (const change of [
    { variants: [] },
    { variants: [{ ...v, price: 0.3 }] },
    { variants: [{ ...v, cost: -1 }] },
    { id, revision: 1 },
    { unit: "invalid" },
    { shelfDays: 0 },
  ]) {
    expect(
      catalogActions.importProducts.safeParse({
        ...value,
        products: [{ ...p, ...change }],
      }).success,
    ).toBe(false);
  }
  expect(
    catalogActions.importProducts.safeParse({
      ...value,
      products: Array(101).fill(p),
    }).success,
  ).toBe(false);
});
