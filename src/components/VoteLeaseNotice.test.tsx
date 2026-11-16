import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { VoteLeaseNotice } from './VoteLeaseNotice';

describe('VoteLeaseNotice', () => {
  it('explains the pause and offers an explicit Take Over', () => {
    const onTakeOver = vi.fn();
    render(<VoteLeaseNotice onTakeOver={onTakeOver} />);
    expect(screen.getByRole('alert')).toHaveTextContent('open in another tab');
    fireEvent.click(screen.getByRole('button', { name: 'Take over here' }));
    expect(onTakeOver).toHaveBeenCalledTimes(1);
  });
});
