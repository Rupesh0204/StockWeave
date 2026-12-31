import {
  createContext,
  useContext,
  useState,
  useEffect,
  useRef,
  type ReactNode,
} from "react";

// Each signed-in workspace owns its view preferences. Never cache business rows or form data here.
const Views = createContext<Map<string, unknown> | null>(null);
export function ViewScope({ children }: { children: ReactNode }) {
  const [values] = useState(() => new Map<string, unknown>());
  return <Views.Provider value={values}>{children}</Views.Provider>;
}
export function useView<T>(key: string, initial: T) {
  const values = useContext(Views);
  const [value, set] = useState<T>(() =>
    values?.has(key) ? (values.get(key) as T) : initial,
  );
  useEffect(() => {
    if (key) values?.set(key, value);
  }, [key, value, values]);
  return [value, set] as const;
}
export function useDelayed<T>(value: T, delay = 250) {
  const [settled, set] = useState(value);
  useEffect(() => {
    if (value === settled) return;
    const timeout = setTimeout(() => set(value), delay);
    return () => clearTimeout(timeout);
  }, [value, settled, delay]);
  return settled;
}
export function Pager({
  total,
  page,
  size,
  go,
  title,
  busy = false,
}: {
  total: number;
  page: number;
  size: number;
  go: (n: number) => void;
  title: string;
  busy?: boolean;
}) {
  const pages = Math.ceil(total / size);
  if (pages <= 1) return null;
  return (
    <div className="swPaging" role="group" aria-label={title + " pages"}>
      <span aria-live="polite">
        {page * size + 1}–{Math.min(total, (page + 1) * size)} of {total}
      </span>
      <button
        type="button"
        disabled={busy || page === 0}
        onClick={() => go(page - 1)}
      >
        Previous
      </button>
      <label>
        Page{" "}
        <select
          aria-label={title + " page"}
          disabled={busy}
          value={page}
          onChange={(e) => go(Number(e.target.value))}
        >
          {[
            ...new Set([
              ...Array.from({ length: Math.min(pages, 30) }, (_, i) =>
                Math.round((i * (pages - 1)) / (Math.min(pages, 30) - 1)),
              ),
              ...Array.from({ length: 11 }, (_, i) => i + page - 5).filter(
                (i) => i >= 0 && i < pages,
              ),
            ]),
          ]
            .sort((a, b) => a - b)
            .map((i) => (
              <option value={i} key={i}>
                {i + 1}
              </option>
            ))}
        </select>{" "}
        of {pages}
      </label>
      <button
        type="button"
        disabled={busy || page >= pages - 1}
        onClick={() => go(page + 1)}
      >
        Next
      </button>
    </div>
  );
}
type Props<T> = {
  rows: T[];
  size: number;
  title: string;
  children: (row: T, index: number) => ReactNode;
};
export function Pages<T>({
  rows,
  size,
  title,
  children,
  initialIndex = 0,
}: Props<T> & { initialIndex?: number }) {
  const [index, set] = useState(Math.max(0, Math.floor(initialIndex / size)));
  const page = Math.min(index, Math.max(0, Math.ceil(rows.length / size) - 1));
  const start = useRef<HTMLDivElement>(null);
  const go = (n: number) => {
    set(n);
    start.current?.scrollIntoView({ block: "start" });
  };
  return (
    <>
      <div ref={start} style={{ scrollMarginTop: 90 }} />
      <Pager
        total={rows.length}
        size={size}
        page={page}
        go={go}
        title={title}
      />
      {rows
        .slice(page * size, (page + 1) * size)
        .map((row, i) => children(row, page * size + i))}
      {rows.length > size && (
        <button
          className="link"
          type="button"
          onClick={() => start.current?.scrollIntoView()}
        >
          Back to {title.toLowerCase()} pages ↑
        </button>
      )}
    </>
  );
}
export function Stream<T>({ rows, size, title, children }: Props<T>) {
  const [count, set] = useState(size);
  const more = useRef<HTMLButtonElement>(null);
  const hasMore = count < rows.length;
  useEffect(() => {
    const el = more.current;
    if (!el || !hasMore || typeof IntersectionObserver === "undefined") return;
    let active = true;
    const observer = new IntersectionObserver(
      (entries) => {
        if (active && entries.some((entry) => entry.isIntersecting)) {
          active = false;
          set(count + size);
        }
      },
      { rootMargin: "140px" },
    );
    observer.observe(el);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [count, hasMore, size]);
  return (
    <>
      {rows.slice(0, count).map(children)}
      {hasMore && (
        <button
          ref={more}
          className="link swMore"
          type="button"
          onClick={() => set(count + size)}
        >
          Load more {title} ({count} of {rows.length})
        </button>
      )}
    </>
  );
}
export function useVisible() {
  const [visible, set] = useState(true);
  useEffect(() => {
    const changed = () => set(!document.hidden);
    changed();
    document.addEventListener("visibilitychange", changed);
    return () => document.removeEventListener("visibilitychange", changed);
  }, []);
  return visible;
}
