import { Pager, useView } from "./lists";
import { useEffect, useState, type FormEvent } from "react";
import {
  minor,
  parseCatalog,
  pathName,
  template,
  units,
  type CatalogData,
  type Product,
  type Variant,
} from "./catalog-data";
import ProductImage, { uploadImage, removeImage } from "./product-image";
import "./catalog.css";

type Props = {
  initialSearch?: string;
  org: string;
  back: () => void;
  request: (
    action: string,
    data: object,
  ) => Promise<CatalogData & { id: string }>;
};
type Mode = "Products" | "Categories" | "Import CSV" | "Editor";
const amount = (n: number, currency: string) =>
  new Intl.NumberFormat(currency === "INR" ? "en-IN" : "en-US", {
    style: "currency",
    currency,
  }).format(n / 100);
const blank = () => ({
  key: crypto.randomUUID(),
  variant: null as Variant | null,
});
function Editor({
  product,
  catalog,
  cancel,
  submit,
}: {
  product?: Product;
  catalog: CatalogData;
  cancel: () => void;
  submit: (e: FormEvent<HTMLFormElement>) => void;
}) {
  const [rows, change] = useState(() =>
    product
      ? product.variants.map((v) => ({
          key: v.id!,
          variant: v as Variant | null,
        }))
      : [blank()],
  );
  const currency = product?.currency || catalog.currency;
  return (
    <section>
      <div className="row">
        <h2>{product ? "Edit product" : "New product"}</h2>
        <button className="link" onClick={cancel}>
          Cancel
        </button>
      </div>
      <form onSubmit={submit}>
        <div className="fields">
          <label>
            Product name
            <input
              name="name"
              maxLength={120}
              defaultValue={product?.name}
              required
            />
          </label>
          <label>
            Category
            <select
              name="categoryId"
              defaultValue={product?.categoryId}
              required
            >
              {catalog.categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {pathName(c)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Manufacturer
            <input
              name="manufacturer"
              maxLength={80}
              defaultValue={product?.manufacturer}
            />
          </label>
          <label>
            Unit
            <select name="unit" defaultValue={product?.unit}>
              {units.map((u) => (
                <option key={u}>{u}</option>
              ))}
            </select>
          </label>
          <label>
            Shelf life in days (optional)
            <input
              type="number"
              min={1}
              max={36500}
              name="shelfDays"
              defaultValue={product?.shelfDays ?? ""}
            />
          </label>
          <label>
            Product image · up to 5 MB
            <input
              type="file"
              name="photo"
              accept="image/png,image/jpeg,image/webp"
            />
          </label>
          {product?.hasImage && (
            <label className="removePhoto">
              <input type="checkbox" name="remove" />
              Remove current image
            </label>
          )}
        </div>
        <div>
          <h2>Variants</h2>
          <small>
            Leave SKU blank to generate one. Saved SKUs stay fixed for inventory
            tracking.
          </small>
        </div>
        {rows.map(({ key, variant: v }, i) => (
          <fieldset className="variant" key={key}>
            <div className="row">
              <strong>Variant {i + 1}</strong>
              {!v && rows.length > 1 && (
                <button
                  className="link"
                  type="button"
                  onClick={() => change(rows.filter((r) => r.key !== key))}
                >
                  Remove
                </button>
              )}
            </div>
            <input type="hidden" name="id" value={v?.id || ""} />
            <div className="fields">
              <label>
                SKU
                <input
                  name="sku"
                  maxLength={48}
                  pattern={"[a-zA-Z0-9][a-zA-Z0-9._\\-]*"}
                  placeholder="Auto-generated"
                  defaultValue={v?.sku}
                  readOnly={!!v}
                />
              </label>
              <label>
                Barcode
                <input
                  name="barcode"
                  maxLength={64}
                  defaultValue={v?.barcode}
                />
              </label>
              {(["size", "color", "style"] as const).map((field) => (
                <label key={field}>
                  {field[0].toUpperCase() + field.slice(1)}
                  <input
                    name={field}
                    maxLength={80}
                    defaultValue={v?.[field]}
                  />
                </label>
              ))}
              {(["cost", "price"] as const).map((field) => (
                <label key={field}>
                  {field === "cost" ? "Cost" : "Selling price"} ({currency})
                  <input
                    name={field}
                    type="number"
                    min="0"
                    max="21474836.47"
                    step=".01"
                    defaultValue={v ? (v[field]! / 100).toFixed(2) : ""}
                    required
                  />
                </label>
              ))}
            </div>
          </fieldset>
        ))}
        <div className="row">
          <button
            type="button"
            className="link"
            disabled={rows.length >= 100}
            onClick={() => change([...rows, blank()])}
          >
            + Add variant
          </button>
          <button>Save product</button>
        </div>
      </form>
    </section>
  );
}

export default function Catalog({
  initialSearch = "",
  org,
  request,
  back,
}: Props) {
  const [catalog, set] = useState<CatalogData>();
  const [page, go] = useView(initialSearch ? "" : "catalog.page", 0),
    [term, find] = useView(initialSearch ? "" : "catalog.query", initialSearch),
    [search, query] = useState(term),
    [categoryId, filter] = useView(initialSearch ? "" : "catalog.category", ""),
    [status, select] = useView(initialSearch ? "" : "catalog.status", "all");
  const [mode, show] = useState<Mode>("Products"),
    [editing, edit] = useState<Product>();
  const [revision, reload] = useState(0),
    [busy, wait] = useState(false),
    [notice, tell] = useState("");
  const [loading, load] = useState(false);
  const [batch, stage] = useState<ReturnType<typeof parseCatalog>>([]);
  useEffect(() => {
    if (term === search) return;
    const timer = setTimeout(() => {
      query(term);
      go(0);
    }, 280);
    return () => clearTimeout(timer);
  }, [term, search, go]);
  useEffect(() => {
    let current = true;
    load(true);
    request("catalog", {
      organizationId: org,
      page,
      search,
      categoryId: categoryId || undefined,
      status,
    })
      .then((value) => {
        if (!current) return;
        load(false);
        if (page > 0 && !value.products.length) {
          go(0);
          return;
        }
        set(value);
      })
      .catch((e) => {
        if (current) {
          load(false);
          set(undefined);
          tell(e.message);
        }
      });
    return () => {
      current = false;
    };
  }, [org, request, page, search, categoryId, status, revision]);
  function navigate(tab: Mode, item?: Product) {
    show(tab);
    edit(item);
    tell("");
    stage([]);
  }
  async function perform(task: () => Promise<string>) {
    wait(true);
    tell("");
    try {
      const result = await task();
      tell(result);
      reload((n) => n + 1);
    } catch (e) {
      tell((e as Error).message);
    } finally {
      wait(false);
    }
  }
  function send(action: string, data: object) {
    return request(action, { organizationId: org, ...data });
  }
  function reset() {
    find("");
    query("");
    go(0);
    select("all");
    filter("");
    navigate("Products");
  }
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    void perform(async () => {
      const variants = Array.from(form.querySelectorAll(".variant")).map(
        (row) => {
          const value = (name: string) =>
            row
              .querySelector<HTMLInputElement>('[name="' + name + '"]')!
              .value.trim();
          return {
            id: value("id") || undefined,
            sku: value("sku"),
            barcode: value("barcode"),
            size: value("size"),
            color: value("color"),
            style: value("style"),
            price: minor(value("price")),
            cost: minor(value("cost")),
          };
        },
      );
      const file = f.get("photo") as File;
      if (file.size > 5242880) throw Error("Choose an image under 5 MB.");
      if (file.size && f.has("remove"))
        throw Error("Choose either replacement or removal.");
      const saved = await send("saveProduct", {
        products: [
          {
            id: editing?.id,
            revision: editing?.revision,
            name: f.get("name"),
            unit: f.get("unit"),
            categoryId: f.get("categoryId"),
            manufacturer: f.get("manufacturer"),
            shelfDays: f.get("shelfDays") ? Number(f.get("shelfDays")) : null,
            variants,
          },
        ],
      });
      reset();
      try {
        if (file.size) await uploadImage(org, saved.id, file);
        else if (f.has("remove")) await removeImage(org, saved.id);
      } catch {
        return "Product saved. The image change failed. Edit the product to retry.";
      }
      return "Product saved.";
    });
  }
  function saveCategory(e: FormEvent<HTMLFormElement>, id?: string) {
    e.preventDefault();
    const form = e.currentTarget;
    const payload = Object.fromEntries(new FormData(form));
    void perform(async () => {
      await send("category", { id, ...payload });
      if (!id) form.reset();
      return "Category saved.";
    });
  }
  if (!catalog)
    return (
      <section>
        <p role="status">{notice || "Loading catalog…"}</p>
        <button className="link" onClick={back}>
          Back to workspace
        </button>
      </section>
    );
  const { categories, products, manager, total } = catalog;
  const tabs: Mode[] = manager
    ? ["Products", "Categories", "Import CSV"]
    : ["Products"];
  return (
    <fieldset disabled={busy} className="network catalog">
      <nav aria-label="Catalog">
        <button className="link" onClick={back}>
          ← Workspace
        </button>
        {tabs.map((tab) => (
          <button
            key={tab}
            aria-pressed={mode === tab}
            onClick={() => navigate(tab)}
          >
            {tab}
          </button>
        ))}
      </nav>
      {notice && (
        <div role="status" className="notice">
          {notice}
        </div>
      )}
      {mode === "Products" && (
        <section>
          <div className="row">
            <div>
              <h2>Product catalog</h2>
              <small>
                {total} matching products · {categories.length} categories
              </small>
            </div>
            {manager && (
              <button
                onClick={() =>
                  navigate(categories.length ? "Editor" : "Categories")
                }
              >
                {categories.length ? "+ Add product" : "Create first category"}
              </button>
            )}
          </div>
          <div className="filters">
            <input
              type="search"
              aria-label="Search products"
              placeholder="Find product, SKU, barcode or variant"
              maxLength={120}
              value={term}
              onChange={(e) => find(e.target.value)}
            />
            <select
              aria-label="Category filter"
              value={categoryId}
              onChange={(e) => {
                filter(e.target.value);
                go(0);
              }}
            >
              <option value="">All categories</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {pathName(c)}
                </option>
              ))}
            </select>
            {manager && (
              <select
                aria-label="Product status"
                value={status}
                onChange={(e) => {
                  select(e.target.value);
                  go(0);
                }}
              >
                <option value="all">All statuses</option>
                <option value="active">Active</option>
                <option value="discontinued">Discontinued</option>
              </select>
            )}
          </div>
          {loading || term !== search ? (
            <p role="status">Loading products…</p>
          ) : (
            <>
              {" "}
              <Pager
                size={12}
                title="Products"
                page={page}
                total={total}
                go={go}
              />{" "}
              {!products.length && (
                <p>
                  {term || categoryId || status !== "all"
                    ? "No matches. Try a different search or filter."
                    : manager
                      ? "Start with a category, then add products or import a CSV."
                      : "No active products yet."}
                </p>
              )}
              {products.map((p) => (
                <article key={p.id} className="line">
                  <div className="row">
                    <div className="productTitle">
                      <ProductImage org={org} product={p} />
                      <div>
                        <strong>{p.name}</strong>
                        <small>
                          {categories
                            .filter((c) => c.id === p.categoryId)
                            .map(pathName)}{" "}
                          · {p.unit}
                          {p.manufacturer && " · " + p.manufacturer}
                          {p.shelfDays &&
                            " · " + p.shelfDays + " days shelf life"}
                        </small>
                      </div>
                    </div>
                    <span className={"badge " + (p.active ? "operating" : "")}>
                      {p.active ? "Active" : "Discontinued"}
                    </span>
                    {manager && (
                      <div className="row">
                        <button
                          className="link"
                          onClick={() => navigate("Editor", p)}
                        >
                          Edit
                        </button>
                        <button
                          className="link"
                          onClick={() => {
                            if (
                              confirm(
                                (p.active ? "Discontinue " : "Reactivate ") +
                                  p.name +
                                  "?",
                              )
                            )
                              void perform(async () => {
                                await send("productStatus", {
                                  id: p.id,
                                  revision: p.revision,
                                  active: !p.active,
                                });
                                return "Status updated.";
                              });
                          }}
                        >
                          {p.active ? "Discontinue" : "Reactivate"}
                        </button>
                      </div>
                    )}
                  </div>
                  <details>
                    <summary>
                      {p.variants.length} variant
                      {p.variants.length === 1 ? "" : "s"} · {p.variants[0].sku}{" "}
                      · {amount(p.variants[0].price, p.currency)}
                      {p.variants.length > 1 ? " (first variant)" : ""}
                    </summary>
                    {p.variants.map((v) => (
                      <div className="row line" key={v.id}>
                        <span>
                          {v.sku}
                          {v.barcode && " · " + v.barcode}
                        </span>
                        <span>
                          {[v.size, v.color, v.style]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                        <span>
                          {manager &&
                            v.cost !== null &&
                            "Cost " + amount(v.cost, p.currency) + " · "}
                          Price {amount(v.price, p.currency)}
                        </span>
                      </div>
                    ))}
                  </details>
                </article>
              ))}
            </>
          )}
        </section>
      )}
      {manager && mode === "Editor" && (
        <Editor
          product={editing}
          catalog={catalog}
          submit={save}
          cancel={() => navigate("Products")}
        />
      )}
      {manager && mode === "Categories" && (
        <section>
          <h2>Categories</h2>
          <p>
            Use a subcategory to group products within a category, such as
            Aquatic Feed / Freshwater.
          </p>
          {[undefined, ...categories].map((c) => (
            <form
              className="fields line"
              key={c?.id || "new"}
              onSubmit={(e) => saveCategory(e, c?.id)}
            >
              <label>
                Category
                <input
                  required
                  name="name"
                  defaultValue={c?.name}
                  maxLength={80}
                />
              </label>
              <label>
                Subcategory
                <input
                  name="subcategory"
                  defaultValue={c?.subcategory}
                  maxLength={80}
                />
              </label>
              <button>{c ? "Rename" : "Add category"}</button>
            </form>
          ))}
        </section>
      )}
      {manager && mode === "Import CSV" && (
        <section>
          <h2>Import new products</h2>
          <p>
            Use existing categories and one row per variant. Rows with the same
            name, category and manufacturer form one product. Use{" "}
            {catalog.currency} amounts, preserve leading zeros in barcodes and
            leave SKU blank for automatic generation. Maximum 100 rows per file.
          </p>
          <a
            download="stockweave-template.csv"
            href={"data:text/csv;charset=utf-8," + encodeURIComponent(template)}
          >
            Download CSV template ↓
          </a>
          <input
            type="file"
            aria-label="Choose CSV"
            accept=".csv,text/csv"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              stage([]);
              tell("");
              if (!file) return;
              wait(true);
              try {
                if (file.size > 150000) throw Error("File exceeds 150 KB.");
                stage(parseCatalog(await file.text(), categories));
              } catch (e) {
                tell((e as Error).message);
              } finally {
                wait(false);
              }
            }}
          />
          {batch.length > 0 && (
            <>
              <p>Preview · {batch.length} new products</p>
              {batch.map((p, i) => (
                <div key={i} className="line">
                  {p.name} · {p.variants.length} variant(s) ·{" "}
                  {p.variants
                    .map((v) => amount(v.price, catalog.currency))
                    .join(", ")}
                </div>
              ))}
              <button
                onClick={() =>
                  perform(async () => {
                    await send("importProducts", { products: batch });
                    reset();
                    return "Import complete.";
                  })
                }
              >
                Confirm import
              </button>
            </>
          )}
        </section>
      )}
    </fieldset>
  );
}
