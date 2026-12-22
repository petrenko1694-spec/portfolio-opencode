import { formatPercent, formatSeconds, wholePercent } from '../lib/format.ts';

export interface StatsChartRow {
  key: string | number;
  label: string;
  attempts: number;
  solved: number;
  accuracy: number;
  averageSolveTimeMs: number | null;
}

interface StatsChartProps {
  labelHeader: string;
  caption: string;
  rows: readonly StatsChartRow[];
}

export default function StatsChart({ labelHeader, caption, rows }: StatsChartProps) {
  return (
    <div className="space-y-5">
      <ul aria-hidden="true" className="space-y-4">
        {rows.map((row) => (
          <li key={row.key} className="space-y-1.5">
            <span className="block font-mono text-sm font-semibold tracking-wide text-slate-950">
              {row.label}
            </span>
            <div className="flex items-center gap-3">
              <div className="h-2.5 min-w-0 flex-1 overflow-hidden rounded-full bg-slate-100">
                <div
                  className="h-full rounded-full bg-indigo-600"
                  style={{ width: `${wholePercent(row.accuracy)}%` }}
                />
              </div>
              <span className="flex shrink-0 items-baseline gap-1.5 text-sm text-slate-600">
                <span>{formatPercent(row.accuracy)}</span>
                <span aria-hidden="true">·</span>
                <span>{formatSeconds(row.averageSolveTimeMs)}</span>
              </span>
            </div>
          </li>
        ))}
      </ul>

      <div className="overflow-x-auto rounded-xl border border-slate-200">
        <table className="w-full border-collapse text-left text-sm">
          <caption className="border-b border-slate-200 bg-slate-50 px-4 py-2 text-left text-sm font-semibold text-slate-700">
            {caption}
          </caption>
          <thead className="bg-white text-xs font-semibold tracking-wide text-slate-500 uppercase">
            <tr>
              <th scope="col" className="px-4 py-2.5">
                {labelHeader}
              </th>
              <th scope="col" className="px-4 py-2.5 text-right">
                Attempts
              </th>
              <th scope="col" className="px-4 py-2.5 text-right">
                Solved
              </th>
              <th scope="col" className="px-4 py-2.5 text-right">
                Accuracy
              </th>
              <th scope="col" className="px-4 py-2.5 text-right">
                Average solve time
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((row) => (
              <tr key={row.key}>
                <th scope="row" className="px-4 py-2.5 font-mono font-semibold text-slate-950">
                  {row.label}
                </th>
                <td className="px-4 py-2.5 text-right text-slate-700">{row.attempts}</td>
                <td className="px-4 py-2.5 text-right text-slate-700">{row.solved}</td>
                <td className="px-4 py-2.5 text-right text-slate-700">
                  {formatPercent(row.accuracy)}
                </td>
                <td className="px-4 py-2.5 text-right text-slate-700">
                  {formatSeconds(row.averageSolveTimeMs)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
