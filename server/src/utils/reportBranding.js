import { fileURLToPath } from "url";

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
