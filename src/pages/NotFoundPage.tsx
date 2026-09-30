import { Link } from 'react-router-dom';

import { PagePlaceholder } from '../components/PagePlaceholder';

export function NotFoundPage() {
  return (
    <PagePlaceholder title="Page not found">
      <Link to="/" className="font-medium text-brand-800">
        Back to Home
      </Link>
    </PagePlaceholder>
  );
}
