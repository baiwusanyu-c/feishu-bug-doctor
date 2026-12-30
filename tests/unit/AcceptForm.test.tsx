import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  AcceptForm,
  acceptFormCanSubmit,
  acceptFormReducer,
  initialAcceptFormState,
} from '../../src/client/components/AcceptForm';

describe('acceptFormReducer', () => {
  it('starts unselected and disabled', () => {
    expect(initialAcceptFormState.choice).toBeNull();
    expect(acceptFormCanSubmit(initialAcceptFormState)).toBe(false);
  });

  it('accepted is submittable; rejected requires non-blank feedback', () => {
    const accepted = acceptFormReducer(initialAcceptFormState, { type: 'choose', choice: 'accepted' });
    expect(acceptFormCanSubmit(accepted)).toBe(true);
    const rejected = acceptFormReducer(initialAcceptFormState, { type: 'choose', choice: 'rejected' });
    expect(acceptFormCanSubmit(rejected)).toBe(false);
    const withBlank = acceptFormReducer(rejected, { type: 'feedback', value: '   ' });
    expect(acceptFormCanSubmit(withBlank)).toBe(false);
    const withFeedback = acceptFormReducer(withBlank, { type: 'feedback', value: '列头还是错位' });
    expect(acceptFormCanSubmit(withFeedback)).toBe(true);
    expect(acceptFormCanSubmit(acceptFormReducer(withFeedback, { type: 'submit' }))).toBe(false);
    expect(acceptFormCanSubmit(acceptFormReducer(withFeedback, { type: 'done' }))).toBe(true);
  });
});

describe('<AcceptForm />', () => {
  it('keeps one submit action and never fires onAccept before the button is pressed', async () => {
    const onAccept = vi.fn(async () => true);
    const onReject = vi.fn(async () => true);
    render(<AcceptForm onAccept={onAccept} onReject={onReject} />);
    const submit = screen.getByTestId('accept-submit');
    expect(submit).toBeDisabled();
    expect(onAccept).not.toHaveBeenCalled();
    expect(onReject).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('radio', { name: '验收通过' }));
    expect(submit).not.toBeDisabled();
    expect(onAccept).not.toHaveBeenCalled();
    fireEvent.click(submit);
    await waitFor(() => expect(onAccept).toHaveBeenCalledTimes(1));
    expect(onReject).not.toHaveBeenCalled();
  });

  it('expands the feedback box only after selecting rejection and keeps submit disabled until feedback is filled', async () => {
    const onAccept = vi.fn(async () => true);
    const onReject = vi.fn(async () => true);
    render(<AcceptForm onAccept={onAccept} onReject={onReject} />);
    expect(screen.queryByTestId('accept-feedback')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: '验收不通过' }));
    const submit = screen.getByTestId('accept-submit');
    expect(submit).toBeDisabled();
    const feedback = screen.getByTestId('accept-feedback');
    fireEvent.change(feedback, { target: { value: 'A4 打印右侧被裁掉 8px' } });
    expect(submit).not.toBeDisabled();
    fireEvent.click(submit);
    await waitFor(() => expect(onReject).toHaveBeenCalledWith('A4 打印右侧被裁掉 8px', []));
    expect(onAccept).not.toHaveBeenCalled();
  });

  it('allows rejection with an attachment and no text, and forwards the File to the callback', async () => {
    const onAccept = vi.fn(async () => true);
    const onReject = vi.fn(async () => true);
    render(<AcceptForm onAccept={onAccept} onReject={onReject} />);
    fireEvent.click(screen.getByRole('radio', { name: '验收不通过' }));
    const submit = screen.getByTestId('accept-submit');
    expect(submit).toBeDisabled();
    const file = new File(['screenshot-bytes'], '列头错位.png', { type: 'image/png' });
    fireEvent.change(screen.getByTestId('accept-attachment-input'), { target: { files: [file] } });
    expect(await screen.findByTestId('accept-attachment-item')).toBeInTheDocument();
    expect(submit).not.toBeDisabled();
    fireEvent.click(submit);
    await waitFor(() => expect(onReject).toHaveBeenCalledWith('', [file]));
    expect(onAccept).not.toHaveBeenCalled();
  });
});
