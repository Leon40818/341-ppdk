import { useEffect, useId, useState } from 'react';
import { Button } from '../Button';

export function buildPaginationItems(
  currentPage: number,
  totalPages: number,
): (number | 'ellipsis')[] {
  const safeTotal = Math.max(1, Math.trunc(totalPages));
  if (safeTotal <= 7) {
    return Array.from({ length: safeTotal }, (_, index) => index);
  }
  const clamped = Math.min(Math.max(0, Math.trunc(currentPage)), safeTotal - 1);
  const anchors = new Set<number>([0, safeTotal - 1]);
  if (clamped <= 2) {
    anchors.add(1);
    anchors.add(2);
    anchors.add(3);
  } else if (clamped >= safeTotal - 3) {
    anchors.add(safeTotal - 4);
    anchors.add(safeTotal - 3);
    anchors.add(safeTotal - 2);
  } else {
    anchors.add(clamped - 1);
    anchors.add(clamped);
    anchors.add(clamped + 1);
  }
  const sorted = [...anchors]
    .filter((value) => value >= 0 && value < safeTotal)
    .sort((a, b) => a - b);
  const items: (number | 'ellipsis')[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const current = sorted[i];
    const prev = i > 0 ? sorted[i - 1] : undefined;
    if (prev !== undefined) {
      if (current - prev === 2) items.push(prev + 1);
      else if (current - prev > 2) items.push('ellipsis');
    }
    items.push(current);
  }
  return items;
}

export function Pagination({
  page,
  pageSize,
  total,
  onPage,
  onPageSize,
  position = 'bottom',
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (page: number) => void;
  onPageSize?: (size: number) => void;
  position?: 'top' | 'bottom';
}) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const pageItems = buildPaginationItems(page, totalPages);
  const sizeOptions = [10, 20, 50].includes(pageSize)
    ? [10, 20, 50]
    : [...new Set([10, 20, 50, pageSize])].sort((a, b) => a - b);
  const jumpInputId = useId();
  const clampedDisplayPage = Math.min(Math.max(1, page + 1), totalPages);
  const [jumpValue, setJumpValue] = useState(() => String(clampedDisplayPage));

  useEffect(() => {
    setJumpValue(String(Math.min(Math.max(1, page + 1), totalPages)));
  }, [page, totalPages]);

  function commitJump() {
    const trimmed = jumpValue.trim();
    if (!/^\d+$/.test(trimmed)) {
      setJumpValue(String(clampedDisplayPage));
      return;
    }
    const target1Based = Math.min(totalPages, Math.max(1, Number(trimmed)));
    setJumpValue(String(target1Based));
    if (target1Based - 1 !== page) {
      onPage(target1Based - 1);
    }
  }

  return (
    <div className={`pagination${position === 'top' ? ' pagination--top' : ''}`}>
      {onPageSize && (
        <label className="pagination-size-label">
          Rows per page
          <select value={pageSize} onChange={(e) => onPageSize(Number(e.target.value))}>
            {sizeOptions.map((option) => (
              <option key={option} value={option}>
                {option} per page
              </option>
            ))}
          </select>
        </label>
      )}
      <p className="pagination-summary">
        {page > 0 && page * pageSize >= total
          ? `Requested page ${page + 1} · ${total} ${total === 1 ? 'record' : 'records'}`
          : `Page ${page + 1} of ${totalPages} · ${total} ${total === 1 ? 'record' : 'records'}`}
      </p>
      <div className="pagination-controls">
        <Button variant="quiet" disabled={!page} onClick={() => onPage(Math.max(0, page - 1))}>
          Previous
        </Button>
        <div className="pagination-pages" role="group" aria-label="Page numbers">
          {pageItems.map((entry, idx) =>
            entry === 'ellipsis' ? (
              <span key={`ellipsis-${idx}`} className="pagination-ellipsis" aria-hidden="true">
                …
              </span>
            ) : (
              <button
                key={entry}
                type="button"
                className={`pagination-page-button${entry === page ? ' is-current' : ''}`}
                aria-label={`Page ${entry + 1}`}
                aria-current={entry === page ? 'page' : undefined}
                onClick={() => {
                  if (entry !== page) onPage(entry);
                }}
              >
                {entry + 1}
              </button>
            ),
          )}
        </div>
        <Button
          variant="quiet"
          disabled={(page + 1) * pageSize >= total}
          onClick={() => onPage(page + 1)}
        >
          Next
        </Button>
      </div>
      <div className="pagination-jump">
        <label htmlFor={jumpInputId} className="pagination-jump-label">
          Go to page
        </label>
        <input
          id={jumpInputId}
          className="pagination-jump-input"
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete="off"
          disabled={totalPages <= 1}
          value={jumpValue}
          onChange={(e) => setJumpValue(e.target.value.replace(/[^\d]/g, '').slice(0, 4))}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault();
              commitJump();
            }
          }}
        />
        <Button
          variant="secondary"
          className="pagination-jump-go"
          disabled={totalPages <= 1}
          onClick={commitJump}
        >
          Go
        </Button>
      </div>
    </div>
  );
}
