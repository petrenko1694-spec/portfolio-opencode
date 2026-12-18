import type { ReactNode } from 'react';

interface StatusMessageProps {
  message: ReactNode;
  role?: 'status' | 'alert';
  onRetry?: () => void;
  retryLabel?: string;
  className?: string;
}

export default function StatusMessage({
  message,
  role = 'status',
  onRetry,
  retryLabel = 'Retry',
  className = '',
}: StatusMessageProps) {
  return (
    <div
      role={role}
      aria-live={role === 'alert' ? 'assertive' : 'polite'}
      className={`rounded-lg border px-4 py-3 text-sm ${
        role === 'alert'
          ? 'border-rose-200 bg-rose-50 text-rose-800'
          : 'border-slate-200 bg-slate-50 text-slate-700'
      } ${className}`}
    >
      <p>{message}</p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="mt-2 font-semibold text-indigo-700 underline decoration-indigo-300 underline-offset-2 hover:text-indigo-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-700"
        >
          {retryLabel}
        </button>
      )}
    </div>
  );
}
