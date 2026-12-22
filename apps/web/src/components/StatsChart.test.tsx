import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import StatsChart, { type StatsChartRow } from './StatsChart.tsx';

const rows: StatsChartRow[] = [
  {
    key: 2,
    label: '2',
    attempts: 4,
    solved: 3,
    accuracy: 0.75,
    averageSolveTimeMs: 2400,
  },
  {
    key: 3,
    label: '3',
    attempts: 2,
    solved: 0,
    accuracy: 0,
    averageSolveTimeMs: null,
  },
];

describe('StatsChart', () => {
  it('renders aria-hidden bars with labels, percentages, average times and widths', () => {
    render(
      <StatsChart
        labelHeader="Length"
        caption="Accuracy and average solve time by word length"
        rows={rows}
      />,
    );

    const barList = screen.getByRole('list', { hidden: true });
    expect(barList).toHaveAttribute('aria-hidden', 'true');

    const items = within(barList).getAllByRole('listitem', { hidden: true });
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('2');
    expect(within(items[0]).getByText('75%')).toBeInTheDocument();
    expect(within(items[0]).getByText('2.4 s')).toBeInTheDocument();
    expect((items[0].querySelector('[style]') as HTMLElement).style.width).toBe('75%');
    expect(within(items[1]).getByText('0%')).toBeInTheDocument();
    expect(within(items[1]).getByText('—')).toBeInTheDocument();
    expect((items[1].querySelector('[style]') as HTMLElement).style.width).toBe('0%');
  });

  it('rounds the bar width and percentage text consistently at half-percent boundaries', () => {
    render(
      <StatsChart
        labelHeader="Length"
        caption="Accuracy and average solve time by word length"
        rows={[
          {
            key: 2,
            label: '2',
            attempts: 55,
            solved: 8,
            accuracy: 0.145,
            averageSolveTimeMs: 1200,
          },
        ]}
      />,
    );

    const barList = screen.getByRole('list', { hidden: true });
    const item = within(barList).getByRole('listitem', { hidden: true });
    expect(within(item).getByText('15%')).toBeInTheDocument();
    expect((item.querySelector('[style]') as HTMLElement).style.width).toBe('15%');
  });

  it('renders a visible accessible table with the same values', () => {
    render(
      <StatsChart
        labelHeader="Tag"
        caption="Accuracy and average solve time by Tag"
        rows={rows}
      />,
    );

    const table = screen.getByRole('table', { name: 'Accuracy and average solve time by Tag' });
    expect(within(table).getByRole('columnheader', { name: 'Tag' })).toBeInTheDocument();
    expect(within(table).getByRole('columnheader', { name: 'Attempts' })).toBeInTheDocument();
    expect(within(table).getByRole('columnheader', { name: 'Solved' })).toBeInTheDocument();
    expect(within(table).getByRole('columnheader', { name: 'Accuracy' })).toBeInTheDocument();
    expect(
      within(table).getByRole('columnheader', { name: 'Average solve time' }),
    ).toBeInTheDocument();

    const tableRows = within(table).getAllByRole('row');
    expect(tableRows).toHaveLength(3);

    const firstRow = tableRows[1];
    expect(within(firstRow).getByRole('rowheader', { name: '2' })).toBeInTheDocument();
    expect(within(firstRow).getByText('4')).toBeInTheDocument();
    expect(within(firstRow).getByText('3')).toBeInTheDocument();
    expect(within(firstRow).getByText('75%')).toBeInTheDocument();
    expect(within(firstRow).getByText('2.4 s')).toBeInTheDocument();

    const secondRow = tableRows[2];
    expect(within(secondRow).getByRole('rowheader', { name: '3' })).toBeInTheDocument();
    expect(within(secondRow).getByText('0%')).toBeInTheDocument();
    expect(within(secondRow).getByText('—')).toBeInTheDocument();
  });
});
