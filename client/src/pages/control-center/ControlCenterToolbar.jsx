/**
 * Shared toolbar — title, optional filters, search and primary action in one card. The search box shows only
 * when `onSearchChange` is given. `actions` are extra buttons shown before the primary action.
 */
export default function ControlCenterToolbar({
  title,
  subtitle,
  search,
  onSearchChange,
  searchPlaceholder = 'Search...',
  filters = null,
  actions = null,
  actionLabel,
  onAction,
  showAction = false,
  actionDisabled = false,
}) {
  return (
    <div className="card p-4 mb-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          <h2 className="control-center-toolbar-title text-lg font-semibold text-gray-900">{title}</h2>
          {subtitle ? (
            <p className="control-center-toolbar-subtitle text-sm text-gray-500 mt-0.5">{subtitle}</p>
          ) : null}
        </div>

        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 w-full min-w-0 lg:w-auto">
          {filters}
          {onSearchChange && (
            <input
              className="input-field w-full sm:w-64"
              placeholder={searchPlaceholder}
              value={search}
              onChange={(e) => onSearchChange(e.target.value)}
            />
          )}
          {actions}
          {showAction && actionLabel && onAction ? (
            <button
              type="button"
              className="btn-primary whitespace-nowrap w-full sm:w-auto"
              onClick={onAction}
              disabled={actionDisabled}
            >
              {actionLabel}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
