import { describe, expect, it } from 'vitest';
import { scrollTopForRow, visibleRange } from '../../src/client/components/TimeBucketSelect';

describe('TimeBucketSelect row windowing', () => {
  it('mounts only the rows around the viewport with an overscan margin', () => {
    expect(visibleRange(0, 288, 1000)).toEqual({ start: 0, end: 12 });
    expect(visibleRange(400, 288, 1000)).toEqual({ start: 6, end: 22 });
    expect(visibleRange(39_600, 288, 1000)).toEqual({ start: 986, end: 1000 });
    expect(visibleRange(0, 288, 3)).toEqual({ start: 0, end: 3 });
  });

  it('scrolls just enough to bring a highlighted row back into view', () => {
    expect(scrollTopForRow(0, 0, 288)).toBe(0);
    expect(scrollTopForRow(2, 0, 288)).toBe(0);
    expect(scrollTopForRow(9, 0, 288)).toBe(112);
    expect(scrollTopForRow(1, 400, 288)).toBe(40);
  });
});
