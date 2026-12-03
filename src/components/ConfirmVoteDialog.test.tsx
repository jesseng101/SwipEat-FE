import { StrictMode } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { mockNativeDialog } from '../test/native-dialog';
import { ConfirmVoteDialog } from './ConfirmVoteDialog';

mockNativeDialog();
function setup(disabled = false) {
  const onCancel = vi.fn(),
    onConfirm = vi.fn();
  const view = render(
    <StrictMode>
      <ConfirmVoteDialog
        liked={0}
        passed={12}
        superLikeName={null}
        disabled={disabled}
        onCancel={onCancel}
        onConfirm={onConfirm}
      />
    </StrictMode>,
  );
  return { ...view, onCancel, onConfirm };
}
describe('WF-05 final confirmation', () => {
  it('includes the selected Super Like by name in the irreversible summary', () => {
    render(
      <ConfirmVoteDialog
        liked={2}
        passed={10}
        superLikeName="Riverside Bistro"
        disabled={false}
        onCancel={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );
    expect(screen.getByText('Liked: 2 · Passed: 10')).toBeInTheDocument();
    expect(screen.getByText('Super Like: Riverside Bistro (optional)')).toBeInTheDocument();
    expect(
      screen.getByText('After confirmation, you cannot change your choices.'),
    ).toBeInTheDocument();
  });
  it('summarizes an all-Pass ballot and starts with safe Cancel focus', () => {
    const { onConfirm } = setup();
    expect(screen.getByRole('dialog', { name: 'Submit your final vote?' })).toBeInTheDocument();
    expect(screen.getByText('Liked: 0 · Passed: 12')).toBeInTheDocument();
    expect(screen.getByText('Super Like: None (optional)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
    expect(onConfirm).not.toHaveBeenCalled();
  });
  it('wraps focus in both directions and only explicit Confirm submits', () => {
    const { onCancel, onConfirm } = setup();
    const cancel = screen.getByRole('button', { name: 'Cancel' }),
      confirm = screen.getByRole('button', { name: 'Confirm Submit' });
    fireEvent.keyDown(cancel, { key: 'Tab', shiftKey: true });
    expect(confirm).toHaveFocus();
    fireEvent.keyDown(confirm, { key: 'Tab' });
    expect(cancel).toHaveFocus();
    fireEvent.click(confirm);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();
  });
  it('Cancel and native Escape cancel never confirm', () => {
    const { onCancel, onConfirm } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
    expect(onCancel).toHaveBeenCalledTimes(2);
    expect(onConfirm).not.toHaveBeenCalled();
  });
  it('blocks Confirm during recovery while allowing safe Cancel', () => {
    const { onConfirm, onCancel } = setup(true);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Submit' }));
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
  it('restores a connected enabled trigger when unmounted', () => {
    const trigger = document.createElement('button');
    document.body.append(trigger);
    trigger.focus();
    const view = setup();
    view.unmount();
    expect(trigger).toHaveFocus();
    trigger.remove();
  });
});
