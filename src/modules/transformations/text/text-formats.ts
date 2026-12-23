import { AppException } from '@/core/errors/app-exception';
import { parse as parseCsv } from 'csv-parse/sync';
import { stringify as stringifyCsv } from 'csv-stringify/sync';
import XMLBuilder from 'fast-xml-builder';
import { XMLParser } from 'fast-xml-parser';
import YAML from 'yaml';

export const TEXT_FORMATS = ['csv', 'json', 'xml', 'yaml'] as const;
export type TextFormat = (typeof TEXT_FORMATS)[number];
type Row = Record<string, unknown>;

export const MAX_CSV_COLUMNS = 1_000;
export const MAX_CSV_CELLS = 5_000_000;

const bad = () => new AppException('bad_request', 400);

// XML should always be <rows><row>...</row><row>...</row></rows>
const xmlParser = new XMLParser({
  processEntities: false, //do not process entities, to avoid XXE attacks
  ignoreAttributes: true,
  isArray: (name) => name === 'row',
});
const xmlBuilder = new XMLBuilder({ format: true });

function toRows(value: unknown): Row[] {
  if (
    !Array.isArray(value) ||
    !value.every((v) => v && typeof v === 'object' && !Array.isArray(v))
  ) {
    throw bad(); // we expect an array of objects, not a single object or array of arrays
  }
  return value as Row[];
}

export const parsers: Record<TextFormat, (text: string) => Row[]> = {
  csv: (text) => parseCsv(text, { columns: true, skip_empty_lines: true }),
  json: (text) => toRows(JSON.parse(text)),
  xml: (text) => {
    if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw bad(); // DTD is not allowed, to avoid XXE attacks
    const doc = xmlParser.parse(text) as { rows?: { row?: unknown } } | null;
    return toRows(doc?.rows?.row ?? []);
  },
  // schema 'core' = only strings/numbers/bool/null, no !!js/function and other tags
  yaml: (text) =>
    toRows(
      YAML.parse(text, { schema: 'core', customTags: [], maxAliasCount: 100 }),
    ),
};

/** CSV flat: nested objects we turn into JSON strings in the cell */
const flatten = (row: Row) =>
  Object.fromEntries(
    Object.entries(row).map(([k, v]) => [
      k,
      v !== null && typeof v === 'object' ? JSON.stringify(v) : v,
    ]),
  );

/** Distinct keys of all rows. Throws before any output is built */
function csvColumns(rows: Row[]): string[] {
  const tooLarge = () => new AppException('payload_too_large', 413);
  const columns = new Set<string>();
  for (const row of rows) {
    for (const key of Object.keys(row)) columns.add(key);
    if (columns.size > MAX_CSV_COLUMNS) throw tooLarge();
  }
  if (rows.length * columns.size > MAX_CSV_CELLS) throw tooLarge();
  return [...columns];
}

export const serializers: Record<TextFormat, (rows: Row[]) => string> = {
  csv: (rows) => {
    const columns = csvColumns(rows);
    return stringifyCsv(rows.map(flatten), { header: true, columns });
  },
  json: (rows) => JSON.stringify(rows, null, 2),
  xml: (rows) => xmlBuilder.build({ rows: { row: rows } }),
  yaml: (rows) => YAML.stringify(rows),
};

export const TEXT_DIRECTIONS = TEXT_FORMATS.flatMap((from) =>
  TEXT_FORMATS.filter((to) => to !== from).map((to) => ({ from, to })),
); // exactly 12 — this is what GET /api/convert/formats returns

export function convertText(
  text: string,
  from: TextFormat,
  to: TextFormat,
): string {
  if (from === to) throw bad();
  try {
    return serializers[to](parsers[from](text));
  } catch (err) {
    if (err instanceof AppException) throw err;
    throw bad(); // any other error is a parsing/serialization error, so we return 400
  }
}
