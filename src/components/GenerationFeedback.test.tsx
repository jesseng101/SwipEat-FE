import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { GenerationFeedback } from './GenerationFeedback';

describe('GenerationFeedback failed', () => {
  it('shows the retryable generic failure by default', () => {
    render(<GenerationFeedback kind="failed" />);
    expect(
      screen.getByRole('heading', { name: 'Could not generate the deck' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Could not prepare the group’s places/)).toBeInTheDocument();
  });

  it('says the place data is missing, not that the criteria are wrong, for CATALOG_UNAVAILABLE', () => {
    render(<GenerationFeedback kind="failed" code="CATALOG_UNAVAILABLE" />);
    expect(
      screen.getByRole('heading', { name: 'Place data is not available' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/not a problem with your criteria/)).toBeInTheDocument();
    expect(screen.queryByText(/No places match/)).not.toBeInTheDocument();
  });
});
