import {
  bodyLines,
  cutAt,
  editPart,
  fromParts,
  mergeUp,
  moveStart,
  toParts,
  type PartEdit,
  type Segment,
} from '../src/pages/curation/split-draft';

const LINES = ['intro', '## Disks', 'four drives', 'old notes'];
const whole: Segment[] = [
  { start: 1, title: 'Nas', type: 'entity', tags: [], drop: false, text: null },
];
const ranges = (segs: Segment[]) => toParts(segs, 4).map((p) => [p.start, p.end]);
const two = cutAt(whole, 2, LINES);
const edit = (change: Partial<PartEdit>): PartEdit => ({
  title: 'Disks',
  type: 'concept',
  tags: [],
  drop: false,
  first: 2,
  last: 4,
  text: LINES.slice(1).join('\n'),
  ...change,
});

describe('split draft', () => {
  it('ignores trailing blank lines when numbering [unit]', () => {
    expect(bodyLines('a\nb\n\n')).toEqual(['a', 'b']);
  });

  it('names a new part after the line it is cut at [unit]', () => {
    expect(two[1]!.title).toBe('Disks');
    expect(ranges(two)).toEqual([
      [1, 1],
      [2, 4],
    ]);
  });

  it('never lets a boundary empty either side [unit]', () => {
    expect(ranges(moveStart(two, 1, 1, 4))[0]).toEqual([1, 1]);
    expect(ranges(moveStart(two, 1, 99, 4))[1]).toEqual([4, 4]);
  });

  it('gives merged lines back to the part above [unit]', () => {
    expect(ranges(mergeUp(two, 1))).toEqual([[1, 4]]);
  });

  it('locks the boundaries once text is edited [unit]', () => {
    const edited = editPart(two, 1, edit({ text: 'mine' }), LINES);
    expect(moveStart(edited, 1, 3, 4)).toBe(edited);
    expect(mergeUp(edited, 1)).toBe(edited);
    expect(toParts(edited, 4)[1]).toMatchObject({ text: 'mine' });
  });

  it('drops lines without losing their range [unit]', () => {
    const dropped = editPart(two, 1, edit({ drop: true }), LINES);
    expect(toParts(dropped, 4)[1]).toEqual({ start: 2, end: 4, drop: true });
    expect(ranges(fromParts(toParts(dropped, 4)))).toEqual(ranges(dropped));
  });
});
