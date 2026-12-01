/** SYNTHETIC — test-only. Not real cells or structures. MCC 001 is the ITU test network code. */
export const SYNTH_ACQUIRED_AT = "2026-01-01T00:00:00.000Z";

// radio,mcc,net,area,cell,unit,lon,lat,range,samples,changeable,created,updated,averageSignal
export const OCID_VALID = "LTE,001,1,100,123456,7,80.0440,12.8230,1500,12,1,1600000000,1700000000,0";
export const OCID_VALID_NO_UNIT = "GSM,001,2,200,42,,80.1000,12.9000,800,3,1,1600000000,1600000500,0";

export const OSM_TOWER = {
  type: "node" as const, id: 1, lat: 12.9, lon: 80.1, timestamp: "2025-05-01T10:00:00Z",
  tags: { man_made: "tower", "tower:type": "communication", "communication:mobile_phone": "yes", operator: "Synthetic Towers" },
};
export const OSM_MAST_WAY = {
  type: "way" as const, id: 2, center: { lat: 12.95, lon: 80.2 },
  tags: { man_made: "mast", "tower:type": "communication" },
};
export const OSM_LIGHTING = { type: "node" as const, id: 3, lat: 12.9, lon: 80.1, tags: { man_made: "mast", "tower:type": "lighting" } };
