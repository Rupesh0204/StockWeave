import Brand from "../brand";
import type { Status } from "../../../api/src/app";
export const dynamic = "force-dynamic";
export default async function Home() {
  const status: Status | null = await fetch(
    (process.env.API_URL || "http://127.0.0.1:4000") + "/health",
    { cache: "no-store", signal: AbortSignal.timeout(6500) },
  )
    .then((r) => r.json())
    .catch(() => null);
  const services = [
    ["Express API", status?.api || "offline"],
    ["PostgreSQL", status?.database || "unknown"],
    ["Intelligence", status?.intelligence || "unknown"],
  ];
  return (
    <main className="max-w-2xl mx-auto px-6 py-24">
      <Brand />
      <p className="text-sm text-teal-800 mt-2">
        Your Business Impact Partner
      </p>
      <h1 className="text-4xl tracking-tight font-bold mt-3 mb-8">
        Local service status
      </h1>
      <dl className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
        {services.map(([name, value]) => (
          <div key={name} className="flex justify-between p-5">
            <dt>{name}</dt>
            <dd
              className={value === "ready" ? "text-teal-800" : "text-amber-800"}
            >
              {value}
            </dd>
          </div>
        ))}
      </dl>
      <p className="mt-4 text-sm text-slate-600">
        Refresh this page to check connections again.
      </p>
    </main>
  );
}
