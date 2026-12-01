import type { BBox } from "./types";

export interface Region {
  id: string;
  name: string;
  bbox: BBox; // [west, south, east, north]
  center: [number, number]; // [lon, lat]
}

/** Chennai metropolitan area, Chengalpattu district (incl. Kattankulathur) and surroundings. */
export const CHENNAI_CHENGALPATTU: Region = {
  id: "chennai-chengalpattu",
  name: "Chennai, Chengalpattu & Kattankulathur",
  bbox: [79.85, 12.55, 80.4, 13.35],
  center: [80.15, 12.95],
};

export const INDIA: Region = {
  id: "india", name: "India", bbox: [68, 6.5, 97.5, 37.5], center: [82.75, 23],
};

export const REGIONS: Record<string, Region> = { [INDIA.id]: INDIA, [CHENNAI_CHENGALPATTU.id]: CHENNAI_CHENGALPATTU };
