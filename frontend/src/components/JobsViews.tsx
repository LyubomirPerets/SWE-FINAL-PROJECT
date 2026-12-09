import { NavLink } from 'react-router';

/**
 * Jobs and the week grid are one tab: the same visits as a list or laid out by technician and
 * day. This switch sits at the top of both so moving between them doesn't mean leaving "Jobs".
 */
export function JobsViews() {
  return (
    <nav className="view-switch" aria-label="Show jobs as">
      <NavLink to="/jobs" end>
        List
      </NavLink>
      <NavLink to="/schedule" end>
        Week
      </NavLink>
    </nav>
  );
}
