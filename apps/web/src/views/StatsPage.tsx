import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchStats, type StatsResponse } from '../api.ts';
import StatsChart, { type StatsChartRow } from '../components/StatsChart.tsx';
import StatusMessage from '../components/StatusMessage.tsx';

const cardClassName = 'rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6';

export default function StatsPage() {
  const [stats, setStats] = useState<StatsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const requestId = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);

  const loadStats = useCallback(async () => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const currentRequestId = ++requestId.current;
    setLoading(true);
    setLoadError(false);
    setStats(null);

    try {
      const response = await fetchStats(controller.signal);
      if (controller.signal.aborted || currentRequestId !== requestId.current) return;
      setStats(response);
    } catch {
      if (controller.signal.aborted || currentRequestId !== requestId.current) return;
      setLoadError(true);
    } finally {
      if (!controller.signal.aborted && currentRequestId === requestId.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const currentRequestId = ++requestId.current;

    fetchStats(controller.signal)
      .then((response) => {
        if (controller.signal.aborted || currentRequestId !== requestId.current) return;
        setStats(response);
        setLoadError(false);
      })
      .catch(() => {
        if (controller.signal.aborted || currentRequestId !== requestId.current) return;
        setLoadError(true);
      })
      .finally(() => {
        if (!controller.signal.aborted && currentRequestId === requestId.current) setLoading(false);
      });

    return () => {
      requestId.current += 1;
      controllerRef.current?.abort();
      controller.abort();
    };
  }, []);

  const lengthRows: StatsChartRow[] =
    stats?.byLength.map((group) => ({
      key: group.length,
      label: String(group.length),
      attempts: group.attempts,
      solved: group.solved,
      accuracy: group.accuracy,
      averageSolveTimeMs: group.averageSolveTimeMs,
    })) ?? [];

  const tagRows: StatsChartRow[] =
    stats?.byTag.map((group) => ({
      key: group.tag,
      label: group.tag,
      attempts: group.attempts,
      solved: group.solved,
      accuracy: group.accuracy,
      averageSolveTimeMs: group.averageSolveTimeMs,
    })) ?? [];

  return (
    <section className="space-y-7">
      <h1 className="text-3xl font-bold tracking-tight text-slate-950">Stats</h1>

      {loading && <StatusMessage message="Loading stats…" />}
      {loadError && (
        <StatusMessage
          role="alert"
          message="Could not load stats."
          onRetry={() => void loadStats()}
        />
      )}

      {!loading && !loadError && stats && stats.byLength.length === 0 && (
        <StatusMessage message="No attempts yet. Run a Practice Drill to see stats." />
      )}

      {!loading && !loadError && stats && stats.byLength.length > 0 && (
        <>
          <section aria-labelledby="stats-by-length-heading" className={cardClassName}>
            <h2 id="stats-by-length-heading" className="text-xl font-bold text-slate-950">
              Accuracy by word length
            </h2>
            <div className="mt-4">
              <StatsChart
                labelHeader="Length"
                caption="Accuracy and average solve time by word length"
                rows={lengthRows}
              />
            </div>
          </section>

          <section aria-labelledby="stats-by-tag-heading" className={cardClassName}>
            <h2 id="stats-by-tag-heading" className="text-xl font-bold text-slate-950">
              Accuracy by Tag
            </h2>
            {tagRows.length > 0 && (
              <div className="mt-4">
                <StatsChart
                  labelHeader="Tag"
                  caption="Accuracy and average solve time by Tag"
                  rows={tagRows}
                />
              </div>
            )}
            {stats.untaggedWords > 0 && (
              <div className="mt-4">
                <StatusMessage message="Words without a Tag are not included in the Tag chart." />
              </div>
            )}
          </section>

          <section aria-labelledby="stats-most-missed-heading" className={cardClassName}>
            <h2 id="stats-most-missed-heading" className="text-xl font-bold text-slate-950">
              Most-Missed Words
            </h2>
            {stats.mostMissed.length === 0 ? (
              <div className="mt-4">
                <StatusMessage message="No missed words yet." />
              </div>
            ) : (
              <ul className="mt-4 divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200">
                {stats.mostMissed.map((entry) => (
                  <li
                    key={entry.patternId}
                    className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5"
                  >
                    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                      <span className="font-mono text-base font-bold tracking-wide text-slate-950">
                        {entry.word}
                      </span>
                      <span className="text-sm text-slate-600">
                        {`Unsolved: ${entry.unsolvedCount}`}
                      </span>
                    </div>
                    <time
                      dateTime={entry.lastAttemptAt}
                      className="font-mono text-xs break-all text-slate-600"
                    >
                      {entry.lastAttemptAt}
                    </time>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </section>
  );
}
