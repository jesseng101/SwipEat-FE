import { Link } from 'react-router-dom';

import { PagePlaceholder } from '../components/PagePlaceholder';

export function HomePage() {
  return (
    <PagePlaceholder title="Home" wireframe="WF-01">
      <Link
        to="/create"
        className="rounded-xl bg-brand-600 px-4 py-3 text-center font-medium text-white active:bg-brand-700"
      >
        Create room
      </Link>
    </PagePlaceholder>
  );
}
