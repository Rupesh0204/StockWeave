import Papa from "papaparse";

export type Category = { id: string; name: string; subcategory: string };
export type Variant = {
  id?: string;
  sku: string;
  barcode: string;
  size: string;
  color: string;
  style: string;
  cost: number | null;
  price: number;
};
export type Product = {
  id: string;
  name: string;
  categoryId: string;
  unit: string;
  manufacturer: string;
  shelfDays: number | null;
  active: boolean;
  currency: string;
  revision: number;
  hasImage: boolean;
  variants: Variant[];
};
export type CatalogData = {
  products: Product[];
  categories: Category[];
  currency: string;
  manager: boolean;
  total: number;
};
export const units = ["piece", "pair", "pack", "box", "kg", "litre"];
export const pathName = (c: Category) =>
  [c.name, c.subcategory].filter(Boolean).join(" / ");
export const columns = [
  "product",
  "category",
  "subcategory",
  "manufacturer",
  "unit",
  "shelfDays",
  "sku",
  "barcode",
  "size",
  "color",
  "style",
  "cost",
  "price",
];
export const template =
  columns.join(",") +
  "\r\nSample Green Beans,Aquatic Feed,Freshwater,FINEST,pack,90,SAMPLE-250G,,250 g,,,29.25,89.99\r\nSample Green Beans,Aquatic Feed,Freshwater,FINEST,pack,90,SAMPLE-1KG,,1 kg,,,117,199\r\n";

export function minor(value: string) {
  if (!/^\d{1,8}(\.\d{1,2})?$/.test(value))
    throw Error("Use a non-negative price with at most two decimal places.");
  const [whole, fraction = ""] = value.split(".");
  const n = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (n > 2147483647) throw Error("Amount exceeds 21,474,836.47.");
  return n;
}
export function parseCatalog(text: string, categories: Category[]) {
  const result = Papa.parse<string[]>(text, {
    skipEmptyLines: "greedy",
    delimiter: ",",
  });
  if (result.errors.length)
    throw Error("CSV formatting error. Check quotes and commas.");
  const [head, ...rows] = result.data;
  if (
    !head ||
    head.map((h) => h.trim()).join(",") !== columns.join(",") ||
    head.length !== columns.length
  )
    throw Error("Use the column names and order from the CSV template.");
  if (rows.length < 1 || rows.length > 100)
    throw Error("Include between 1 and 100 variant rows.");
  type Imported = Pick<
    Product,
    "name" | "categoryId" | "manufacturer" | "unit" | "shelfDays" | "variants"
  >;
  const products = new Map<string, Imported>();
  const skus = new Set<string>(),
    codes = new Set<string>();
  for (const [index, fields] of rows.entries()) {
    try {
      if (fields.length !== columns.length)
        throw Error("Incorrect number of columns.");
      const [
        name,
        category,
        sub,
        manufacturer,
        unit,
        shelf,
        sku,
        barcode,
        size,
        color,
        style,
        cost,
        price,
      ] = fields.map((f) => f.trim());
      const group = categories.find(
        (c) =>
          c.name.toLowerCase() === category.toLowerCase() &&
          c.subcategory.toLowerCase() === sub.toLowerCase(),
      );
      if (!group)
        throw Error("Create the matching category and subcategory first.");
      if (!name || name.length > 120 || !units.includes(unit))
        throw Error("Check product name and unit.");
      if (
        shelf &&
        (!/^\d+$/.test(shelf) || Number(shelf) < 1 || Number(shelf) > 36500)
      )
        throw Error("Invalid shelf life.");
      if (sku && !/^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/.test(sku))
        throw Error("Invalid SKU.");
      if (
        (sku && skus.has(sku.toUpperCase())) ||
        (barcode && codes.has(barcode))
      )
        throw Error("Duplicate SKU or barcode.");
      if (
        [manufacturer, size, color, style].some((s) => s.length > 80) ||
        barcode.length > 64
      )
        throw Error("Attribute or barcode is too long.");
      skus.add(sku.toUpperCase());
      codes.add(barcode);
      const key = JSON.stringify([
        group.id,
        name.toLowerCase(),
        manufacturer.toLowerCase(),
      ]);
      const p: Imported = products.get(key) ?? {
        name,
        manufacturer,
        unit,
        categoryId: group.id,
        shelfDays: shelf ? Number(shelf) : null,
        variants: [],
      };
      if (p.unit !== unit || p.shelfDays !== (shelf ? Number(shelf) : null))
        throw Error("Variants must share a unit and shelf life.");
      p.variants.push({
        sku,
        barcode,
        size,
        color,
        style,
        cost: minor(cost),
        price: minor(price),
      });
      products.set(key, p);
    } catch (error) {
      throw Error("Row " + (index + 2) + " · " + (error as Error).message);
    }
  }
  return [...products.values()];
}
