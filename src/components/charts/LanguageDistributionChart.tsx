import type { GitHubLanguageSlice } from '../../services/githubApi';

interface LanguageDistributionChartProps {
  data: GitHubLanguageSlice[];
}

// Blend brand tones with the refreshed accent palette for clearer segmentation.
const CHART_COLORS = [
  'var(--data-color-1)',
  'var(--data-color-2)',
  'var(--data-color-3)',
  'var(--data-color-4)',
  'var(--data-color-5)',
  'var(--data-color-6)',
  'var(--data-color-7)',
  'var(--data-color-8)',
  'var(--data-color-9)',
  'var(--data-color-10)',
];

export function LanguageDistributionChart({ data }: LanguageDistributionChartProps) {
  if (!data.length) {
    return null;
  }

  const totalBytes = data.reduce((sum, slice) => sum + slice.bytes, 0);
  if (totalBytes === 0) {
    return null;
  }

  const radius = 42;
  const circumference = 2 * Math.PI * radius;

  // Precompute each segment's dash geometry up front in a single pass so
  // rendering stays pure (no reassignment of a running offset while mapping).
  interface ChartSegment {
    language: string;
    dashArray: string;
    dashOffset: number;
  }

  const { segments } = data.reduce<{ offset: number; segments: ChartSegment[] }>(
    (acc, slice) => {
      const length = circumference * (slice.bytes / totalBytes);
      acc.segments.push({
        language: slice.language,
        dashArray: `${length} ${circumference - length}`,
        dashOffset: -acc.offset,
      });
      return { offset: acc.offset + length, segments: acc.segments };
    },
    { offset: 0, segments: [] },
  );

  return (
    <div className="chart-card language-chart">
      <svg
        className="language-chart-svg"
        viewBox="0 0 120 120"
        role="img"
        aria-label="Language distribution pie chart"
      >
        <circle className="language-chart-background" cx="60" cy="60" r={radius} strokeWidth={18} />
        {segments.map((segment, index) => (
          <circle
            key={segment.language}
            className="language-chart-segment"
            cx="60"
            cy="60"
            r={radius}
            stroke={CHART_COLORS[index % CHART_COLORS.length]}
            strokeWidth={18}
            strokeDasharray={segment.dashArray}
            strokeDashoffset={segment.dashOffset}
            transform="rotate(-90 60 60)"
          />
        ))}
      </svg>

      <ul className="language-chart-legend">
        {data.map((slice, index) => {
          const ratio = (slice.bytes / totalBytes) * 100;
          return (
            <li key={slice.language} className="language-chart-legend-item">
              <span
                className="language-chart-legend-swatch"
                style={{ backgroundColor: CHART_COLORS[index % CHART_COLORS.length] }}
              />
              <span className="language-chart-legend-label">{slice.language}</span>
              <span className="language-chart-legend-value">{ratio.toFixed(1)}%</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
