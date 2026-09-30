import { Link } from 'react-router-dom';

import { PagePlaceholder } from '../components/PagePlaceholder';

export function HomePage() {
  return (
    <PagePlaceholder title="Home" wireframe="WF-01">
      <Link
        to="/create"
        className="rounded-xl bg-brand-500 px-4 py-3 text-center font-bold text-on-brand active:bg-brand-600"
      >
        Create room
      </Link>
    </PagePlaceholder>
  );
}
