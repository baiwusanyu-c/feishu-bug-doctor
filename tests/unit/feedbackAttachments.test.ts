import { describe, expect, it } from 'vitest';
import {
  checkFeedbackFiles,
  fileToBase64,
  formatAttachmentSize,
  kindOf,
  MAX_FEEDBACK_FILE_BYTES,
  mediaTypeOf,
  serializeFeedbackFiles,
} from '../../src/client/lib/feedbackAttachments';

function fakeFile(name: string, size: number, type = ''): File {
  return { name, size, type } as unknown as File;
}

describe('feedback attachment helpers', () => {
  it('infers a media type and kind from MIME or extension', () => {
    expect(mediaTypeOf(fakeFile('a.PNG', 1, ''))).toBe('image/png');
    expect(kindOf(fakeFile('a.png', 1, ''))).toBe('image');
    expect(kindOf(fakeFile('notes.md', 1, ''))).toBe('file');
    expect(kindOf(fakeFile('scan.svg', 1, 'image/svg+xml'))).toBe('file');
    expect(kindOf(fakeFile('photo', 1, 'image/jpg'))).toBe('image');
  });

  it('formats sizes for the attachment cards', () => {
    expect(formatAttachmentSize(0)).toBe('0 B');
    expect(formatAttachmentSize(1024)).toBe('1.0 KB');
    expect(formatAttachmentSize(2.5 * 1024 * 1024)).toBe('2.5 MB');
  });

  it('accepts files up to the count and size limits, reporting the first refusal', () => {
    const eight = Array.from({ length: 8 }, (_, i) => fakeFile(`f${i}.log`, 10));
    expect(checkFeedbackFiles([], eight).accepted).toHaveLength(8);
    expect(checkFeedbackFiles([], [...eight, fakeFile('f8.log', 10)])).toMatchObject({
      error: { code: 'too_many', limit: 8 },
    });
    expect(checkFeedbackFiles([], [fakeFile('huge.zip', MAX_FEEDBACK_FILE_BYTES + 1)])).toMatchObject({
      error: { code: 'too_large', limitMb: 25 },
    });
    const threeLarge = [20, 20, 20].map((mb, i) => fakeFile(`large-${i}.zip`, mb * 1024 * 1024));
    expect(checkFeedbackFiles([], threeLarge)).toMatchObject({
      error: { code: 'total_too_large', limitMb: 50 },
    });
    expect(checkFeedbackFiles([], [fakeFile('empty.txt', 0)])).toMatchObject({
      error: { code: 'empty', name: 'empty.txt' },
    });
  });

  it('reads Files into base64 payloads for the Host', async () => {
    const file = new File(['hello 反馈'], 'note.txt', { type: 'text/plain' });
    expect(await fileToBase64(file)).toBe('aGVsbG8g5Y+N6aaI');
    expect(await serializeFeedbackFiles([file])).toEqual([
      {
        name: 'note.txt',
        mediaType: 'text/plain',
        kind: 'file',
        size: file.size,
        dataBase64: 'aGVsbG8g5Y+N6aaI',
      },
    ]);
  });

  it('serializes an image with its declared media type and refuses over-limit batches', async () => {
    const png = new File([new Uint8Array([137, 80, 78, 71])], 'shot.png', { type: 'image/png' });
    await expect(serializeFeedbackFiles([png])).resolves.toMatchObject([
      { name: 'shot.png', mediaType: 'image/png', kind: 'image' },
    ]);
    await expect(serializeFeedbackFiles([fakeFile('huge.zip', MAX_FEEDBACK_FILE_BYTES + 1)])).rejects.toThrow(
      '单个附件不能超过 25MB',
    );
  });
});
