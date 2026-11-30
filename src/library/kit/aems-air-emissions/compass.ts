export type PlumeIntensity = 'none' | 'trace' | 'low' | 'moderate' | 'high';

/** The word for each plume intensity that is drawn. */
export const PLUME_WORDS: Record<Exclude<PlumeIntensity, 'none'>, string> = { trace: 'Trace', low: 'Low', moderate: 'Moderate', high: 'High' };

const SECTORS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const;

/** The compass sector a bearing falls in: 251° is "W". */
export function compassSector(bearing: number): string {
  return SECTORS[Math.round((((bearing % 360) + 360) % 360) / 45) % 8];
}
