import { useState, useCallback } from "react";
import { notifications } from "@mantine/notifications";
import { useIsSuperAdmin } from "../../hooks/useAuth";
import { useCompanies, useDeleteCompany } from "../../hooks/useCompanies";
import { getApiErrorMessage } from "../../lib/queryClient";
import CompanyForm from "./CompanyForm";
import ConfirmModal from "../../components/common/ConfirmModal";
import Skeleton, { SkeletonText } from "../../components/common/Skeleton";
import ExcelImportTools from "../../components/common/ExcelImportTools";
import { masterApi } from "../../api/master.api";

const BRANCH_IMPORT_COLUMNS = [
	{ key: "company", label: "Branch Group", width: 24 },
	{ key: "companyCode", label: "Branch Group Code", width: 18 },
	{ key: "label", label: "Branch Label", width: 24 },
	{ key: "name", label: "Branch Name", width: 24 },
	{ key: "code", label: "Branch Code", width: 18 },
	{ key: "city", label: "City", width: 20 },
	{ key: "state", label: "State", width: 18 },
	{ key: "zipCode", label: "Zip Code", width: 14 },
	{ key: "country", label: "Country", width: 16 },
	{ key: "isDefault", label: "Is Default", width: 14 },
	{ key: "isActive", label: "Is Active", width: 14 },
];

export default function CompanyListPage() {
	const canManage = useIsSuperAdmin();
	const [showForm, setShowForm] = useState(false);
	const [editCompany, setEditCompany] = useState(null);
	const [confirmDelete, setConfirmDelete] = useState(null);

	const {
		data,
		isLoading: loading,
		isError,
		error: queryError,
		refetch,
	} = useCompanies();
	const companies = data?.companies ?? [];
	const error = isError
		? getApiErrorMessage(queryError, "Failed to fetch branches")
		: null;

	const deleteCompany = useDeleteCompany();

	const handleDelete = () => {
		if (!confirmDelete) return;
		deleteCompany.mutate(confirmDelete.id, {
			onSuccess: () =>
				notifications.show({
					message: "Branch group archived",
					color: "green",
				}),
			onError: (err) =>
				notifications.show({
					message: getApiErrorMessage(err, "Delete failed"),
					color: "red",
				}),
			onSettled: () => setConfirmDelete(null),
		});
	};

	const cancelDelete = useCallback(() => setConfirmDelete(null), []);

	const handleEdit = (company) => {
		setEditCompany(company);
		setShowForm(true);
	};

	const handleClose = () => {
		setShowForm(false);
		setEditCompany(null);
	};

	return (
		<div>
			{canManage && (
				<div className="mb-4 flex justify-end">
					<ExcelImportTools
						title="Branches"
						description="Upload branch rows using an existing branch group and active city."
						filename="branches-template.xlsx"
						sheetName="Branches"
						columns={BRANCH_IMPORT_COLUMNS}
						requiredKeys={["company", "label", "name", "city"]}
						previewImport={(file) => masterApi.previewImport("branches", file)}
						confirmImport={(data) => masterApi.confirmImport("branches", data)}
						onImported={() => {
							refetch();
							notifications.show({ message: "Branches imported", color: "green" });
						}}
					/>
				</div>
			)}
			{isError ? (
				<div className="card text-center py-16 px-6">
					<p className="company-empty-title">Unable to load branches</p>
					<p className="company-empty-desc">{error}</p>
					<button type="button" className="btn-primary mt-4" onClick={() => refetch()}>
						Try again
					</button>
				</div>
			) : loading ? (
				<div className="space-y-4">
					{[0, 1].map((card) => (
						<div key={card} className="card p-5">
							<div className="flex items-start justify-between mb-4">
								<div className="flex items-center gap-3">
									<Skeleton className="w-10 h-10 rounded-xl" />
									<div className="space-y-2">
										<Skeleton className="h-4 w-40" />
										<div className="flex gap-2">
											<Skeleton className="h-4 w-16 rounded-md" />
											<Skeleton className="h-4 w-24 rounded-md" />
										</div>
									</div>
								</div>
								<div className="flex items-center gap-2">
									<Skeleton className="h-6 w-16 rounded-full" />
									<Skeleton className="h-8 w-8 rounded-full" />
									<Skeleton className="h-8 w-8 rounded-full" />
								</div>
							</div>
							<div>
								<Skeleton className="h-3 w-32 mb-3" />
								<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
									{[0, 1, 2].map((branch) => (
										<div
											key={branch}
											className="company-location-card"
										>
											<div className="flex items-center justify-between mb-2">
												<Skeleton className="h-3 w-24" />
												<Skeleton className="h-4 w-12 rounded-full" />
											</div>
											<SkeletonText lines={3} />
										</div>
									))}
								</div>
							</div>
						</div>
					))}
				</div>
			) : companies.length === 0 ? (
				<div className="card text-center py-16">
					<svg
						className="w-12 h-12 company-empty-icon mx-auto mb-3"
						fill="none"
						viewBox="0 0 24 24"
						stroke="currentColor"
					>
						<path
							strokeLinecap="round"
							strokeLinejoin="round"
							strokeWidth={1.5}
							d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4"
						/>
					</svg>
					<p className="company-empty-title">No branches yet</p>
					<p className="company-empty-desc">
						Add your first branch to get started
					</p>
					{canManage && (
						<button
							type="button"
							onClick={() => setShowForm(true)}
							className="btn-primary mt-4"
						>
							Add Branch
						</button>
					)}
				</div>
			) : (
				<div className="space-y-4">
					{companies.map((company) => (
						<div key={company._id} className="card p-5">
							<div className="flex items-start justify-between mb-4">
								<div className="flex items-center gap-3">
									<div className="company-card-icon">
										<svg
											className="w-5 h-5"
											fill="none"
											viewBox="0 0 24 24"
											stroke="currentColor"
										>
											<path
												strokeLinecap="round"
												strokeLinejoin="round"
												strokeWidth={2}
												d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4"
											/>
										</svg>
									</div>
									<div>
										<div className="flex flex-wrap items-center gap-2.5 mb-1.5">
											<h3 className="company-card-title">
												{company.name}
											</h3>
											{company.companyCode && (
												<span className="company-code-badge">
													{company.companyCode}
												</span>
											)}
											{company.isReportingEntity && (
												<span className="company-location-default-badge">
															Reporting branch group
												</span>
											)}
										</div>
										<div className="flex flex-wrap items-center gap-2 mt-1">
											{company.email && (
												<span className="company-meta-chip">
													{company.email}
												</span>
											)}
											{company.phone && (
												<span className="company-meta-chip">
													{company.phone}
												</span>
											)}
											{company.taxId && (
												<span className="company-gst-chip">
													GST: {company.taxId}
												</span>
											)}
										</div>
									</div>
								</div>
								<div className="flex items-center gap-2">
									<span
										className={
											company.isActive
												? "company-status-active"
												: "company-status-inactive"
										}
									>
										{company.isActive
											? "Active"
											: "Inactive"}
									</span>
									{canManage && (
										<>
											<button
												type="button"
												onClick={() =>
													handleEdit(company)
												}
												className="company-action-btn company-action-btn--edit"
												title="Edit"
											>
												<svg
													className="w-5 h-5"
													fill="none"
													viewBox="0 0 24 24"
													stroke="currentColor"
												>
													<path
														strokeLinecap="round"
														strokeLinejoin="round"
														strokeWidth={2}
														d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"
													/>
												</svg>
											</button>
											<button
												type="button"
												onClick={() =>
													setConfirmDelete({
														id: company._id,
														name: company.name,
													})
												}
												className="company-action-btn company-action-btn--delete"
												title="Delete"
											>
												<svg
													className="w-5 h-5"
													fill="none"
													viewBox="0 0 24 24"
													stroke="currentColor"
												>
													<path
														strokeLinecap="round"
														strokeLinejoin="round"
														strokeWidth={2}
														d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
													/>
												</svg>
											</button>
										</>
									)}
								</div>
							</div>

							<div>
								<p className="company-section-label">
									Branches
								</p>
								<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
									{company.branches?.map((branch) => (
										<div
											key={branch._id}
											className={`company-location-card ${
												branch.isDefault
													? "company-location-card--default"
													: ""
											}`}
										>
											<div className="flex items-center justify-between mb-1">
												<span className="company-location-name">
													{branch.label?.toUpperCase?.() ||
														""}
												</span>
												{branch.isDefault && (
													<span className="company-location-default-badge">
														Default
													</span>
												)}
											</div>
											{branch.street && (
												<p className="company-location-text">
													{branch.street}
												</p>
											)}
											{branch.cityName && (
												<p className="company-location-text">
													{branch.cityName}
													{branch.state
														? `, ${branch.state}`
														: ""}{" "}
													{branch.zipCode}
												</p>
											)}
											{branch.country && (
												<p className="company-location-text-muted">
													{branch.country}
												</p>
											)}
										</div>
									))}
								</div>
							</div>
						</div>
					))}
				</div>
			)}

			{showForm && (
				<CompanyForm company={editCompany} onClose={handleClose} />
			)}

			<ConfirmModal
				open={!!confirmDelete}
				title="Archive Branch Group"
				message={`Archive "${confirmDelete?.name}"? It will no longer be available for new policies, while existing policy history remains intact.`}
				confirmLabel="Archive"
				variant="danger"
				onConfirm={handleDelete}
				onCancel={cancelDelete}
			/>
		</div>
	);
}
