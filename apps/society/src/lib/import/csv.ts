/**
 * RFC 4180-style CSV reader. Quoted fields may contain commas, escaped quotes
 * (`""`) and newlines; a trailing newline does not create an extra record.
 */
export class CsvParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CsvParseError';
  }
}

export async function parseCsv(text: string): Promise<Record<string, string>[]> {
  const source = text.replace(/^\uFEFF/, '');
  const records: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let afterQuote = false;
  let line = 1;

  const endField = () => {
    row.push(field);
    field = '';
    afterQuote = false;
  };
  const endRow = () => {
    endField();
    records.push(row);
    row = [];
  };

  for (let index = 0; index < source.length; index += 1) {
    const char = source[index]!;
    if (inQuotes) {
      if (char === '"') {
        if (source[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
          afterQuote = true;
        }
      } else {
        field += char;
        if (char === '\n') {
          line += 1;
        }
      }
      continue;
    }
    if (afterQuote && char !== ',' && char !== '\r' && char !== '\n') {
      throw new CsvParseError(`Unexpected character after a closing quote on line ${line}`);
    }
    if (char === '"') {
      if (field.length > 0) {
        throw new CsvParseError(`Unexpected quote on line ${line}`);
      }
      inQuotes = true;
      continue;
    }
    if (char === ',') {
      endField();
      continue;
    }
    if (char === '\r' || char === '\n') {
      if (char === '\r' && source[index + 1] === '\n') {
        index += 1;
      }
      endRow();
      line += 1;
      continue;
    }
    field += char;
  }
  if (inQuotes) {
    throw new CsvParseError(`Unterminated quoted field on line ${line}`);
  }
  if (field.length > 0 || row.length > 0) {
    endRow();
  }

  // Blank separator lines are not data; a line of only delimiters is data and
  // must stay so validation can report its missing fields.
  const populated = records.filter((record) => !(record.length === 1 && record[0] === ''));
  if (populated.length === 0) {
    return [];
  }
  const headers = populated[0]!.map((header) => header.trim());
  if (headers.some((header) => header === '')) {
    throw new CsvParseError('Header row has an empty column name');
  }
  if (new Set(headers).size !== headers.length) {
    throw new CsvParseError('Header row has duplicate column names');
  }

  return populated.slice(1).map((values, index) => {
    if (values.length !== headers.length) {
      throw new CsvParseError(
        `Row ${index + 2} has ${values.length} columns; expected ${headers.length}`,
      );
    }
    const record: Record<string, string> = {};
    headers.forEach((header, column) => {
      record[header] = values[column]!;
    });
    return record;
  });
}
