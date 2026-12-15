import { fileURLToPath } from "url";
import { Branch, Company } from "../models/index.js";

const reportAsset = (name) =>
  fileURLToPath(new URL(`../../assets/${name}`, import.meta.url));

// Keep the Excel header branding identical across summary reports, policy
// exports, and commission-entry exports.
export const reportBranding = {
  companyName: "Insurance MIS",
  companyInfo: {
    code: "BSIBPL",
    name: "BAID SOLUTIONS INSURANCE BROKING PVT LTD",
    cinOrLlp: "U51909WB2012PTC172393",
    registrationNumber: "831",
    gst: "19AAECB8825F1ZJ",
  },
  centerLogo: {
    filename: reportAsset("shree_red.png"),
    extension: "png",
    width: 58,
    height: 58,
  },
  rightLogo: {
    filename: reportAsset("Inbest_Logo(Blue).png"),
    extension: "png",
    width: 134,
    height: 98,
  },
};

const COMPANY_INFO_FIELDS = "name code taxId gst cinOrLlp irdaiNumber";

const toCompanyInfo = (company) =>
  company
    ? {
        name: company.name,
        code: company.code || company.name,
        cinOrLlp: company.cinOrLlp || "",
        registrationNumber: company.irdaiNumber || "",
        gst: company.gst || company.taxId || "",
      }
    : null;

const reportingCompanyInfo = async () => {
  let company = await Company.findOne({ isActive: true, isReportingEntity: true })
    .sort({ updatedAt: -1 })
    .select(COMPANY_INFO_FIELDS)
    .lean();
  if (!company) {
    company = await Company.findOne({ isActive: true })
      .sort({ createdAt: 1, _id: 1 })
      .select(COMPANY_INFO_FIELDS)
      .lean();
  }
  return toCompanyInfo(company);
};

// Use the same company selection rule for detailed exports as summary reports:
// one company gets its own header, while mixed-company exports use the declared
// reporting entity instead of hardcoded legal details.
export const resolveReportCompanyInfo = async (branchIds = []) => {
  const ids = [...new Set(branchIds.filter(Boolean).map(String))];
  if (!ids.length) return null;

  const branches = await Branch.find({ _id: { $in: ids } }).select("company").lean();
  const companyIds = [
    ...new Set(
      branches
        .map((branch) => branch.company && String(branch.company))
        .filter(Boolean),
    ),
  ];
  if (companyIds.length !== 1) return reportingCompanyInfo();

  const company = await Company.findById(companyIds[0])
    .select(COMPANY_INFO_FIELDS)
    .lean();
  return toCompanyInfo(company);
};

export const reportMeta = (filters = {}) => {
  const dateRange = [filters.from, filters.to]
    .filter(Boolean)
    .map((date) => date.toISOString().slice(0, 10))
    .join(" to ");

  return [
    dateRange
      ? `Policy Date: ${dateRange}`
      : `Date: ${new Date().toISOString().slice(0, 10)}`,
  ];
};
