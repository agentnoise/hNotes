/**
 * Unit tests for datavizConfig utility.
 */

import { describe, it, expect } from 'vitest';
import {
  parseDatavizFence,
  generateDatavizSQL,
  getValidChartTypes,
} from '@utils/datavizConfig';

describe('parseDatavizFence', () => {
  it('parses a valid dataviz fence with all fields', () => {
    const body = '-- @from projects/tracker\nchart: bar\nx: Status\ny: Count';
    const result = parseDatavizFence(body);
    expect(result.path).toBe('projects/tracker');
    expect(result.error).toBeNull();
    expect(result.config).not.toBeNull();
    expect(result.config!.chart).toBe('bar');
    expect(result.config!.x).toBe('Status');
    expect(result.config!.y).toBe('Count');
  });

  it('parses with @from: colon syntax', () => {
    const body = '-- @from: projects/tracker\nchart: pie\nx: Category\ny: Count';
    const result = parseDatavizFence(body);
    expect(result.path).toBe('projects/tracker');
    expect(result.config!.chart).toBe('pie');
  });

  it('preserves extra config keys', () => {
    const body = '-- @from db\nchart: scatter\nx: Lat\ny: Lng\ncolor: blue';
    const result = parseDatavizFence(body);
    expect(result.config!.color).toBe('blue');
  });

  it('returns error when @from is missing', () => {
    const body = 'chart: bar\nx: A\ny: B';
    const result = parseDatavizFence(body);
    expect(result.path).toBeNull();
    expect(result.config).toBeNull();
    expect(result.error).toContain('@from');
  });

  it('returns error when chart type is missing', () => {
    const body = '-- @from db\nx: A\ny: B';
    const result = parseDatavizFence(body);
    expect(result.error).toContain('chart');
  });

  it('returns error for invalid chart type', () => {
    const body = '-- @from db\nchart: radar\nx: A\ny: B';
    const result = parseDatavizFence(body);
    expect(result.error).toContain('Invalid chart type');
  });

  it('returns error when x is missing', () => {
    const body = '-- @from db\nchart: bar\ny: B';
    const result = parseDatavizFence(body);
    expect(result.error).toContain('x');
  });

  it('returns error when y is missing', () => {
    const body = '-- @from db\nchart: bar\nx: A';
    const result = parseDatavizFence(body);
    expect(result.error).toContain('y');
  });

  it('accepts all valid chart types', () => {
    const types = getValidChartTypes();
    for (const chartType of types) {
      const body = `-- @from db\nchart: ${chartType}\nx: Col1\ny: Col2`;
      const result = parseDatavizFence(body);
      expect(result.error).toBeNull();
      expect(result.config!.chart).toBe(chartType);
    }
  });

  it('handles leading whitespace on config lines', () => {
    const body = '-- @from db\n  chart: line\n  x: Date\n  y: Value';
    const result = parseDatavizFence(body);
    expect(result.config!.chart).toBe('line');
    expect(result.config!.x).toBe('Date');
  });

  it('skips blank lines and comment lines', () => {
    const body = '-- @from db\n\n-- This is a comment\nchart: bar\n\nx: A\ny: Count';
    const result = parseDatavizFence(body);
    expect(result.config!.chart).toBe('bar');
  });
});

describe('generateDatavizSQL', () => {
  it('generates GROUP BY for Count aggregation', () => {
    const sql = generateDatavizSQL({ chart: 'bar', x: 'Status', y: 'Count' });
    expect(sql).toBe('SELECT Status, COUNT(*) AS Count FROM data GROUP BY Status');
  });

  it('generates AVG aggregation', () => {
    const sql = generateDatavizSQL({ chart: 'bar', x: 'Category', y: 'Avg' });
    expect(sql).toBe('SELECT Category, AVG(*) AS Avg FROM data GROUP BY Category');
  });

  it('generates SUM aggregation', () => {
    const sql = generateDatavizSQL({ chart: 'bar', x: 'Dept', y: 'Sum' });
    expect(sql).toBe('SELECT Dept, SUM(*) AS Sum FROM data GROUP BY Dept');
  });

  it('generates MIN aggregation', () => {
    const sql = generateDatavizSQL({ chart: 'line', x: 'Date', y: 'Min' });
    expect(sql).toBe('SELECT Date, MIN(*) AS Min FROM data GROUP BY Date');
  });

  it('generates MAX aggregation', () => {
    const sql = generateDatavizSQL({ chart: 'line', x: 'Date', y: 'Max' });
    expect(sql).toBe('SELECT Date, MAX(*) AS Max FROM data GROUP BY Date');
  });

  it('generates simple SELECT for non-aggregate y', () => {
    const sql = generateDatavizSQL({ chart: 'scatter', x: 'Lat', y: 'Lng' });
    expect(sql).toBe('SELECT Lat, Lng FROM data');
  });

  it('generates SELECT * for table chart', () => {
    const sql = generateDatavizSQL({ chart: 'table', x: 'anything', y: 'anything' });
    expect(sql).toBe('SELECT * FROM data');
  });

  it('generates simple SELECT for pie with non-aggregate y', () => {
    const sql = generateDatavizSQL({ chart: 'pie', x: 'Status', y: 'Value' });
    expect(sql).toBe('SELECT Status, Value FROM data');
  });

  it('generates simple SELECT for line chart', () => {
    const sql = generateDatavizSQL({ chart: 'line', x: 'Date', y: 'Revenue' });
    expect(sql).toBe('SELECT Date, Revenue FROM data');
  });

  it('generates simple SELECT for area chart', () => {
    const sql = generateDatavizSQL({ chart: 'area', x: 'Month', y: 'Total' });
    expect(sql).toBe('SELECT Month, Total FROM data');
  });

  it('generates simple SELECT for heatmap', () => {
    const sql = generateDatavizSQL({ chart: 'heatmap', x: 'X', y: 'Y' });
    expect(sql).toBe('SELECT X, Y FROM data');
  });

  it('generates simple SELECT for treemap', () => {
    const sql = generateDatavizSQL({ chart: 'treemap', x: 'Category', y: 'Size' });
    expect(sql).toBe('SELECT Category, Size FROM data');
  });

  it('quotes column names with spaces', () => {
    const sql = generateDatavizSQL({ chart: 'bar', x: 'First Name', y: 'Count' });
    expect(sql).toBe('SELECT "First Name", COUNT(*) AS Count FROM data GROUP BY "First Name"');
  });

  it('quotes column names with special characters', () => {
    const sql = generateDatavizSQL({ chart: 'bar', x: 'col-1', y: 'Count' });
    expect(sql).toBe('SELECT "col-1", COUNT(*) AS Count FROM data GROUP BY "col-1"');
  });

  it('does not quote simple identifiers', () => {
    const sql = generateDatavizSQL({ chart: 'bar', x: 'Status', y: 'Count' });
    expect(sql).not.toContain('"');
  });

  it('handles case-insensitive aggregation (count vs Count)', () => {
    const sqlLower = generateDatavizSQL({ chart: 'bar', x: 'A', y: 'count' });
    const sqlUpper = generateDatavizSQL({ chart: 'bar', x: 'A', y: 'Count' });
    expect(sqlLower).toBe('SELECT A, COUNT(*) AS count FROM data GROUP BY A');
    expect(sqlUpper).toBe('SELECT A, COUNT(*) AS Count FROM data GROUP BY A');
  });

  describe('column name resolution', () => {
    it('resolves display names to col_<uuid> column IDs', () => {
      const columns = new Map([
        ['Name', 'col_abc123'],
        ['Status', 'col_def456'],
      ]);
      const sql = generateDatavizSQL({ chart: 'pie', x: 'Name', y: 'Status' }, columns);
      expect(sql).toBe('SELECT col_abc123, col_def456 FROM data');
    });

    it('resolves x column with aggregation', () => {
      const columns = new Map([
        ['Name', 'col_abc123'],
      ]);
      const sql = generateDatavizSQL({ chart: 'bar', x: 'Name', y: 'Count' }, columns);
      expect(sql).toBe('SELECT col_abc123, COUNT(*) AS Count FROM data GROUP BY col_abc123');
    });

    it('falls back to escaped name when column not in map', () => {
      const columns = new Map([
        ['Name', 'col_abc123'],
      ]);
      const sql = generateDatavizSQL({ chart: 'bar', x: 'Name', y: 'Unknown' }, columns);
      expect(sql).toBe('SELECT col_abc123, Unknown FROM data');
    });

    it('falls back to escaped name when no columns map provided', () => {
      const sql = generateDatavizSQL({ chart: 'bar', x: 'Name', y: 'Status' });
      expect(sql).toBe('SELECT Name, Status FROM data');
    });

    it('resolves both columns for scatter chart', () => {
      const columns = new Map([
        ['Lat', 'col_x1'],
        ['Lng', 'col_y2'],
      ]);
      const sql = generateDatavizSQL({ chart: 'scatter', x: 'Lat', y: 'Lng' }, columns);
      expect(sql).toBe('SELECT col_x1, col_y2 FROM data');
    });

    it('table chart ignores columns map', () => {
      const columns = new Map([
        ['Name', 'col_abc123'],
      ]);
      const sql = generateDatavizSQL({ chart: 'table', x: 'Name', y: 'anything' }, columns);
      expect(sql).toBe('SELECT * FROM data');
    });
  });
});