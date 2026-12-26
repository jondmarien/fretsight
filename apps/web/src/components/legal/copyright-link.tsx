import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { configQuery } from "../../lib/api/queries.ts";

/** At the foot of every page of a public server. Nothing on somebody's own. */
export function CopyrightLink() {
  const { data: config } = useQuery(configQuery);
  if (!config?.copyrightContact) return null;
  return (
    <footer className="px-4 py-6 text-center text-sm">
      <Link to="/copyright" className="link" data-testid="copyright-link">
        Copyright and complaints
      </Link>
    </footer>
  );
}
