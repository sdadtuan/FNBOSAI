const FORMULA_PREFIX = /^[=+\-@\t\r]/;

export function sanitizeExportCell(value: unknown): string {
  if (value == null) return '';
  const text = String(value);
  if (FORMULA_PREFIX.test(text)) return `'${text}`;
  return text;
}

export function toCsv(headers: string[], rows: unknown[][]): string {
  const escape = (value: unknown) => {
    const text = sanitizeExportCell(value).replace(/"/g, '""');
    return `"${text}"`;
  };
  const lines = [headers.map(escape).join(','), ...rows.map((row) => row.map(escape).join(','))];
  return `\uFEFF${lines.join('\n')}`;
}

export function toExcelXml(sheetName: string, headers: string[], rows: unknown[][]): string {
  const cell = (value: unknown) =>
    `<Cell><Data ss:Type="String">${escapeXml(sanitizeExportCell(value))}</Data></Cell>`;
  const headerRow = `<Row>${headers.map(cell).join('')}</Row>`;
  const body = rows.map((row) => `<Row>${row.map(cell).join('')}</Row>`).join('');
  return `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Worksheet ss:Name="${escapeXml(sheetName)}">
  <Table>
   ${headerRow}
   ${body}
  </Table>
 </Worksheet>
</Workbook>`;
}

function escapeXml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
