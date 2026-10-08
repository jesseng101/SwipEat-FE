import type { ReferencePoint } from '../api/types';
export interface PresetPlace extends ReferencePoint {
  id: string;
  sourceUrl: string;
}
// Fixed mapped reference points verified through Photon/OpenStreetMap on 7 Oct 2026.
// These identify the campus/place, rather than a specific entrance.
export const presetPlaces: readonly PresetPlace[] = [
  {
    id: 'hcmut-1',
    label: 'HCMUT Campus 1 – 268 Lý Thường Kiệt',
    lat: 10.7733495,
    lng: 106.6596319,
    sourceUrl: 'https://www.openstreetmap.org/way/237665212',
  },
  {
    id: 'hcmut-2',
    label: 'HCMUT Campus 2 – Dĩ An',
    lat: 10.8797358,
    lng: 106.8061911,
    sourceUrl: 'https://www.openstreetmap.org/node/4531657492',
  },
  {
    id: 'ktx-a',
    label: 'KTX Khu A – ĐHQG TP.HCM',
    lat: 10.8797952,
    lng: 106.8085906,
    sourceUrl: 'https://www.openstreetmap.org/way/1419075735',
  },
  {
    id: 'ktx-b',
    label: 'KTX Khu B – ĐHQG TP.HCM',
    lat: 10.8836771,
    lng: 106.7811436,
    sourceUrl: 'https://www.openstreetmap.org/way/1419351449',
  },
  {
    id: 'student-cultural-house',
    label: 'Nhà Văn hóa Sinh viên – ĐHQG TP.HCM',
    lat: 10.8752507,
    lng: 106.8005292,
    sourceUrl: 'https://www.openstreetmap.org/way/717915808',
  },
];
