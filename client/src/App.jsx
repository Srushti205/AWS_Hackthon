import { useEffect, useState } from "react";

export default function App() {
  const [health, setHealth] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    fetch("/api/health")
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((data) => {
        if (active) setHealth(data);
      })
      .catch((err) => {
        if (active) setError(err.message || "Backend unavailable");
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <main className="min-h-screen flex items-center justify-center p-6">
      <div className="max-w-xl w-full rounded-2xl border border-slate-800 bg-slate-900/70 p-8 shadow-xl">
        <div className="inline-flex items-center gap-2 rounded-full bg-amber-500/10 px-3 py-1 text-xs font-medium text-amber-400 ring-1 ring-amber-500/30">
          AWS Hackathon
        </div>
        <h1 className="mt-4 text-3xl font-bold tracking-tight text-white">
          React + Node.js + Tailwind CSS
        </h1>
        <p className="mt-2 text-sm text-slate-400">
          Your full-stack starter is ready. Edit{" "}
          <code className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-200">
            client/src/App.jsx
          </code>{" "}
          and{" "}
          <code className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-200">
            server/src/index.js
          </code>{" "}
          to start building.
        </p>

        <div className="mt-6 rounded-xl border border-slate-800 bg-slate-950/60 p-4">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Node API Status (/api/health)
          </div>
          {health ? (
            <pre className="mt-2 overflow-x-auto text-xs text-emerald-400">
              {JSON.stringify(health, null, 2)}
            </pre>
          ) : error ? (
            <p className="mt-2 text-xs text-rose-400">
              Could not reach backend ({error}). Start the server with{" "}
              <code className="text-slate-200">npm run dev</code>.
            </p>
          ) : (
            <p className="mt-2 text-xs text-slate-400">Checking backend...</p>
          )}
        </div>
      </div>
    </main>
  );
}
