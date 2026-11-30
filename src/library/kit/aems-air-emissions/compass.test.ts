import { PLUME_WORDS, compassSector } from './compass';

describe(compassSector.name, () => {
  it('names the sector a bearing falls in', () => {
    expect(compassSector(0)).toBe('N');
    expect(compassSector(251)).toBe('W');
    expect(compassSector(135)).toBe('SE');
    expect(compassSector(22)).toBe('N');
    expect(compassSector(23)).toBe('NE');
  });

  it('wraps bearings outside one turn', () => {
    expect(compassSector(359)).toBe('N');
    expect(compassSector(-90)).toBe('W');
    expect(compassSector(450)).toBe('E');
  });

  it('has a word for every drawn plume intensity', () => {
    expect(Object.values(PLUME_WORDS)).toEqual(['Trace', 'Low', 'Moderate', 'High']);
  });
});
