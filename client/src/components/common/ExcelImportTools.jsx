import { useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import Modal from './Modal';

const normalize = (value) => String(value ?? '').trim().toLowerCase();

export function downloadExcelTemplate({ filename, sheetName, columns, sampleRow = {} }) {
  const headers = columns.map((column) => column.label);
  const row = Object.fromEntries(columns.map((column) => [column.label, sampleRow[column.key] ?? '']));
  const workbook = XLSX.utils.book_new();
  const worksheet = XLSX.utils.json_to_sheet([row], { header: headers });
  worksheet['!cols'] = columns.map((column) => ({ wch: column.width ?? 22 }));
  XLSX.utils.book_append_sheet(workbook, worksheet, sheetName || 'Template');
  XLSX.writeFile(workbook, filename);
}

export default function ExcelImportTools({
  title,
  description,
  filename,
  sheetName,
  columns,
  sampleRow,
  requiredKeys = [],
  previewImport,
  confirmImport,
  importParams = {},
  onImported,
}) {
  const inputRef = useRef(null);
  const [file, setFile] = useState(null);
  const [result, setResult] = useState(null);
  const [reading, setReading] = useState(false);
  const [importing, setImporting] = useState(false);

  const requiredLabels = new Set(requiredKeys.map((key) => normalize(columns.find((column) => column.key === key)?.label)));

  const readFile = async (selectedFile) => {
    setFile(selectedFile);
    setResult(null);
    setReading(true);
    try {
      const buffer = await selectedFile.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: 'array' });
      const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json(firstSheet, { header: 1, defval: '' });
      const headers = (rows[0] ?? []).map(normalize);
      const expected = columns.map((column) => normalize(column.label));
      const missing = expected.filter((header) => !headers.includes(header));
      const unknown = headers.filter((header) => header && !expected.includes(header));
      const requiredMissing = [...requiredLabels].filter((header) => !headers.includes(header));
      const optionalMissing = missing.filter((header) => !requiredLabels.has(header));
      const dataRows = rows.slice(1).filter((row) => row.some((value) => String(value ?? '').trim() !== ''));
      const localResult = {
        rowCount: dataRows.length,
        missing,
        optionalMissing,
        unknown,
        requiredMissing,
        valid: requiredMissing.length === 0,
        rows: dataRows.map((row, index) => ({ rowNumber: index + 2, data: Object.fromEntries(headers.map((header, headerIndex) => [header, row[headerIndex] ?? ''])) })),
      };
      if (previewImport && localResult.valid) {
        const response = await previewImport(selectedFile, importParams);
        // Keep the preview usable even if an endpoint returns an empty payload.
        setResult(response?.data?.data ?? localResult);
      } else {
        setResult(localResult);
      }
    } catch {
      setResult({ rowCount: 0, missing: [], optionalMissing: [], unknown: [], requiredMissing: [], valid: false, unreadable: true });
    } finally {
      setReading(false);
    }
  };

  const confirm = async () => {
    if (!confirmImport || !result?.rows?.length) return;
    setImporting(true);
    try {
      const response = await confirmImport({ ...importParams, rows: result.rows });
      onImported?.(response.data.data);
      close();
    } catch (error) {
      setResult((current) => ({ ...current, valid: false, importError: error.response?.data?.message || 'Import failed' }));
    } finally {
      setImporting(false);
    }
  };

  const close = () => {
    setFile(null);
    setResult(null);
    if (inputRef.current) inputRef.current.value = '';
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="btn-secondary whitespace-nowrap"
          onClick={() => downloadExcelTemplate({ filename, sheetName, columns, sampleRow })}
        >
          Download Template
        </button>
        <button
          type="button"
          className="btn-secondary whitespace-nowrap"
          onClick={() => inputRef.current?.click()}
          disabled={reading}
        >
          {reading ? 'Checking Excel...' : 'Preview Excel'}
        </button>
        <input
          ref={inputRef}
          type="file"
          accept=".xlsx,.xls,.csv"
          className="hidden"
          onChange={(event) => event.target.files?.[0] && readFile(event.target.files[0])}
        />
      </div>

      <Modal open={Boolean(file)} title={`${title} Excel Preview`} subtitle={description} onClose={close}>
        <div className="p-6 space-y-4">
          <div className="excel-preview-file rounded-lg border p-4">
            <p className="excel-preview-file-name font-semibold">{file?.name}</p>
            <p className="excel-preview-muted mt-1 text-sm">
              {result?.rowCount ?? result?.totalRows ?? 0} data row{(result?.rowCount ?? result?.totalRows) === 1 ? '' : 's'} detected. No records have been saved.
            </p>
          </div>

          {result?.unreadable && <p className="text-sm text-red-600">This file could not be read. Please use an Excel or CSV file.</p>}
          {result && !result.unreadable && (
            <>
              {result.valid ? (
                <p className="excel-preview-success text-sm font-medium">The required columns are present. This is a preview only; import saving is not enabled yet.</p>
              ) : (
                <p className="excel-preview-error text-sm font-medium">The file needs correction before it can be imported.</p>
              )}
              {(result.requiredMissing ?? []).length > 0 && <p className="excel-preview-error text-sm">Missing required columns: {result.requiredMissing.join(', ')}</p>}
              {(result.optionalMissing ?? []).length > 0 && <p className="excel-preview-warning text-sm">Optional columns not included: {result.optionalMissing.join(', ')}</p>}
              {(result.unknown ?? []).length > 0 && <p className="excel-preview-warning text-sm">Unrecognized columns: {result.unknown.join(', ')}</p>}
              {result.importError && <p className="excel-preview-error text-sm">{result.importError}</p>}
            </>
          )}
          <div className="flex justify-end">
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" className="btn-secondary" onClick={close} disabled={importing}>Close Preview</button>
              {confirmImport && result?.valid && result.rows?.length > 0 && (
                <button type="button" className="btn-primary" onClick={confirm} disabled={importing}>
                  {importing ? 'Importing...' : 'Confirm Import'}
                </button>
              )}
            </div>
          </div>
        </div>
      </Modal>
    </>
  );
}
