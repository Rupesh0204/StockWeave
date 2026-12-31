export type Item = {
  id: string;
  sku: string;
  name: string;
  barcode: string | null;
  currency: string;
  price: number;
  unit: string;
  available: number;
};
type Rates = { discountBps?: number; taxBps?: number };
export type CartLine = Rates &
  Pick<Item, "id" | "price" | "currency"> & {
    quantity: number;
  };
export type Line = Rates & {
  tax?: number;
  discount?: number;
  id: string;
  sku: string;
  name: string;
  unit: string;
  price: number;
  quantity: number;
  total: number;
  direction: "sold" | "returned";
};
export type Receipt = {
  cashReceived?: number;
  changeDue?: number;
  taxMode?: "split" | "igst";
  cgst?: number;
  sgst?: number;
  igst?: number;
  returned?: Record<string, number>;
  id: string;
  number: number;
  date: string;
  created: string;
  kind: string;
  originalNumber: number | null;
  timezone: string;
  company: string;
  address: string;
  outlet: string;
  cashier: string;
  payment: string;
  currency: string;
  subtotal: number;
  discount: number;
  tax: number;
  refund: number;
  total: number;
  taxBps: number;
  discountBps: number;
  reason: string;
  lines: Line[];
};
export type Register = {
  cameraAllowed: boolean;
  manager: boolean;
  operating: boolean;
  date: string;
  items: Item[];
  pending: {
    id: string;
    sku: string;
    quantity: number;
    invoice: number;
    amount: number;
    currency: string;
    reason: string;
    actor: string;
  }[];
};
export type History = {
  count: number;
  summary: {
    bills: number;
    charged: number;
    refunded: number;
    net: number;
    currency: string;
  }[];
  receipts: Receipt[];
};
export const money = (n: number, currency: string) =>
  new Intl.NumberFormat(currency === "INR" ? "en-IN" : "en-US", {
    style: "currency",
    currency,
  }).format(n / 100);
export const fractional = (unit: string) => unit === "kg" || unit === "litre";
export const qr = (id: string) => "stockweave:v1:" + id;
export function match(items: Item[], value: string, allowName = false) {
  const code = value.trim();
  const candidates = items.filter(
    (i) =>
      qr(i.id) === code || i.sku === code.toUpperCase() || i.barcode === code,
  );
  if (allowName && code && candidates.length === 0)
    candidates.push(
      ...items.filter(
        (i) => i.name.trim().toLowerCase() === code.toLowerCase(),
      ),
    );
  if (candidates.length !== 1)
    throw Error(
      candidates.length
        ? "Multiple matches. Select a product below."
        : "No exact match. Choose a product below or check the code.",
    );
  return candidates[0];
}
export function rounded(amount: number, rate: number, scale: number) {
  return Number(
    (BigInt(amount) * BigInt(rate) + BigInt(Math.floor(scale / 2))) /
      BigInt(scale),
  );
}
export function totals(cart: CartLine[], discountBps: number, taxBps: number) {
  let subtotal = 0,
    discount = 0,
    tax = 0;
  for (const line of cart) {
    const gross = rounded(line.price, Math.round(line.quantity * 1000), 1000);
    const reduction = rounded(gross, line.discountBps ?? discountBps, 10000);
    subtotal += gross;
    discount += reduction;
    tax += rounded(gross - reduction, line.taxBps ?? taxBps, 10000);
  }
  return { subtotal, discount, tax, total: subtotal - discount + tax };
}
