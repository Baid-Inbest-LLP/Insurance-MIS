import PageBanner from '../../components/common/PageBanner';
import ExcelImportTools from '../../components/common/ExcelImportTools';

const CUSTOMER_COLUMNS = [
  { key: 'customerCode', label: 'Customer Code', width: 20 },
  { key: 'fullName', label: 'Full Name', width: 28 },
  { key: 'mobile', label: 'Mobile', width: 16 },
  { key: 'email', label: 'Email', width: 28 },
  { key: 'pan', label: 'PAN', width: 16 },
  { key: 'address', label: 'Address', width: 36 },
];

export default function CustomerDataPage() {
  return (
    <div>
      <PageBanner
        className="mb-4"
        title="Customer Data"
        subtitle="Central customer records will be linked to policies, commissions, and claims in a future data release."
      />
      <div className="card p-6 space-y-5">
        <div>
          <h2 className="text-lg font-semibold text-gray-900">Customer database preparation</h2>
          <p className="mt-1 max-w-3xl text-sm text-gray-500">
            The approved customer field structure is still required before records can be saved or linked to policies. You can prepare and validate an Excel file now; this preview does not change existing data.
          </p>
        </div>
        <ExcelImportTools
          title="Customer Data"
          description="Validate the approved customer template before the database workflow is enabled."
          filename="customer-data-template.xlsx"
          sheetName="Customers"
          columns={CUSTOMER_COLUMNS}
          requiredKeys={['fullName']}
        />
        <div className="rounded-lg border border-dashed border-gray-300 p-5 text-sm text-gray-500">
          Customer records, duplicate matching, and policy linking will be enabled after the final customer database structure is approved.
        </div>
      </div>
    </div>
  );
}
