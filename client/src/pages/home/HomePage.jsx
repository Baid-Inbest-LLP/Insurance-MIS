import {
  IconChartBar,
  IconCurrencyRupee,
  IconFileCertificate,
} from "@tabler/icons-react";
import {
  Bar,
  BarChart,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ROUTES } from "../../constants";
import { ROLES } from "../../constants/roles";
import { useMe } from "../../hooks/useAuth";
import { useDashboard } from "../../hooks/useDashboard";
import { canViewCommission } from "../../lib/commission";
import {
  formatCompactCurrency,
  formatCurrency,
  formatDate,
} from "../../utils/format";
import {
  getFinancialYearRange,
  getFinancialYearStartYear,
} from "../../utils/financialYear";

const COLORS = [
  "#0f6b8d",
  "#32875d",
  "#c38a29",
  "#7460a8",
  "#c46758",
  "#3f7fa7",
  "#a85c83",
  "#607d8b",
  "#b06c90",
  "#718b3d",
];
const MONTHLY_COLORS = [
  "#0f6b8d",
  "#178b9e",
  "#32875d",
  "#6a9f58",
  "#c38a29",
  "#cf7047",
  "#7460a8",
  "#aa5d82",
  "#3f7fa7",
  "#607d8b",
  "#718b3d",
  "#b06c90",
];
const currentFinancialYear = () => getFinancialYearStartYear();
const fallbackFinancialYears = () =>
  Array.from({ length: 6 }, (_, index) => {
    const year = currentFinancialYear() - index;
    return { value: String(year), label: `${year}-${year + 1}` };
  });
const financialYearRange = (year) =>
  getFinancialYearRange(`${year}-${String(year + 1).slice(-2)}`);
const periodParams = (year) => financialYearRange(Number(year));
const nonEmptyParams = (params) =>
  Object.fromEntries(Object.entries(params).filter(([, value]) => value));
const dashboardPeriodParam = (key) => `fy-${key}`;
const dashboardKindParam = "dashboard-kind";

const useDashboardKind = () => {
  const [searchParams] = useSearchParams();
  const value = searchParams.get(dashboardKindParam);
  return value === "gi" || value === "li" ? value : "";
};

// Each dashboard card owns a financial-year URL parameter. This retains the
// intentionally independent cards across reloads, shared links, and browser
// navigation without populating the URL with default/current-year values.
const useDashboardPeriod = (key) => {
  const [searchParams, setSearchParams] = useSearchParams();
  const currentYear = String(currentFinancialYear());
  const storedYear = searchParams.get(dashboardPeriodParam(key));
  const period = /^\d{4}$/.test(storedYear ?? "") ? storedYear : currentYear;

  const setPeriod = (year) => {
    const next = new URLSearchParams(searchParams);
    if (year === currentYear) next.delete(dashboardPeriodParam(key));
    else next.set(dashboardPeriodParam(key), year);
    setSearchParams(next);
  };

  return [period, setPeriod];
};
const monthLabel = (month) =>
  new Date(`${month}-01T00:00:00Z`).toLocaleString("en-IN", { month: "short" });
const companyNameWords = (name) =>
  String(name || "Unspecified")
    .trim()
    .split(/\s+/)
    .filter(Boolean);

const isLifeDepartmentScope = (departments = []) =>
  departments.length > 0 &&
  departments.every((department) => String(department.code ?? '').toLowerCase() === 'li');

// Use the shortest word prefix that distinguishes each insurer in the visible ranking.
// "Bajaj General" and "Bajaj Allianz" therefore stay distinct without filling the axis
// with every legal-company suffix; the complete name remains available in the tooltip.
const companyChartRows = (insurers) => {
  const sourceRows = insurers.slice(0, 9);
  const words = sourceRows.map((row) => companyNameWords(row.name));
  const lengths = words.map(() => 1);
  let hasCollisions = true;

  while (hasCollisions) {
    const groups = new Map();
    words.forEach((parts, index) => {
      const label = parts.slice(0, lengths[index]).join(" ");
      groups.set(label, [...(groups.get(label) ?? []), index]);
    });

    hasCollisions = false;
    groups.forEach((indexes) => {
      if (indexes.length < 2) return;
      const canExpand = indexes.some((index) => lengths[index] < words[index].length);
      if (!canExpand) return;
      hasCollisions = true;
      indexes.forEach((index) => {
        if (lengths[index] < words[index].length) lengths[index] += 1;
      });
    });
  }

  const occurrences = new Map();
  return sourceRows.map((row, index) => {
    const baseLabel = words[index].slice(0, lengths[index]).join(" ");
    const occurrence = (occurrences.get(baseLabel) ?? 0) + 1;
    occurrences.set(baseLabel, occurrence);
    return {
      ...row,
      fullName: row.name,
      name: occurrence === 1 ? baseLabel : `${baseLabel} ${occurrence}`,
    };
  });
};

const topProductsWithOthers = (rows, metric = "premium") => {
  const top = rows.slice(0, 9);
  const rest = rows.slice(9);
  return rest.length
    ? [
        ...top,
        {
          id: "others",
          name: "Others",
          isDrillable: false,
          policies: rest.reduce((sum, row) => sum + row.policies, 0),
          premium: rest.reduce((sum, row) => sum + row.premium, 0),
          commission: rest.reduce((sum, row) => sum + (row.commission ?? 0), 0),
        },
      ]
    : top;
};

const topRankingsWithOthers = (rows, metric = "premium") => {
  const top = rows.slice(0, 8);
  const rest = rows.slice(8);
  return rest.length
    ? [
        ...top,
        {
          id: "others",
          name: "Others",
          isDrillable: false,
          policies: rest.reduce((sum, row) => sum + row.policies, 0),
          premium: rest.reduce((sum, row) => sum + row.premium, 0),
          commission: rest.reduce((sum, row) => sum + (row.commission ?? 0), 0),
        },
      ]
    : top;
};

function ChartCard({ title, children, className = "" }) {
  return (
    <section className={`card dashboard-card p-4 min-w-0 ${className}`}>
      <div className="flex items-center justify-between gap-3 mb-3">
        {title}
      </div>
      {children}
    </section>
  );
}

function PeriodSelect({ value, onChange, years }) {
  const selectableYears = years?.length
    ? [...new Set([currentFinancialYear(), ...years])]
    : fallbackFinancialYears();
  const options = selectableYears.map((year) =>
    typeof year === "number"
      ? { value: String(year), label: `${year}-${year + 1}` }
      : year,
  );
  return (
    <select
      className="dashboard-period-select input-field w-32 text-xs"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      aria-label="Financial year"
    >
      {options.map((year) => (
        <option key={year.value} value={year.value}>
          {year.label}
        </option>
      ))}
    </select>
  );
}

function EmptyChart() {
  return (
    <div className="dashboard-muted h-56 grid place-items-center text-sm text-gray-500">
      No policy data for this period
    </div>
  );
}

function PremiumTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  const heading =
    payload[0]?.payload?.fullName ?? payload[0]?.payload?.name ?? label;
  return (
    <div className="dashboard-tooltip bg-white border border-gray-200 shadow-sm rounded px-3 py-2 text-xs">
      <p className="font-semibold mb-1">{heading}</p>
      {payload.map((item) => (
        <p key={item.name}>
          {item.name}:{" "}
          {item.name === "Policies" ? item.value : formatCurrency(item.value)}
        </p>
      ))}
    </div>
  );
}

function ProductLegend({ rows }) {
  return (
    <div className="dashboard-product-legend grid grid-cols-2 gap-x-3 gap-y-1 mt-1 text-[11px]">
      {rows.map((row, index) => (
        <span
          key={row.id ?? row.name}
          title={row.name}
          className="flex min-w-0 items-center gap-1 text-gray-600"
        >
          <i
            className="h-2.5 w-2.5 rounded-sm shrink-0"
            style={{ backgroundColor: COLORS[index % COLORS.length] }}
          />
          <span className="truncate">{row.name}</span>
        </span>
      ))}
    </div>
  );
}

function Ranking({ rows, onSelect, metric = "premium" }) {
  if (!rows.length) return <EmptyChart />;
  const rankedRows = topRankingsWithOthers(rows, metric);
  const maximum = Math.max(...rankedRows.map((row) => row[metric] ?? 0), 1);
  return (
    <div className="space-y-2">
      {rankedRows.map((row) => (
        <button
          type="button"
          key={row.id ?? row.name}
          disabled={!row.isDrillable}
          onClick={() => row.isDrillable && onSelect(row)}
          className="dashboard-ranking-row w-full text-left group disabled:cursor-default disabled:opacity-70"
        >
          <div className="flex justify-between gap-3 text-xs mb-1">
            <span className="dashboard-ranking-name truncate text-gray-700">
              {row.name}
            </span>
            <span className="dashboard-ranking-value font-medium text-gray-900 whitespace-nowrap">
              {formatCompactCurrency(row[metric])}
            </span>
          </div>
          <div className="dashboard-ranking-track h-2 bg-gray-100 rounded overflow-hidden">
            <div
              className={`h-full rounded ${row.isDrillable ? "bg-teal-700 group-hover:bg-teal-600" : "bg-slate-400"}`}
              style={{ width: `${((row[metric] ?? 0) / maximum) * 100}%` }}
            />
          </div>
        </button>
      ))}
    </div>
  );
}

function RecentPolicies({ rows, onSelect }) {
  if (!rows.length)
    return (
      <div className="h-56 grid place-items-center text-sm text-gray-500">
        No recent policies
      </div>
    );
  return (
    <div className="dashboard-recent-list divide-y divide-gray-100">
      {rows.map((row) => (
        <button
          type="button"
          key={row._id}
          onClick={() => onSelect(row)}
          className="dashboard-recent-row w-full py-2 text-left grid grid-cols-[1fr_auto] gap-3"
        >
          <span className="min-w-0">
            <span className="dashboard-recent-client block text-sm font-medium truncate">
              {row.clientName}
            </span>
            <span className="dashboard-recent-meta block text-xs text-gray-500 truncate">
              {row.policyNo} - {row.insurer} - {formatDate(row.policyDate)}
            </span>
          </span>
          <span className="dashboard-recent-premium text-sm font-semibold whitespace-nowrap">
            {formatCurrency(row.premium)}
          </span>
        </button>
      ))}
    </div>
  );
}

function MetricToggle({ value, onChange, labels = { premium: "Premium", commission: "Commission" } }) {
  const selectMetric = (event, key) => {
    // These controls sit inside chart cards, some of which contain clickable
    // Recharts elements. Keep the metric selection from being interpreted as
    // a chart click or a form submission.
    event.preventDefault();
    event.stopPropagation();
    onChange(key);
  };

  return (
    <div className="dashboard-metric-toggle" role="tablist" aria-label="Metric">
      {Object.entries(labels).map(([key, label]) => (
        <button
          key={key}
          type="button"
          role="tab"
          aria-selected={value === key}
          data-metric={key}
          className={value === key ? "active" : ""}
          onClick={(event) => selectMetric(event, key)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

function RecentCommissionEntries({ rows, onSelect }) {
  if (!rows.length)
    return (
      <div className="h-56 grid place-items-center text-sm text-gray-500">
        No recent commission activity
      </div>
    );
  return (
    <div className="dashboard-recent-list divide-y divide-gray-100">
      {rows.map((row) => (
        <button
          type="button"
          key={`${row._id}-${row.activityDate}`}
          onClick={() => onSelect(row)}
          className="dashboard-recent-row w-full py-2 text-left grid grid-cols-[1fr_auto] gap-3"
        >
          <span className="min-w-0">
            <span className="dashboard-recent-client block text-sm font-medium truncate">
              {row.clientName}
            </span>
            <span className="dashboard-recent-meta block text-xs text-gray-500 truncate">
              {row.policyNo} - {row.insurer} - {row.status} - {formatDate(row.activityDate)}
            </span>
          </span>
          <span className="dashboard-recent-premium text-sm font-semibold whitespace-nowrap">
            {formatCurrency(row.commission)}
          </span>
        </button>
      ))}
    </div>
  );
}

// Every panel owns its period and request. Adjusting one component therefore
// never alters the numbers or date range shown by another component.
function DashboardPanel({
  heading,
  section,
  periodKey,
  years,
  className,
  children,
  onDrillDown,
}) {
  const [period, setPeriod] = useDashboardPeriod(periodKey);
  const dashboardKind = useDashboardKind();
  const { data: panelUser } = useMe();
  const isLifePanel = isLifeDepartmentScope(panelUser?.departments);
  const params = useMemo(() => nonEmptyParams({
    ...periodParams(period),
    ...((dashboardKind || isLifePanel) && { kind: dashboardKind || "li" }),
  }), [period, dashboardKind, isLifePanel]);
  const sectionQuery = useDashboard(
    { ...params, section },
  );
  const data = sectionQuery.data;
  const isLoading = sectionQuery.isLoading;
  const isError = sectionQuery.isError;
  const retry = sectionQuery.refetch;
  const title = (
    <>
      <h2 className="dashboard-heading text-sm font-semibold text-gray-800">
        {heading}
      </h2>
      <PeriodSelect value={period} onChange={setPeriod} years={years} />
    </>
  );
  /*
  const body = isLoading ? <div className="dashboard-muted h-56 grid place-items-center text-sm text-gray-500">Loading…</div> : isError ? <div className="h-56 grid place-items-center text-sm text-red-500">Could not load this panel. Please retry.</div> : children({ data, drillDown: (extra = {}) => onDrillDown(params, extra) });
  */
  const body = isLoading ? (
    <div className="dashboard-muted h-56 grid place-items-center text-sm text-gray-500">
      Loading&hellip;
    </div>
  ) : isError ? (
    <div className="h-56 grid place-items-center content-center gap-3 text-sm text-red-500">
      <p>Could not load this panel.</p>
      <button type="button" className="btn-secondary" onClick={() => retry?.()}>
        Try again
      </button>
    </div>
  ) : (
    children({ data, drillDown: (extra = {}) => onDrillDown(params, extra) })
  );
  return (
    <ChartCard title={title} className={className}>
      {body}
    </ChartCard>
  );
}

function Overview({
  onDrillDown,
  years,
  isLifeUser = false,
  commissionFirst = false,
  commissionEmployee = false,
}) {
  const [period, setPeriod] = useDashboardPeriod("overview");
  const dashboardKind = useDashboardKind();
  const params = useMemo(
    () => nonEmptyParams({
      ...periodParams(period),
      ...((dashboardKind || isLifeUser) && { kind: dashboardKind || "li" }),
    }),
    [period, dashboardKind, isLifeUser],
  );
  const overviewQuery = useDashboard(
    { ...params, section: "overview" },
  );
  const data = overviewQuery.data;
  const isLoading = overviewQuery.isLoading;
  const isError = overviewQuery.isError;
  const retry = overviewQuery.refetch;
  const kpis = data?.kpis;
  const premiumCards = [
    {
      label: "Policies / NOP",
      value: kpis?.policies ?? 0,
      Icon: IconFileCertificate,
      tone: "bg-blue-100 text-blue-700",
    },
    {
      label: "Total Premium",
      value: formatCurrency(kpis?.premium),
      Icon: IconCurrencyRupee,
      tone: "bg-emerald-100 text-emerald-700",
    },
    {
      label: "Net Premium",
      value: formatCurrency(kpis?.netPremium),
      Icon: IconCurrencyRupee,
      tone: "bg-violet-100 text-violet-700",
    },
  ];
  const commissionEmployeeCards = [
    {
      label: "Total Commission",
      value: formatCurrency(kpis?.commission),
      Icon: IconChartBar,
      tone: "bg-amber-100 text-amber-700",
    },
    {
      label: "Received Commission",
      value: formatCurrency(kpis?.receivedCommission),
      Icon: IconCurrencyRupee,
      tone: "bg-emerald-100 text-emerald-700",
    },
    {
      label: "Pending Commission",
      value: formatCurrency(kpis?.pendingCommission),
      Icon: IconCurrencyRupee,
      tone: "bg-violet-100 text-violet-700",
    },
    {
      label: "Commission Entries",
      value: kpis?.commissionEntries ?? 0,
      Icon: IconFileCertificate,
      tone: "bg-blue-100 text-blue-700",
    },
  ];
  const commissionCard = data?.permissions?.commission
    ? {
        label: "Total Commission",
        value: formatCurrency(kpis?.commission),
        Icon: IconChartBar,
        tone: "bg-amber-100 text-amber-700",
      }
    : null;
  const cards = commissionEmployee
    ? commissionEmployeeCards
    : commissionFirst && commissionCard
    ? [commissionCard, ...premiumCards]
    : [...premiumCards, ...(commissionCard ? [commissionCard] : [])];
  return (
    <section className="dashboard-overview space-y-3">
      <div className="flex justify-end">
        <PeriodSelect value={period} onChange={setPeriod} years={years} />
      </div>
      {isError ? (
        <div className="card p-4 flex flex-wrap items-center justify-between gap-3 text-sm text-red-500">
          <p>Dashboard overview could not be loaded.</p>
          <button type="button" className="btn-secondary" onClick={() => retry?.()}>
            Try again
          </button>
        </div>
      ) : (
        <div className="dashboard-grid-4">
          {cards.map(({ label, value, Icon, tone }) => (
            <button
              key={label}
              type="button"
              onClick={() => onDrillDown(params)}
              className="dashboard-kpi-card card p-4 flex text-left items-center gap-3"
            >
              <span className={`stat-icon-box ${tone}`}>
                <Icon stroke={1.8} />
              </span>
              <span className="min-w-0">
                <span className="dashboard-kpi-label block text-xs font-medium text-gray-500 uppercase tracking-wide leading-tight">
                  {label}
                </span>
                <span className="dashboard-kpi-value text-xl font-bold text-gray-900">
                  {isLoading ? "-" : value}
                </span>
              </span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

export default function HomePage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { data: user } = useMe();
  const isCommissionEmployee = user?.role === ROLES.EMP_COMMISSION;
  const dashboardKind = useDashboardKind();
  const isLifeUser = isLifeDepartmentScope(user?.departments) || dashboardKind === "li";
  const isManagementUser = [ROLES.SUPERADMIN, ROLES.ADMIN, ROLES.HOD].includes(
    user?.role,
  );
  const canSeeCommission = canViewCommission(user);
  const [chartMetrics, setChartMetrics] = useState({ products: "premium", companies: "premium", sources: "premium", offices: "premium", businessTypes: "premium" });
  const [recentMetric, setRecentMetric] = useState("premium");
  const setChartMetric = (chart, metric) =>
    setChartMetrics((current) => ({ ...current, [chart]: metric }));
  const yearsQuery = useDashboard({
    section: "years",
    ...((dashboardKind || isLifeUser) && { kind: dashboardKind || "li" }),
  });
  const years = yearsQuery.data?.years ?? [];
  const drillDown = (params, extra = {}) =>
    navigate(
      `/transactions?${new URLSearchParams({
        ...params,
        ...(dashboardKind && { kind: dashboardKind }),
        ...extra,
      }).toString()}`,
    );
  const multiDepartmentOptions = (user?.departments ?? []).filter((department) =>
    ["gi", "li"].includes(String(department.code ?? "").toLowerCase()),
  );
  const setDashboardKind = (value) => {
    const next = new URLSearchParams(searchParams);
    if (value) next.set(dashboardKindParam, value);
    else next.delete(dashboardKindParam);
    setSearchParams(next, { replace: true });
  };
  const commissionDashboards = canSeeCommission ? (
    <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
      <DashboardPanel heading="Received vs Pending Commission" section="commission-status" periodKey="commission-status" years={years} onDrillDown={drillDown}>
        {({ data }) => <Ranking rows={data?.commissionStatus ?? []} onSelect={() => {}} />}
      </DashboardPanel>
      {!isLifeUser && <DashboardPanel heading="OD vs TP Commission" section="od-tp-commission" periodKey="od-tp-commission" years={years} onDrillDown={drillDown}>
        {({ data }) => <Ranking rows={data?.odTpCommission ?? []} onSelect={() => {}} />}
      </DashboardPanel>}
    </div>
  ) : null;

  return (
    <div className={`space-y-4 ${isCommissionEmployee ? "dashboard-commission-view" : ""}`}>
      {multiDepartmentOptions.length > 1 && (
        <div className="flex justify-end">
          <label className="flex items-center gap-2 text-sm font-medium text-gray-600">
            Dashboard type
            <select
              className="input-field w-48"
              value={dashboardKind}
              onChange={(event) => setDashboardKind(event.target.value)}
              aria-label="Dashboard insurance type"
            >
              <option value="">All assigned departments</option>
              {multiDepartmentOptions.map((department) => (
                <option key={department._id} value={String(department.code).toLowerCase()}>
                  {department.name || department.code}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      <Overview isLifeUser={isLifeUser} commissionFirst={isCommissionEmployee} commissionEmployee={isCommissionEmployee} onDrillDown={drillDown} years={years} />
      {commissionDashboards}
      <div className="dashboard-grid-trend-company">
        <DashboardPanel
          heading={isCommissionEmployee ? "Monthly Commission" : canSeeCommission && isManagementUser ? "Monthly Premium vs Commission" : "Monthly Premium Collection"}
          section="monthly"
          periodKey="monthly"
          years={years}
          onDrillDown={drillDown}
        >
          {({ data }) => {
            const rows =
              data?.monthly.map((row) => ({
                ...row,
                label: monthLabel(row.month),
              })) ?? [];
            return rows.length ? (
              <ResponsiveContainer width="100%" height={250}>
                <BarChart data={rows}>
                  <XAxis dataKey="label" tick={{ fontSize: 12 }} />
                  <YAxis
                    tickFormatter={formatCompactCurrency}
                    width={72}
                    tick={{ fontSize: 11 }}
                  />
                  <Tooltip content={<PremiumTooltip />} cursor={false} />
                  {!isCommissionEmployee && canSeeCommission && isManagementUser && <Legend verticalAlign="top" align="right" iconType="square" wrapperStyle={{ fontSize: 12 }} />}
                  <Bar
                    dataKey={isCommissionEmployee ? "commission" : "premium"}
                    name={isCommissionEmployee ? "Commission" : "Premium"}
                    fill="#0f6b8d"
                    radius={[4, 4, 0, 0]}
                    activeBar={false}
                  >
                    {rows.map((row, index) => (
                      <Cell
                        key={row.month}
                        fill={MONTHLY_COLORS[index % MONTHLY_COLORS.length]}
                      />
                    ))}
                  </Bar>
                  {!isCommissionEmployee && canSeeCommission && isManagementUser && <Bar dataKey="receivedCommission" name="Commission Received" fill="#c38a29" radius={[4, 4, 0, 0]} activeBar={false} />}
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <EmptyChart />
            );
          }}
        </DashboardPanel>
        <DashboardPanel
          heading={isCommissionEmployee ? "Product Type-wise Commission" : isLifeUser ? "Types of Policies" : "Product Type-wise Analysis"}
          section="products"
          periodKey="products"
          years={years}
          onDrillDown={drillDown}
        >
          {({ data, drillDown: open }) => {
            const metric = isCommissionEmployee ? "commission" : canSeeCommission ? chartMetrics.products : "premium";
            const rows = topProductsWithOthers(data?.productTypes ?? [], metric);
            return rows.length ? (
              <>
                {canSeeCommission && isManagementUser && <MetricToggle value={chartMetrics.products} onChange={(value) => setChartMetric("products", value)} />}
                <ResponsiveContainer width="100%" height={185}>
                  <PieChart>
                    <Pie
                      data={rows}
                      dataKey={metric}
                      nameKey="name"
                      innerRadius={48}
                      outerRadius={76}
                      paddingAngle={2}
                      onClick={(event) => {
                        const row = event.payload ?? event;
                        if (row.isDrillable) open({ productType: row.id });
                      }}
                    >
                      {rows.map((row, index) => (
                        <Cell
                          key={row.id ?? row.name}
                          fill={COLORS[index % COLORS.length]}
                          cursor={row.isDrillable ? "pointer" : "default"}
                        />
                      ))}
                    </Pie>
                    <Tooltip content={<PremiumTooltip />} />
                  </PieChart>
                </ResponsiveContainer>
                <ProductLegend rows={rows} />
              </>
            ) : (
              <EmptyChart />
            );
          }}
        </DashboardPanel>
      </div>
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <DashboardPanel
          heading={
            isCommissionEmployee
              ? "Insurer Wise Commission"
              : canSeeCommission && isManagementUser
                ? "Insurer-wise Premium vs Commission"
                : "Insurer-wise Premium"
          }
          section="companies"
          periodKey="companies"
          years={years}
          className="xl:col-span-2"
          onDrillDown={drillDown}
        >
          {({ data, drillDown: open }) => {
            const rows = companyChartRows(data?.insurers ?? []);
            // A fixed 300px height makes a single insurer category look like
            // an oversized block. Scale the chart to the number of categories
            // while keeping enough room for the axis and legend.
            const chartHeight = Math.min(300, Math.max(180, rows.length * 42 + 55));
            const showCommission = isCommissionEmployee || Boolean(
              canSeeCommission && isManagementUser && data?.permissions?.companyCommission,
            );
            const metric = isCommissionEmployee ? "commission" : canSeeCommission ? chartMetrics.companies : "premium";
            const openCompany = (event) => {
              const row = event?.payload ?? event;
              if (row?.isDrillable) open({ insurer: row.id });
            };
            return rows.length ? (
              <>
              {showCommission && canSeeCommission && !isCommissionEmployee && <MetricToggle value={chartMetrics.companies} onChange={(value) => setChartMetric("companies", value)} />}
              <div className="dashboard-insurer-chart-plot">
                <ResponsiveContainer width="100%" height={chartHeight}>
                  <BarChart
                    data={rows}
                    layout="vertical"
                    margin={{ top: 4, right: 6, bottom: 4, left: 0 }}
                  >
                    <XAxis type="number" tickFormatter={formatCompactCurrency} />
                    <YAxis
                      type="category"
                      dataKey="name"
                      width={88}
                      tickMargin={3}
                      tick={{ fontSize: 11 }}
                    />
                    <Tooltip content={<PremiumTooltip />} cursor={false} />
                    {showCommission && (
                      <Legend
                        verticalAlign="top"
                        align="right"
                        iconType="square"
                        wrapperStyle={{ fontSize: 12 }}
                      />
                    )}
                    <Bar
                      dataKey={metric}
                      name={metric === "commission" ? "Commission" : "Premium"}
                      fill={isCommissionEmployee ? "#c38a29" : "#6c5aa8"}
                      barSize={28}
                      radius={[0, 4, 4, 0]}
                      activeBar={false}
                      cursor="pointer"
                      onClick={openCompany}
                    />
                    {showCommission && !isCommissionEmployee && chartMetrics.companies === "both" && (
                      <Bar
                        dataKey="commission"
                        name="Commission"
                        fill="#c38a29"
                        barSize={28}
                        radius={[0, 4, 4, 0]}
                        activeBar={false}
                        cursor="pointer"
                        onClick={openCompany}
                      />
                    )}
                  </BarChart>
                </ResponsiveContainer>
              </div>
              </>
            ) : (
              <EmptyChart />
            );
          }}
        </DashboardPanel>
        <div className="space-y-4">
          <DashboardPanel
            heading={
              isCommissionEmployee || (canSeeCommission && chartMetrics.sources === "commission")
                ? "Sources by Commission"
                : "Sources by Premium"
            }
            section="sources"
            periodKey="sources"
            years={years}
            onDrillDown={drillDown}
          >
            {({ data, drillDown: open }) => <><>{canSeeCommission && isManagementUser && <MetricToggle value={chartMetrics.sources} onChange={(value) => setChartMetric("sources", value)} />}</><Ranking rows={data?.sources ?? []} metric={isCommissionEmployee ? "commission" : canSeeCommission ? chartMetrics.sources : "premium"} onSelect={(row) => open({ source: row.id })} /></>}
          </DashboardPanel>
          <DashboardPanel
            heading={
              isCommissionEmployee || (canSeeCommission && chartMetrics.offices === "commission")
                ? "Offices by Commission"
                : "Offices by Premium"
            }
            section="offices"
            periodKey="offices"
            years={years}
            onDrillDown={drillDown}
          >
            {({ data, drillDown: open }) => <><>{canSeeCommission && isManagementUser && <MetricToggle value={chartMetrics.offices} onChange={(value) => setChartMetric("offices", value)} />}</><Ranking rows={data?.offices ?? []} metric={isCommissionEmployee ? "commission" : canSeeCommission ? chartMetrics.offices : "premium"} onSelect={(row) => open({ branch: row.id })} /></>}
          </DashboardPanel>
        </div>
      </div>
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <DashboardPanel
          heading={
            isCommissionEmployee || (canSeeCommission && chartMetrics.businessTypes === "commission")
              ? "Business Type by Commission"
              : "Business Type by Premium"
          }
          section="business-types"
          periodKey="business-types"
          years={years}
          onDrillDown={drillDown}
        >
            {({ data, drillDown: open }) => <><>{canSeeCommission && isManagementUser && <MetricToggle value={chartMetrics.businessTypes} onChange={(value) => setChartMetric("businessTypes", value)} />}</><Ranking rows={data?.businessTypes ?? []} metric={isCommissionEmployee ? "commission" : canSeeCommission ? chartMetrics.businessTypes : "premium"} onSelect={(row) => open({ businessType: row.id })} /></>}
        </DashboardPanel>
        <DashboardPanel
          heading={isCommissionEmployee ? "Recent Commission Entries / Received" : "Recent Policies"}
          section="recent"
          periodKey="recent"
          years={years}
          onDrillDown={drillDown}
        >
          {({ data }) => (
            (isCommissionEmployee || (canSeeCommission && isManagementUser && recentMetric === "commission")) ? (
              <>
              {!isCommissionEmployee && <MetricToggle value={recentMetric} onChange={setRecentMetric} />}
              <RecentCommissionEntries
                rows={data?.recentCommissionEntries ?? []}
                onSelect={(row) => navigate(`${ROUTES.TRANSACTIONS}/${row._id}`)}
              />
              </>
            ) : (
              <>
              {canSeeCommission && isManagementUser && <MetricToggle value={recentMetric} onChange={setRecentMetric} />}
              <RecentPolicies
                rows={data?.recentPolicies ?? []}
                onSelect={(row) => navigate(`${ROUTES.TRANSACTIONS}/${row._id}`)}
              />
              </>
            ))}
        </DashboardPanel>
      </div>
    </div>
  );
}
