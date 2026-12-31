import type { CountryCity, CountryPreset, ProfileCountry } from '../types';
import { mulberry32 } from '../services/fingerprintGenerator';

/**
 * GoLogin-style country presets: 57 countries whose timezone, locale
 * languages, Accept-Language header and city GPS coordinates can be
 * applied to a profile in one tap. Coordinates are jittered per profile
 * (±0.015°) when a profile country is built, so two profiles in the same
 * city do not share identical coordinates.
 */

type CityTuple = [name: string, lat: number, lon: number, accuracy: number];

function cities(tuples: CityTuple[]): CountryCity[] {
  return tuples.map(([name, lat, lon, accuracy]) => ({ name, lat, lon, accuracy }));
}

function preset(
  code: string,
  name: string,
  flag: string,
  timezone: string,
  timezoneOffset: number,
  languages: string[],
  acceptLanguage: string,
  cityTuples: CityTuple[],
): CountryPreset {
  return { code, name, flag, timezone, timezoneOffset, languages, acceptLanguage, cities: cities(cityTuples) };
}

export const COUNTRY_PRESETS: CountryPreset[] = [
  preset('US', 'United States', '🇺🇸', 'America/New_York', -300, ['en-US', 'en'], 'en-US,en;q=0.9', [
    ['New York', 40.7128, -74.006, 12000],
    ['Los Angeles', 34.0522, -118.2437, 15000],
    ['Chicago', 41.8781, -87.6298, 14000],
    ['Houston', 29.7604, -95.3698, 18000],
    ['Miami', 25.7617, -80.1918, 12000],
  ]),
  preset('GB', 'United Kingdom', '🇬🇧', 'Europe/London', 0, ['en-GB', 'en'], 'en-GB,en;q=0.9', [
    ['London', 51.5074, -0.1278, 8000],
    ['Manchester', 53.4808, -2.2426, 10000],
    ['Edinburgh', 55.9533, -3.1883, 10000],
  ]),
  preset('CA', 'Canada', '🇨🇦', 'America/Toronto', -300, ['en-CA', 'fr-CA', 'en'], 'en-CA,en;q=0.9,fr-CA;q=0.8', [
    ['Toronto', 43.6532, -79.3832, 12000],
    ['Vancouver', 49.2827, -123.1207, 13000],
    ['Montreal', 45.5019, -73.5674, 12000],
  ]),
  preset('DE', 'Germany', '🇩🇪', 'Europe/Berlin', 60, ['de-DE', 'de', 'en-US', 'en'], 'de-DE,de;q=0.9,en-US;q=0.8,en;q=0.7', [
    ['Berlin', 52.52, 13.405, 9000],
    ['Munich', 48.1351, 11.582, 11000],
    ['Hamburg', 53.5511, 9.9937, 11000],
  ]),
  preset('FR', 'France', '🇫🇷', 'Europe/Paris', 60, ['fr-FR', 'fr', 'en'], 'fr-FR,fr;q=0.9,en;q=0.8', [
    ['Paris', 48.8566, 2.3522, 8000],
    ['Lyon', 45.764, 4.8357, 11000],
    ['Marseille', 43.2965, 5.3698, 12000],
  ]),
  preset('NL', 'Netherlands', '🇳🇱', 'Europe/Amsterdam', 60, ['nl-NL', 'nl', 'en'], 'nl-NL,nl;q=0.9,en;q=0.8', [
    ['Amsterdam', 52.3676, 4.9041, 7000],
    ['Rotterdam', 51.9244, 4.4777, 10000],
  ]),
  preset('JP', 'Japan', '🇯🇵', 'Asia/Tokyo', 540, ['ja-JP', 'ja', 'en'], 'ja-JP,ja;q=0.9,en;q=0.8', [
    ['Tokyo', 35.6762, 139.6503, 9000],
    ['Osaka', 34.6937, 135.5023, 11000],
    ['Kyoto', 35.0116, 135.7681, 10000],
  ]),
  preset('SG', 'Singapore', '🇸🇬', 'Asia/Singapore', 480, ['en-SG', 'en', 'zh-SG'], 'en-SG,en;q=0.9,zh-SG;q=0.8', [
    ['Singapore', 1.3521, 103.8198, 9000],
    ['Jurong', 1.3321, 103.7436, 11000],
  ]),
  preset('AU', 'Australia', '🇦🇺', 'Australia/Sydney', 600, ['en-AU', 'en'], 'en-AU,en;q=0.9', [
    ['Sydney', -33.8688, 151.2093, 12000],
    ['Melbourne', -37.8136, 144.9631, 13000],
    ['Brisbane', -27.4698, 153.0251, 14000],
    ['Perth', -31.9505, 115.8605, 16000],
  ]),
  preset('BR', 'Brazil', '🇧🇷', 'America/Sao_Paulo', -180, ['pt-BR', 'pt', 'en'], 'pt-BR,pt;q=0.9,en;q=0.8', [
    ['Sao Paulo', -23.5505, -46.6333, 15000],
    ['Rio de Janeiro', -22.9068, -43.1729, 14000],
    ['Brasilia', -15.8267, -47.9218, 16000],
  ]),
  preset('IN', 'India', '🇮🇳', 'Asia/Kolkata', 330, ['en-IN', 'hi-IN', 'en'], 'en-IN,hi-IN;q=0.9,en;q=0.8', [
    ['Mumbai', 19.076, 72.8777, 13000],
    ['Delhi', 28.7041, 77.1025, 13000],
    ['Bengaluru', 12.9716, 77.5946, 14000],
  ]),
  preset('PH', 'Philippines', '🇵🇭', 'Asia/Manila', 480, ['en-PH', 'fil-PH', 'fil', 'en'], 'en-PH,en;q=0.9,fil;q=0.8', [
    ['Manila', 14.5995, 120.9842, 10000],
    ['Cebu City', 10.3157, 123.8854, 11000],
    ['Davao City', 7.1907, 125.4553, 13000],
    ['Quezon City', 14.676, 121.0437, 10000],
  ]),
  preset('AE', 'United Arab Emirates', '🇦🇪', 'Asia/Dubai', 240, ['en-AE', 'ar-AE', 'en', 'ar'], 'en-AE,ar-AE;q=0.9,en;q=0.8', [
    ['Dubai', 25.2048, 55.2708, 11000],
    ['Abu Dhabi', 24.4539, 54.3773, 12000],
  ]),
  preset('KR', 'South Korea', '🇰🇷', 'Asia/Seoul', 540, ['ko-KR', 'ko', 'en'], 'ko-KR,ko;q=0.9,en;q=0.8', [
    ['Seoul', 37.5665, 126.978, 9000],
    ['Busan', 35.1796, 129.0756, 11000],
  ]),
  preset('ES', 'Spain', '🇪🇸', 'Europe/Madrid', 60, ['es-ES', 'es', 'en'], 'es-ES,es;q=0.9,en;q=0.8', [
    ['Madrid', 40.4168, -3.7038, 10000],
    ['Barcelona', 41.3874, 2.1686, 9000],
    ['Valencia', 39.4699, -0.3763, 12000],
  ]),
  preset('IT', 'Italy', '🇮🇹', 'Europe/Rome', 60, ['it-IT', 'it', 'en'], 'it-IT,it;q=0.9,en;q=0.8', [
    ['Rome', 41.9028, 12.4964, 10000],
    ['Milan', 45.4642, 9.19, 9000],
    ['Naples', 40.8518, 14.2681, 12000],
  ]),
  preset('PT', 'Portugal', '🇵🇹', 'Europe/Lisbon', 0, ['pt-PT', 'pt', 'en'], 'pt-PT,pt;q=0.9,en;q=0.8', [
    ['Lisbon', 38.7223, -9.1393, 9000],
    ['Porto', 41.1579, -8.6291, 10000],
  ]),
  preset('PL', 'Poland', '🇵🇱', 'Europe/Warsaw', 60, ['pl-PL', 'pl', 'en'], 'pl-PL,pl;q=0.9,en;q=0.8', [
    ['Warsaw', 52.2297, 21.0122, 10000],
    ['Krakow', 50.0647, 19.945, 11000],
    ['Gdansk', 54.352, 18.6466, 12000],
  ]),
  preset('UA', 'Ukraine', '🇺🇦', 'Europe/Kyiv', 120, ['uk-UA', 'uk', 'en', 'ru'], 'uk-UA,uk;q=0.9,en;q=0.8', [
    ['Kyiv', 50.4501, 30.5234, 11000],
    ['Lviv', 49.8397, 24.0297, 12000],
    ['Odesa', 46.4825, 30.7233, 13000],
  ]),
  preset('SE', 'Sweden', '🇸🇪', 'Europe/Stockholm', 60, ['sv-SE', 'sv', 'en'], 'sv-SE,sv;q=0.9,en;q=0.8', [
    ['Stockholm', 59.3293, 18.0686, 10000],
    ['Gothenburg', 57.7089, 11.9746, 12000],
    ['Malmo', 55.6049, 13.0038, 12000],
  ]),
  preset('NO', 'Norway', '🇳🇴', 'Europe/Oslo', 60, ['nb-NO', 'no', 'en'], 'nb-NO,no;q=0.9,en;q=0.8', [
    ['Oslo', 59.9139, 10.7522, 10000],
    ['Bergen', 60.3913, 5.3221, 13000],
  ]),
  preset('DK', 'Denmark', '🇩🇰', 'Europe/Copenhagen', 60, ['da-DK', 'da', 'en'], 'da-DK,da;q=0.9,en;q=0.8', [
    ['Copenhagen', 55.6761, 12.5683, 9000],
    ['Aarhus', 56.1629, 10.2039, 12000],
  ]),
  preset('FI', 'Finland', '🇫🇮', 'Europe/Helsinki', 120, ['fi-FI', 'fi', 'sv', 'en'], 'fi-FI,fi;q=0.9,en;q=0.8', [
    ['Helsinki', 60.1699, 24.9384, 10000],
    ['Tampere', 61.4978, 23.761, 13000],
  ]),
  preset('IE', 'Ireland', '🇮🇪', 'Europe/Dublin', 0, ['en-IE', 'en'], 'en-IE,en;q=0.9', [
    ['Dublin', 53.3498, -6.2603, 9000],
    ['Cork', 51.8985, -8.4756, 12000],
  ]),
  preset('BE', 'Belgium', '🇧🇪', 'Europe/Brussels', 60, ['nl-BE', 'fr-BE', 'de', 'en'], 'nl-BE,fr-BE;q=0.9,en;q=0.8', [
    ['Brussels', 50.8503, 4.3517, 8000],
    ['Antwerp', 51.2194, 4.4025, 10000],
  ]),
  preset('CH', 'Switzerland', '🇨🇭', 'Europe/Zurich', 60, ['de-CH', 'fr-CH', 'it-CH', 'en'], 'de-CH,fr-CH;q=0.9,en;q=0.8', [
    ['Zurich', 47.3769, 8.5417, 9000],
    ['Geneva', 46.2044, 6.1432, 10000],
    ['Bern', 46.948, 7.4474, 11000],
  ]),
  preset('AT', 'Austria', '🇦🇹', 'Europe/Vienna', 60, ['de-AT', 'de', 'en'], 'de-AT,de;q=0.9,en;q=0.8', [
    ['Vienna', 48.2082, 16.3738, 9000],
    ['Salzburg', 47.8095, 13.055, 12000],
  ]),
  preset('CZ', 'Czechia', '🇨🇿', 'Europe/Prague', 60, ['cs-CZ', 'cs', 'en'], 'cs-CZ,cs;q=0.9,en;q=0.8', [
    ['Prague', 50.0755, 14.4378, 9000],
    ['Brno', 49.1951, 16.6068, 12000],
  ]),
  preset('HU', 'Hungary', '🇭🇺', 'Europe/Budapest', 60, ['hu-HU', 'hu', 'en'], 'hu-HU,hu;q=0.9,en;q=0.8', [
    ['Budapest', 47.4979, 19.0402, 10000],
    ['Debrecen', 47.5316, 21.6273, 14000],
  ]),
  preset('RO', 'Romania', '🇷🇴', 'Europe/Bucharest', 120, ['ro-RO', 'ro', 'en'], 'ro-RO,ro;q=0.9,en;q=0.8', [
    ['Bucharest', 44.4268, 26.1025, 11000],
    ['Cluj-Napoca', 46.7712, 23.6236, 13000],
  ]),
  preset('GR', 'Greece', '🇬🇷', 'Europe/Athens', 120, ['el-GR', 'el', 'en'], 'el-GR,el;q=0.9,en;q=0.8', [
    ['Athens', 37.9838, 23.7275, 11000],
    ['Thessaloniki', 40.6401, 22.9444, 13000],
  ]),
  preset('TR', 'Türkiye', '🇹🇷', 'Europe/Istanbul', 180, ['tr-TR', 'tr', 'en'], 'tr-TR,tr;q=0.9,en;q=0.8', [
    ['Istanbul', 41.0082, 28.9784, 14000],
    ['Ankara', 39.9334, 32.8597, 14000],
    ['Izmir', 38.4192, 27.1287, 15000],
  ]),
  preset('IL', 'Israel', '🇮🇱', 'Asia/Jerusalem', 120, ['he-IL', 'he', 'en', 'ar'], 'he-IL,he;q=0.9,en;q=0.8', [
    ['Tel Aviv', 32.0853, 34.7818, 9000],
    ['Jerusalem', 31.7683, 35.2137, 10000],
    ['Haifa', 32.794, 34.9896, 11000],
  ]),
  preset('SA', 'Saudi Arabia', '🇸🇦', 'Asia/Riyadh', 180, ['ar-SA', 'ar', 'en'], 'ar-SA,ar;q=0.9,en;q=0.8', [
    ['Riyadh', 24.7136, 46.6753, 15000],
    ['Jeddah', 21.4858, 39.1925, 15000],
    ['Dammam', 26.4207, 50.0888, 16000],
  ]),
  preset('QA', 'Qatar', '🇶🇦', 'Asia/Qatar', 180, ['ar-QA', 'ar', 'en'], 'ar-QA,ar;q=0.9,en;q=0.8', [
    ['Doha', 25.2854, 51.531, 11000],
    ['Lusail', 25.4198, 51.491, 12000],
  ]),
  preset('KW', 'Kuwait', '🇰🇼', 'Asia/Kuwait', 180, ['ar-KW', 'ar', 'en'], 'ar-KW,ar;q=0.9,en;q=0.8', [
    ['Kuwait City', 29.3759, 47.9774, 11000],
  ]),
  preset('EG', 'Egypt', '🇪🇬', 'Africa/Cairo', 120, ['ar-EG', 'ar', 'en'], 'ar-EG,ar;q=0.9,en;q=0.8', [
    ['Cairo', 30.0444, 31.2357, 15000],
    ['Alexandria', 31.2001, 29.9187, 14000],
  ]),
  preset('NG', 'Nigeria', '🇳🇬', 'Africa/Lagos', 60, ['en-NG', 'en'], 'en-NG,en;q=0.9', [
    ['Lagos', 6.5244, 3.3792, 16000],
    ['Abuja', 9.0765, 7.3986, 15000],
  ]),
  preset('KE', 'Kenya', '🇰🇪', 'Africa/Nairobi', 180, ['en-KE', 'sw-KE', 'en'], 'en-KE,sw-KE;q=0.9,en;q=0.8', [
    ['Nairobi', -1.2921, 36.8219, 14000],
    ['Mombasa', -4.0509, 39.6682, 15000],
  ]),
  preset('ZA', 'South Africa', '🇿🇦', 'Africa/Johannesburg', 120, ['en-ZA', 'af-ZA', 'en'], 'en-ZA,af-ZA;q=0.9,en;q=0.8', [
    ['Johannesburg', -26.2041, 28.0473, 15000],
    ['Cape Town', -33.9249, 18.4241, 14000],
    ['Durban', -29.8587, 31.0218, 15000],
  ]),
  preset('MA', 'Morocco', '🇲🇦', 'Africa/Casablanca', 60, ['ar-MA', 'fr-MA', 'ar', 'fr'], 'ar-MA,fr-MA;q=0.9,ar;q=0.8', [
    ['Casablanca', 33.5731, -7.5898, 13000],
    ['Rabat', 34.0209, -6.8416, 12000],
    ['Marrakech', 31.6295, -7.9811, 14000],
  ]),
  preset('AR', 'Argentina', '🇦🇷', 'America/Argentina/Buenos_Aires', -180, ['es-AR', 'es', 'en'], 'es-AR,es;q=0.9,en;q=0.8', [
    ['Buenos Aires', -34.6037, -58.3816, 13000],
    ['Cordoba', -31.4201, -64.1888, 15000],
    ['Rosario', -32.9468, -60.639, 15000],
  ]),
  preset('CL', 'Chile', '🇨🇱', 'America/Santiago', -240, ['es-CL', 'es', 'en'], 'es-CL,es;q=0.9,en;q=0.8', [
    ['Santiago', -33.4489, -70.6693, 13000],
    ['Valparaiso', -33.0472, -71.6127, 12000],
  ]),
  preset('CO', 'Colombia', '🇨🇴', 'America/Bogota', -300, ['es-CO', 'es', 'en'], 'es-CO,es;q=0.9,en;q=0.8', [
    ['Bogota', 4.711, -74.0721, 14000],
    ['Medellin', 6.2442, -75.5812, 13000],
    ['Cali', 3.4516, -76.532, 14000],
  ]),
  preset('MX', 'Mexico', '🇲🇽', 'America/Mexico_City', -360, ['es-MX', 'es', 'en'], 'es-MX,es;q=0.9,en;q=0.8', [
    ['Mexico City', 19.4326, -99.1332, 15000],
    ['Guadalajara', 20.6597, -103.3496, 15000],
    ['Cancun', 21.1619, -86.8515, 12000],
  ]),
  preset('PE', 'Peru', '🇵🇪', 'America/Lima', -300, ['es-PE', 'es', 'en'], 'es-PE,es;q=0.9,en;q=0.8', [
    ['Lima', -12.0464, -77.0428, 13000],
    ['Arequipa', -16.409, -71.5375, 15000],
  ]),
  preset('ID', 'Indonesia', '🇮🇩', 'Asia/Jakarta', 420, ['id-ID', 'id', 'en'], 'id-ID,id;q=0.9,en;q=0.8', [
    ['Jakarta', -6.2088, 106.8456, 14000],
    ['Surabaya', -7.2575, 112.7521, 15000],
    ['Denpasar', -8.6705, 115.2126, 12000],
  ]),
  preset('MY', 'Malaysia', '🇲🇾', 'Asia/Kuala_Lumpur', 480, ['ms-MY', 'ms', 'en', 'zh-MY'], 'ms-MY,ms;q=0.9,en;q=0.8', [
    ['Kuala Lumpur', 3.139, 101.6869, 11000],
    ['Georgetown', 5.4141, 100.3288, 12000],
  ]),
  preset('TH', 'Thailand', '🇹🇭', 'Asia/Bangkok', 420, ['th-TH', 'th', 'en'], 'th-TH,th;q=0.9,en;q=0.8', [
    ['Bangkok', 13.7563, 100.5018, 13000],
    ['Chiang Mai', 18.7883, 98.9853, 14000],
    ['Phuket', 7.8804, 98.3923, 13000],
  ]),
  preset('VN', 'Vietnam', '🇻🇳', 'Asia/Ho_Chi_Minh', 420, ['vi-VN', 'vi', 'en'], 'vi-VN,vi;q=0.9,en;q=0.8', [
    ['Hanoi', 21.0278, 105.8342, 12000],
    ['Ho Chi Minh City', 10.8231, 106.6297, 12000],
    ['Da Nang', 16.0544, 108.2022, 13000],
  ]),
  preset('HK', 'Hong Kong', '🇭🇰', 'Asia/Hong_Kong', 480, ['zh-HK', 'yue', 'en'], 'zh-HK,yue;q=0.9,en;q=0.8', [
    ['Hong Kong', 22.3193, 114.1694, 9000],
    ['Kowloon', 22.2988, 114.172, 9000],
  ]),
  preset('TW', 'Taiwan', '🇹🇼', 'Asia/Taipei', 480, ['zh-TW', 'zh', 'en'], 'zh-TW,zh;q=0.9,en;q=0.8', [
    ['Taipei', 25.033, 121.5654, 9000],
    ['Kaohsiung', 22.6273, 120.3019, 11000],
  ]),
  preset('CN', 'China', '🇨🇳', 'Asia/Shanghai', 480, ['zh-CN', 'zh', 'en'], 'zh-CN,zh;q=0.9,en;q=0.8', [
    ['Beijing', 39.9042, 116.4074, 12000],
    ['Shanghai', 31.2304, 121.4737, 11000],
    ['Shenzhen', 22.5431, 114.0579, 11000],
  ]),
  preset('PK', 'Pakistan', '🇵🇰', 'Asia/Karachi', 300, ['en-PK', 'ur-PK', 'en'], 'en-PK,ur-PK;q=0.9,en;q=0.8', [
    ['Karachi', 24.8607, 67.0011, 15000],
    ['Lahore', 31.5497, 74.3436, 14000],
    ['Islamabad', 33.7294, 73.0931, 13000],
  ]),
  preset('BD', 'Bangladesh', '🇧🇩', 'Asia/Dhaka', 360, ['bn-BD', 'bn', 'en'], 'bn-BD,bn;q=0.9,en;q=0.8', [
    ['Dhaka', 23.8103, 90.4125, 14000],
    ['Chattogram', 22.3569, 91.7832, 15000],
  ]),
  preset('LK', 'Sri Lanka', '🇱🇰', 'Asia/Colombo', 330, ['en-LK', 'si-LK', 'ta', 'en'], 'en-LK,si-LK;q=0.9,en;q=0.8', [
    ['Colombo', 6.9271, 79.8612, 12000],
    ['Kandy', 7.2906, 80.6337, 14000],
  ]),
  preset('NP', 'Nepal', '🇳🇵', 'Asia/Kathmandu', 345, ['ne-NP', 'ne', 'en'], 'ne-NP,ne;q=0.9,en;q=0.8', [
    ['Kathmandu', 27.7172, 85.324, 12000],
    ['Pokhara', 28.2096, 83.9856, 14000],
  ]),
  preset('NZ', 'New Zealand', '🇳🇿', 'Pacific/Auckland', 720, ['en-NZ', 'en'], 'en-NZ,en;q=0.9', [
    ['Auckland', -36.8485, 174.7633, 13000],
    ['Wellington', -41.2865, 174.7762, 12000],
    ['Christchurch', -43.5321, 172.6362, 14000],
  ]),
];

const PRESET_BY_CODE = new Map(COUNTRY_PRESETS.map((p) => [p.code, p]));

export function findCountryPreset(code: string): CountryPreset | undefined {
  return PRESET_BY_CODE.get(code.toUpperCase());
}

export function findPresetByTimezone(timezone: string): CountryPreset | undefined {
  return COUNTRY_PRESETS.find((p) => p.timezone === timezone);
}

export function searchCountryPresets(query: string): CountryPreset[] {
  const q = query.trim().toLowerCase();
  if (!q) return COUNTRY_PRESETS;
  return COUNTRY_PRESETS.filter(
    (p) =>
      p.name.toLowerCase().includes(q) ||
      p.code.toLowerCase() === q ||
      p.timezone.toLowerCase().includes(q) ||
      p.cities.some((c) => c.name.toLowerCase().includes(q)),
  );
}

function hashString(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Build a profile's concrete location from a preset + city. Coordinates
 * are jittered ±0.015° deterministically from `jitterSeed`, so two
 * profiles in the same city get nearby but non-identical coordinates,
 * and re-selecting with the same seed reproduces the same point.
 */
export function buildProfileCountry(
  preset: CountryPreset,
  cityName?: string,
  jitterSeed = 0,
  customCoords?: { latitude: number; longitude: number; accuracy?: number; city?: string },
): ProfileCountry {
  const city: CountryCity =
    preset.cities.find((c) => c.name === cityName) ?? preset.cities[0];
  const rng = mulberry32(hashString(`${preset.code}:${city.name}:${jitterSeed}`));
  const jitterLat = (rng() * 2 - 1) * 0.015;
  const jitterLon = (rng() * 2 - 1) * 0.015;
  return {
    countryCode: preset.code,
    countryName: preset.name,
    flag: preset.flag,
    city: customCoords?.city ?? city.name,
    timezone: preset.timezone,
    timezoneOffset: preset.timezoneOffset,
    languages: [...preset.languages],
    acceptLanguage: preset.acceptLanguage,
    latitude: roundCoord(customCoords?.latitude ?? city.lat + jitterLat),
    longitude: roundCoord(customCoords?.longitude ?? city.lon + jitterLon),
    accuracy: customCoords?.accuracy ?? city.accuracy,
  };
}

function roundCoord(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

export function formatTimezoneOffset(offsetMinutes: number): string {
  const sign = offsetMinutes < 0 ? '-' : '+';
  const abs = Math.abs(offsetMinutes);
  const hours = Math.floor(abs / 60);
  const minutes = abs % 60;
  return `UTC${sign}${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

/** Short timezone abbreviation (EST, JST, ...) via Intl, falling back to UTC±hh:mm. */
export function timezoneAbbreviation(timezone: string, offsetMinutes?: number): string {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      timeZoneName: 'short',
    }).formatToParts(new Date());
    const found = parts.find((p) => p.type === 'timeZoneName')?.value;
    if (found) return found;
  } catch {
    /* fall through */
  }
  return offsetMinutes !== undefined ? formatTimezoneOffset(offsetMinutes) : timezone;
}
