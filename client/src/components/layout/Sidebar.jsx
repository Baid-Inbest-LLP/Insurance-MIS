import { useEffect, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import inbestTextLogo from '../../assets/inbest_text_logo.png';
import inbestWhiteLogo from '../../assets/white_inbest_logo.png';
import { useMe } from '../../hooks/useAuth';
import { ROUTES } from '../../constants';
import { MASTER_VIEW_ROLES, ROLES, roleLabel } from '../../constants/roles';
import { canViewCommission } from '../../lib/commission';
import {
  ChevronRightIcon,
  ControlCenterIcon,
  DashboardIcon,
  ReportsIcon,
  SettingsIcon,
  TransactionsIcon,
} from '../icons/sidebarIcons';
import { IconUsers } from '@tabler/icons-react';

// Groups take `children` (rendered as a collapsible section).
const navItems = [
  { to: ROUTES.HOME, label: 'Dashboard', end: true, Icon: DashboardIcon },
  { to: ROUTES.TRANSACTIONS, label: 'Policies', Icon: TransactionsIcon, hiddenForRoles: [ROLES.EMP_COMMISSION] },
  { to: ROUTES.COMMISSION_ENTRIES, label: 'Commission Entry', Icon: TransactionsIcon, commissionOnly: true },
  { to: ROUTES.CUSTOMER_DATA, label: 'Customer Data', Icon: IconUsers },
  {
    label: 'Reports',
    basePath: ROUTES.REPORTS,
    Icon: ReportsIcon,
    children: [
      { to: ROUTES.REPORT_LOB_WISE, label: 'LOB Wise Report' },
      { to: ROUTES.REPORT_OFFICE_WISE, label: 'Office Wise Report' },
      { to: ROUTES.REPORT_AGENT_WISE, label: 'Agent Wise Report' },
      { to: ROUTES.REPORT_INSURER_WISE, label: 'Insurer Wise Report' },
      { to: ROUTES.REPORT_GROUP_WISE, label: 'Group Wise Report' },
      { to: ROUTES.REPORT_BQP_WISE, label: 'BQP Wise Report' },
      { to: ROUTES.REPORT_SOURCE_WISE, label: 'Source Wise Report' },
      { to: ROUTES.REPORT_COMMISSION, label: 'Commission Report', commissionOnly: true },
    ],
  },
  {
    to: ROUTES.CONTROL_CENTER_COMPANIES,
    basePath: ROUTES.CONTROL_CENTER,
    label: 'Control Center',
    Icon: ControlCenterIcon,
    roles: MASTER_VIEW_ROLES,
  },
  { to: ROUTES.SETTINGS, label: 'Settings', Icon: SettingsIcon },
];

const linkClass = (isOpen, isActive) =>
  `sidebar-nav-link flex min-w-0 items-center overflow-hidden rounded-lg text-md font-medium transition-colors ${
    isOpen ? 'gap-3 justify-start px-3 py-2' : 'justify-center px-2 py-2.5'
  } ${
    isActive
      ? 'sidebar-nav-link--active bg-white/75 text-[#0b2f81] shadow-sm'
      : 'sidebar-nav-link--inactive text-primary-100 hover:bg-white/70 hover:text-[#0b2f81]'
  }`;

const Sidebar = ({ isOpen = true }) => {
  const { data: user } = useMe();
  const location = useLocation();
  const navigate = useNavigate();
  const [reportsOpen, setReportsOpen] = useState(() => location.pathname.startsWith(ROUTES.REPORTS));

  // The sidebar stays mounted while routes change. Re-open Reports whenever navigation
  // lands on a report so programmatic navigation cannot leave the active item hidden.
  useEffect(() => {
    if (location.pathname.startsWith(ROUTES.REPORTS)) {
      setReportsOpen(true);
    }
  }, [location.pathname]);

  return (
    <aside
      data-open={isOpen}
      className={`flex-shrink-0 overflow-hidden bg-gradient-to-br from-[#0b2f81] via-[#1446a0] to-[#1d5fb3] text-white flex flex-col h-full transition-[width] duration-300 ease-in-out will-change-[width] ${
        isOpen ? 'w-64' : 'w-20'
      }`}
    >
      <div
        className={`flex flex-col items-center justify-center border-b border-primary-800 transition-all duration-200 ${
          isOpen ? 'px-3 py-2' : 'px-2 py-2'
        }`}
      >
        <div className="flex w-full min-w-0 items-center justify-center gap-4">
          <Link
            to={ROUTES.HOME}
            title="Go to Dashboard"
            aria-label="Go to Dashboard"
            className="inline-flex items-center justify-center rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
          >
            <img
              src={isOpen ? inbestTextLogo : inbestWhiteLogo}
              alt="inbest"
              className={`sidebar-brand-logo object-contain object-center transition-[height,width] duration-200 ${
                isOpen ? 'h-9 w-auto max-w-[9.5rem]' : 'h-9 w-auto max-w-[3.25rem]'
              }`}
              decoding="async"
            />
          </Link>
        </div>
      </div>

      <nav
        className={`flex-1 overflow-x-hidden overflow-y-auto py-4 space-y-1 ${
          isOpen ? 'px-3' : 'px-2'
        }`}
      >
        {navItems.map((item) => {
          if (item.roles && !item.roles.includes(user?.role)) return null;
          if (item.commissionOnly && !canViewCommission(user)) return null;
          if (item.hiddenForRoles?.includes(user?.role)) return null;
          const { Icon } = item;
          if (item.children) {
            const isGroupActive = location.pathname.startsWith(item.basePath);
            return (
              <div key={item.label}>
                <button
                  type="button"
                  title={!isOpen ? item.label : undefined}
                  onClick={() =>
                    isOpen ? setReportsOpen((prev) => !prev) : navigate(item.children[0].to)
                  }
                  className={`w-full ${linkClass(isOpen, isGroupActive)}`}
                >
                  <Icon className={`${isOpen ? 'w-5 h-5' : 'w-7 h-7'} flex-shrink-0`} />
                  {isOpen && (
                    <span className="flex-1 overflow-hidden text-left text-ellipsis whitespace-nowrap">
                      {item.label}
                    </span>
                  )}
                  {isOpen && (
                    <ChevronRightIcon
                      className={`w-4 h-4 flex-shrink-0 transition-transform duration-200 ${
                        reportsOpen ? 'rotate-90' : ''
                      }`}
                    />
                  )}
                </button>

                {isOpen && reportsOpen && (
                  <div className="mt-1 space-y-1 pl-4">
                    {item.children
                      .filter((child) => (!child.roles || child.roles.includes(user?.role)) && (!child.commissionOnly || canViewCommission(user)))
                      .map((child) => (
                        <NavLink
                          key={child.to}
                          to={child.to}
                          className={({ isActive }) =>
                            `sidebar-nav-link flex items-center gap-3 rounded-lg pl-4 pr-3 py-2 text-sm font-medium transition-colors ${
                              isActive
                                ? 'sidebar-nav-link--active bg-white/75 text-[#0b2f81] shadow-sm'
                                : 'sidebar-nav-link--inactive text-primary-100 hover:bg-white/70 hover:text-[#0b2f81]'
                            }`
                          }
                        >
                          <span className="h-1.5 w-1.5 flex-shrink-0 rounded-full bg-current" />
                          <span className="whitespace-nowrap">{child.label}</span>
                        </NavLink>
                      ))}
                  </div>
                )}
              </div>
            );
          }

          const resolvedItem = item;
          return (
            <NavLink
              key={resolvedItem.to}
              to={resolvedItem.to}
              end={resolvedItem.end}
              title={!isOpen ? resolvedItem.label : undefined}
              className={({ isActive }) => {
                const isItemActive = resolvedItem.basePath
                  ? location.pathname.startsWith(resolvedItem.basePath)
                  : isActive;
                return linkClass(isOpen, isItemActive);
              }}
            >
              <Icon className={`${isOpen ? 'w-5 h-5' : 'w-7 h-7'} flex-shrink-0`} />
              {isOpen && (
                <span className="overflow-hidden text-ellipsis whitespace-nowrap">
                  {resolvedItem.label}
                </span>
              )}
            </NavLink>
          );
        })}
      </nav>

      <div
        className={`py-4 border-t border-primary-800 transition-[padding] duration-300 ease-in-out ${isOpen ? 'px-4' : 'px-2'}`}
      >
        <div
          className={`flex items-center gap-3 ${isOpen ? '' : 'justify-center'}`}
          title={!isOpen ? user?.name : undefined}
        >
          <div className="sidebar-user-avatar text-lg font-semibold">
            {roleLabel(user?.role).charAt(0).toUpperCase()}
          </div>
          <div
            className={`min-w-0 overflow-hidden transition-all duration-300 ease-in-out ${
              isOpen ? 'w-full opacity-100' : 'w-0 opacity-0'
            }`}
          >
            <p className="text-md font-medium text-white truncate whitespace-nowrap">{user?.name}</p>
            <p className="sidebar-user-role text-sm truncate whitespace-nowrap">{roleLabel(user?.role)}</p>
          </div>
        </div>
      </div>
    </aside>
  );
};

export default Sidebar;
