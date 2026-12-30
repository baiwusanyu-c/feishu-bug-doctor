import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AcceptForm } from '../../src/client/components/AcceptForm';
import { SupplementForm } from '../../src/client/components/SupplementForm';

function selectRejected(): void {
  fireEvent.click(screen.getByRole('radio', { name: '验收不通过' }));
}

describe('feedback composer in the review forms', () => {
  it('lists a picked file, removes it, and allows submitting an attachment with no text', async () => {
    const onReject = vi.fn(async () => true);
    render(<AcceptForm onAccept={vi.fn(async () => true)} onReject={onReject} />);
    selectRejected();
    const file = new File(['png-bytes'], 'screenshot.png', { type: 'image/png' });
    fireEvent.change(screen.getByTestId('accept-attachment-input'), { target: { files: [file] } });
    const item = await screen.findByTestId('accept-attachment-item');
    expect(item).toHaveTextContent(/screenshot\.png|图片/);
    expect(screen.getByTestId('accept-submit')).not.toBeDisabled();

    fireEvent.click(within(item).getByRole('button', { name: /移除附件 screenshot\.png/ }));
    await waitFor(() => expect(screen.queryByTestId('accept-attachment-item')).not.toBeInTheDocument());
    expect(screen.getByTestId('accept-submit')).toBeDisabled();
  });

  it('adds files pasted into the textarea (clipboard screenshots)', async () => {
    render(<AcceptForm onAccept={vi.fn(async () => true)} onReject={vi.fn(async () => true)} />);
    selectRejected();
    const pasted = new File(['clipboard-image'], 'clipboard.png', { type: 'image/png' });
    fireEvent.paste(screen.getByTestId('accept-feedback'), {
      clipboardData: { files: [pasted], items: [], types: ['Files'] },
    });
    const item = await screen.findByTestId('accept-attachment-item');
    expect(item).toHaveAttribute('title', expect.stringContaining('clipboard.png'));
    expect(screen.getByTestId('accept-submit')).not.toBeDisabled();
  });

  it('refuses a ninth attachment with a visible error and keeps the first eight', async () => {
    render(<AcceptForm onAccept={vi.fn(async () => true)} onReject={vi.fn(async () => true)} />);
    selectRejected();
    const files = Array.from({ length: 8 }, (_, i) => new File([`f${i}`], `log-${i}.txt`, { type: 'text/plain' }));
    fireEvent.change(screen.getByTestId('accept-attachment-input'), { target: { files } });
    await waitFor(() => expect(screen.getAllByTestId('accept-attachment-item')).toHaveLength(8));
    expect(screen.getByTestId('accept-attach')).toBeDisabled();
    const extra = new File(['extra'], 'extra.txt', { type: 'text/plain' });
    fireEvent.paste(screen.getByTestId('accept-feedback'), {
      clipboardData: { files: [extra], items: [], types: ['Files'] },
    });
    expect(await screen.findByTestId('accept-attachment-error')).toHaveTextContent('最多添加 8 个附件');
    expect(screen.getAllByTestId('accept-attachment-item')).toHaveLength(8);
  });

  it('accepts files dropped onto the composer', async () => {
    render(<AcceptForm onAccept={vi.fn(async () => true)} onReject={vi.fn(async () => true)} />);
    selectRejected();
    const dropped = new File(['dropped-bytes'], 'dropped.txt', { type: 'text/plain' });
    fireEvent.drop(screen.getByTestId('accept-composer'), {
      dataTransfer: { files: [dropped], types: ['Files'] },
    });
    expect(await screen.findByTestId('accept-attachment-item')).toHaveTextContent('dropped.txt');
  });

  it('submits a supplement note with files, and allows an attachment-only supplement', async () => {
    const onRetry = vi.fn(async () => true);
    render(<SupplementForm onRetry={onRetry} />);
    const file = new File(['logs'], 'server.log', { type: 'text/plain' });
    fireEvent.change(screen.getByTestId('supplement-attachment-input'), { target: { files: [file] } });
    await screen.findByTestId('supplement-attachment-item');
    expect(screen.getByTestId('supplement-submit')).not.toBeDisabled();
    fireEvent.click(screen.getByTestId('supplement-submit'));
    await waitFor(() => expect(onRetry).toHaveBeenCalledWith('', [file]));
  });

  it('keeps Ctrl/Cmd+Enter wired to the same guarded submit path', async () => {
    const onRetry = vi.fn(async () => true);
    render(<SupplementForm onRetry={onRetry} initialNote="复现步骤" />);
    fireEvent.keyDown(screen.getByTestId('supplement-note'), { key: 'Enter', ctrlKey: true });
    await waitFor(() => expect(onRetry).toHaveBeenCalledWith('复现步骤', []));
  });
});
