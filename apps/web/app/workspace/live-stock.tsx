import {
  createContext,
  useContext,
  useEffect,
  useState,
  useRef,
  type ReactNode,
} from "react";
import { useVisible } from "./lists";
const Revision = createContext(0);
export const useStockRevision = () => useContext(Revision);
type Props = {
  org: string;
  enabled: boolean;
  send: (
    action: string,
    data: object,
    expected?: string,
    signal?: AbortSignal,
  ) => Promise<unknown>;
  clear: () => void;
  children: ReactNode;
};
export function LiveStock({ org, enabled, send, clear, children }: Props) {
  const visible = useVisible();
  const [revision, bump] = useState(0);
  const [failed, fail] = useState(false);
  const last = useRef<{ org: string; cursor: string } | undefined>(undefined);
  useEffect(() => {
    if (!enabled || !visible) return;
    let active = true,
      delay = 1000;
    let timer: ReturnType<typeof setTimeout>;
    const control = new AbortController();
    async function watch() {
      const cursor =
        last.current?.org === org ? last.current.cursor : undefined;
      try {
        const result = (await send(
          "watchStock",
          { organizationId: org, cursor },
          undefined,
          AbortSignal.any([control.signal, AbortSignal.timeout(35000)]),
        )) as { cursor: string };
        if (!active) return;
        if (!/^[a-f0-9]{64}$/.test(result?.cursor))
          throw Error("Live updates unavailable");
        last.current = { org, cursor: result.cursor };
        if (cursor && result.cursor !== cursor) {
          clear();
          bump((v) => v + 1);
        }
        delay = 1000;
        fail(false);
        timer = setTimeout(watch, 500);
      } catch {
        if (!active) return;
        fail(true);
        timer = setTimeout(watch, delay);
        delay = Math.min(30000, delay * 2);
      }
    }
    void watch();
    return () => {
      active = false;
      clearTimeout(timer);
      control.abort();
    };
  }, [enabled, visible, org, send, clear]);
  return (
    <Revision.Provider value={revision}>
      {enabled && failed && (
        <p role="status">Stock updates paused. Reconnecting automatically…</p>
      )}
      {children}
    </Revision.Provider>
  );
}
