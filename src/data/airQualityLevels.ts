export type AirQualityBandId =
  | 'good'
  | 'moderate'
  | 'sensitive'
  | 'unhealthy'
  | 'very-unhealthy'
  | 'hazardous';

export interface AirQualityLevelInfo {
  id: AirQualityBandId;
  rangeLabel: string;
  min: number;
  max: number | null;
  level: string;
  shortLabel: string;
  implications: string;
  cautionary: string;
}

export const AIR_QUALITY_LEVELS: AirQualityLevelInfo[] = [
  {
    id: 'good',
    rangeLabel: '0 – 50',
    min: 0,
    max: 50,
    level: 'Good',
    shortLabel: 'Good',
    implications:
      'Air quality is considered satisfactory, and air pollution poses little or no risk.',
    cautionary: 'None — comfortable conditions for all outdoor activities.',
  },
  {
    id: 'moderate',
    rangeLabel: '51 – 100',
    min: 51,
    max: 100,
    level: 'Moderate',
    shortLabel: 'Moderate',
    implications:
      'Air quality is acceptable; however, for some pollutants there may be a moderate health concern for a very small number of people who are unusually sensitive to air pollution.',
    cautionary:
      'Active children and adults, and people with respiratory disease, such as asthma, should limit prolonged outdoor exertion.',
  },
  {
    id: 'sensitive',
    rangeLabel: '101 – 150',
    min: 101,
    max: 150,
    level: 'Unhealthy for Sensitive Groups',
    shortLabel: 'Sensitive',
    implications:
      'Members of sensitive groups may experience health effects. The general public is not likely to be affected.',
    cautionary:
      'Active children and adults, and people with respiratory disease, such as asthma, should limit prolonged outdoor exertion.',
  },
  {
    id: 'unhealthy',
    rangeLabel: '151 – 200',
    min: 151,
    max: 200,
    level: 'Unhealthy',
    shortLabel: 'Unhealthy',
    implications:
      'Everyone may begin to experience health effects; members of sensitive groups may experience more serious health effects.',
    cautionary:
      'Active children and adults, and people with respiratory disease, such as asthma, should avoid prolonged outdoor exertion; everyone else, especially children, should limit prolonged outdoor exertion.',
  },
  {
    id: 'very-unhealthy',
    rangeLabel: '201 – 300',
    min: 201,
    max: 300,
    level: 'Very Unhealthy',
    shortLabel: 'Very Unhealthy',
    implications:
      'Health warnings of emergency conditions. The entire population is more likely to be affected.',
    cautionary:
      'Active children and adults, and people with respiratory disease, such as asthma, should avoid all outdoor exertion; everyone else, especially children, should limit outdoor exertion.',
  },
  {
    id: 'hazardous',
    rangeLabel: '301+',
    min: 301,
    max: null,
    level: 'Hazardous',
    shortLabel: 'Hazardous',
    implications:
      'Health alert: everyone may experience more serious health effects.',
    cautionary: 'Everyone should avoid all outdoor exertion.',
  },
];

export function getAirQualityLevel(aqi: number): AirQualityLevelInfo {
  const safeAqi = Number.isFinite(aqi) ? Math.max(0, Math.round(aqi)) : 0;
  return (
    AIR_QUALITY_LEVELS.find(
      (band) => safeAqi >= band.min && (band.max === null || safeAqi <= band.max)
    ) ?? AIR_QUALITY_LEVELS[AIR_QUALITY_LEVELS.length - 1]
  );
}

const POLLUTANT_LABELS: Record<string, string> = {
  pm25: 'PM2.5',
  pm2_5: 'PM2.5',
  pm10: 'PM10',
  o3: 'O₃ (Ozone)',
  no2: 'NO₂',
  so2: 'SO₂',
  co: 'CO',
};

export function formatPollutantCode(code: string | undefined): string | null {
  if (!code) {
    return null;
  }
  const normalized = code.trim().toLowerCase();
  return POLLUTANT_LABELS[normalized] ?? code.toUpperCase();
}
