import { useExportPdfReport, useExportReport, useReport } from '../../hooks/useReports';
import { notifications } from '@mantine/notifications';
import { canViewCommission } from '../../lib/commission';
import { downloadBlobResponse } from '../../utils/download';
import { formatCurrency } from '../../utils/format';
import DataTable from '../../components/common/DataTable';
import ControlCenterToolbar from '../control-center/ControlCenterToolbar';
import ReportFilters from './ReportFilters';
import useReportScope from './useReportScope';

// The figures of a report row. `count` ones are plain numbers, the rest money; `commission` ones are shown only
// to people who may see commission; `className` colours the figure.
const PREMIUM_MEASURES = [
  { key: 'policies', header: 'Policies', count: true },
  { key: 'netPremium', header: 'Net Premium' },
  { key: 'gst', header: 'GST (%)' },
  { key: 'premium', header: 'Premium' },
  { key: 'commission', header: 'Commission', commission: true },
];

const exportErrorMessage = async (error) => {
  const body = error?.response?.data;
  if (body instanceof Blob) {
    try {
      const data = JSON.parse(await body.text());
      return data.message || 'Export failed';
    } catch {
      return 'Export failed';
    }
  }
  return body?.message || error?.message || 'Export failed';
};

const reportErrorMessage = (error) => {
  const body = error?.response?.data;
  return body?.message || error?.message || 'The report could not be loaded. Please try again.';
};

// A report with one row per `groupKey` (lob, branch, ...) for one type (department), plus a totals row.
export default function GroupedReport({ title, report, groupKey, groupHeader, measures = PREMIUM_MEASURES }) {
  const scope = useReportScope();
  const { data, isLoading, isFetching, isError, error, refetch } = useReport(
    report,
    scope.params,
    Boolean(scope.selected) && scope.ready && !scope.isError,
  );
  const exportReport = useExportReport();
  const exportPdfReport = useExportPdfReport();
  const hasLoadError = scope.isError || isError;
  const loadError = scope.isError ? scope.error : error;

  const withCommission = canViewCommission(scope.user);
  const shown = measures.filter((measure) => !measure.commission || withCommission);
  const show = (measure, value) => {
    const text = measure.count ? value : formatCurrency(value);
    return measure.className ? <span className={measure.className}>{text}</span> : text;
  };

  const columns = [
    { key: groupKey, header: groupHeader, align: 'left', render: (row) => row[groupKey].name ?? '-' },
    ...shown.map((measure) => ({
      key: measure.key,
      header: measure.header,
      align: measure.count ? 'center' : 'right',
      render: (row) => show(measure, row[measure.key]),
    })),
  ];
  const totals = data?.totals;
  const footer = totals && {
    [groupKey]: 'Total',
    ...Object.fromEntries(shown.map((measure) => [measure.key, show(measure, totals[measure.key])])),
  };

  const exportCurrentReport = async () => {
    try {
      const response = await exportReport.mutateAsync({ report, params: scope.params });
      downloadBlobResponse(response, `${report}-report.xlsx`);
    } catch (error) {
      notifications.show({ message: await exportErrorMessage(error), color: 'red' });
    }
  };

  const exportCurrentPdf = async () => {
    try {
      const response = await exportPdfReport.mutateAsync({ report, params: scope.params });
      downloadBlobResponse(response, `${report}-report.pdf`);
    } catch (error) {
      notifications.show({ message: await exportErrorMessage(error), color: 'red' });
    }
  };

  return (
    <div>
      <ControlCenterToolbar
        title={title}
        subtitle={`${scope.selected?.name ?? ''}${isFetching && !isLoading ? ' · updating…' : ''}`}
        actions={(
          <button
            type="button"
            className="btn-secondary whitespace-nowrap w-full sm:w-auto"
            onClick={exportCurrentPdf}
            disabled={!scope.selected || exportPdfReport.isPending}
          >
            {exportPdfReport.isPending ? 'Preparing PDF...' : 'Download PDF'}
          </button>
        )}
        showAction
        actionLabel={exportReport.isPending ? 'Exporting...' : 'Export Excel'}
        onAction={exportCurrentReport}
        actionDisabled={!scope.selected || exportReport.isPending}
      />
      <ReportFilters scope={scope} groupKey={groupKey} />

      <DataTable
        columns={columns}
        data={data?.rows ?? []}
        rowKey={(row) => row[groupKey]._id ?? 'none'}
        loading={isLoading || (!scope.ready && !scope.isError)}
        autoLayout
        noWrap
        serialNumber
        footer={footer}
        emptyTitle={hasLoadError ? 'Unable to load report' : 'No policies found'}
        emptyDescription={
          hasLoadError ? reportErrorMessage(loadError) : 'Change the filters to see other policies'
        }
        emptyAction={
          hasLoadError
            ? {
                label: 'Try again',
                onClick: () => (scope.isError ? scope.refetch() : refetch()),
              }
            : undefined
        }
      />
    </div>
  );
}
