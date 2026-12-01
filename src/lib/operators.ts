/**
 * Verified MCC/MNC → network operator table.
 *
 * Policy: an entry may be added only with a citation to an authoritative assignment list
 * (ITU-T E.212 "Mobile Network Codes" list published with the ITU Operational Bulletin, or
 * the Department of Telecommunications). Unknown or ambiguous codes resolve to `null`.
 * Indian MNCs are assigned per licensed service area and change after mergers, so a
 * guessed mapping would be worse than none.
 *
 * Entries below come from the ITU-T E.212 MNC list, Annex to ITU Operational Bulletin No. 1162
 * (15.XII.2018), India section. Names are the *ITU-registered assignee at that date*, verbatim —
 * not current retail brands (several assignees have since merged, renamed or exited). Only codes
 * observed in Signal's data are listed. 405 MNCs are 3-digit in the ITU list ("405 020"); OpenCelliD
 * stores MNC as an integer, so 405-20 ⇒ "405 020" (the ITU India 405 list contains only 3-digit codes).
 * Not in that list (left unresolved): 405-852, 405-869.
 */
export interface OperatorEntry {
  operator: string;
  serviceArea: string | null;
  citation: string;
}

const ITU_OB_1162 = "ITU-T E.212 MNC list, Annex to ITU OB No. 1162 (15.XII.2018), https://www.itu.int/dms_pub/itu-t/opb/sp/T-SP-E.212B-2018-PDF-E.pdf";

export const VERIFIED_OPERATORS: Readonly<Record<string, OperatorEntry>> = {
  "404-40": { operator: "Bharti Airtel Ltd.", serviceArea: "Chennai", citation: ITU_OB_1162 },
  "404-94": { operator: "Bharti Airtel Ltd.", serviceArea: "Tamil Nadu", citation: ITU_OB_1162 },
  "404-41": { operator: "Aircell Cellular Ltd", serviceArea: "Chennai", citation: ITU_OB_1162 },
  "404-43": { operator: "Hutchison Essar Cellular Ltd.", serviceArea: "Tamil Nadu", citation: ITU_OB_1162 },
  "404-64": { operator: "BSNL", serviceArea: "Chennai", citation: ITU_OB_1162 },
  "404-84": { operator: "Hutchison Essar South Ltd.", serviceArea: "Chennai", citation: ITU_OB_1162 },
  "405-20": { operator: "Reliance Communications Ltd/GSM", serviceArea: "Tamilnadu", citation: ITU_OB_1162 },
  "405-35": { operator: "Tata Teleservices Ltd/GSM", serviceArea: "Kerala", citation: ITU_OB_1162 },
  "405-44": { operator: "Tata Teleservices Ltd/GSM", serviceArea: "Tamilnadu", citation: ITU_OB_1162 },
};

export function resolveOperator(
  mcc: number | null,
  mnc: number | null,
  table: Readonly<Record<string, OperatorEntry>> = VERIFIED_OPERATORS,
): string | null {
  if (mcc === null || mnc === null) return null;
  return table[`${mcc}-${mnc}`]?.operator ?? null;
}
