export const dynamic = "force-dynamic";
let check: Promise<boolean> | undefined;
let until = 0;
async function ready() {
  try {
    const res = await fetch("http://127.0.0.1:4000/health", {
      cache: "no-store",
      signal: AbortSignal.timeout(4000),
    });
    const state = await res.json();
    return (
      res.ok &&
      state.api === "ready" &&
      state.intelligence === "ready" &&
      (state.database === "ready" ||
        (process.env.STOCKWEAVE_SMOKE === "1" &&
          state.database === "unconfigured"))
    );
  } catch {
    return false;
  }
}
export async function GET() {
  if (!check || Date.now() >= until) {
    until = Date.now() + 10000;
    check = ready();
  }
  const ok = await check;
  return Response.json(
    { status: ok ? "ready" : "unavailable" },
    { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
