/**
 * Operator identity registry (Phases 08.4.1–08.4.2). A presentation and documented-enrichment layer over the
 * raw MCC/MNC in each record; the dataset and its `networkOperator` (verbatim ITU assignee) never change.
 * Research, sources and interpretation: docs/OPERATOR_IDENTITY.md.
 *
 * Evidence classes (shown wherever a brand is shown):
 *   official    – brand of the verbatim ITU-T E.212 assignee (Annex to ITU OB 1162, 15.XII.2018)
 *   directory   – code absent from the ITU list; operator named consistently by independent MCC/MNC directories
 *   historical  – historical ITU assignment, brand ended or merged; corporate lineage documented where known
 *   unresolved  – no assignment found anywhere; shown as "Unknown operator (MCC-MNC)"
 * None of these proves that a recorded cell is operated today by that brand, or who owns any tower.
 */
import type { SignalRecord } from "./types";

export type EvidenceClass = "official" | "directory" | "historical" | "unresolved";
export type MajorGroup = "jio" | "airtel" | "vi" | "bsnl" | "other";

export interface Source { name: string; url: string; date: string }
export interface OperatorIdentity {
  /** Stable identifier. */
  id: string;
  /** Concise display brand (also the filter/compare key and the label in exports). */
  brand: string;
  evidence: EvidenceClass;
  major: MajorGroup;
  /** Short qualifier shown next to the brand, e.g. "directory match", "Vi lineage". */
  qualifier: string;
  successor: { name: string; note: string; source: Source } | null;
  limitation: string;
}
export interface CodeAssignment {
  mcc: number;
  mnc: number;
  identityId: string;
  /** Verbatim ITU assignee, or null when the code is absent from the ITU list. */
  assignee: string | null;
  serviceArea: string | null;
  /** Official source (ITU) or, for directory matches, the corroborating directories. */
  sources: Source[];
  /** Verbatim directory entries for directory matches. */
  directoryEntries: string[];
}

const ITU: Source = { name: "ITU-T E.212 MNC list, Annex to ITU Operational Bulletin No. 1162", url: "https://www.itu.int/dms_pub/itu-t/opb/sp/T-SP-E.212B-2018-PDF-E.pdf", date: "2018-12-15" };
const VI: Source = { name: "Vodafone Idea Ltd, stock-exchange filing on the Vi brand launch", url: "https://bseindia.com/xml-data/corpfiling/AttachHis/fc0475d1-4f18-49b8-980a-68daebc786ac.pdf", date: "2020-09-07" };
const TATA: Source = { name: "Tata Teleservices consumer mobile business merged into Bharti Airtel (reported completion)", url: "https://en.wikipedia.org/wiki/Tata_Docomo", date: "2019-07-01" };
const AIRCEL: Source = { name: "Aircel voluntary insolvency, NCLT (resolution plan approved 2020)", url: "https://business-standard.com/article/companies/nclt-nod-to-resolution-plan-for-aircel-given-by-asset-reconstruction-firm-120060901630_1.html", date: "2018-03-01" };
const RCOM: Source = { name: "TRAI direction on Reliance Communications discontinuing voice services", url: "https://cms.trai.gov.in/sites/default/files/2024-09/Direction_RCOM_Issue_03112017.pdf", date: "2017-11-03" };
const CHECKED = "2026-12-01";
const DIR = {
  mccmnc: { name: "mcc-mnc.org, MCC 405 table (community-maintained, compiled from public ITU & GSMA sources)", url: "https://mcc-mnc.org/mcc/405", date: CHECKED },
  e164: { name: "e164.com operator directory, India (updated weekly)", url: "https://www.e164.com/directory/operators/ind", date: CHECKED },
  melissa: { name: "Melissa Global Phone carrier coverage list (last updated 13 Oct 2026)", url: "https://docs.melissa.com/cloud-api/global-phone/global-phone-other.html", date: "2026-10-13" },
} satisfies Record<string, Source>;

const NOT_PROOF = "It may not reflect who operates this cell today or who owns any tower.";
export const IDENTITIES: Readonly<Record<string, OperatorIdentity>> = {
  airtel: { id: "airtel", brand: "Airtel", evidence: "official", major: "airtel", qualifier: "ITU assignment", successor: null, limitation: `Based on the 2018 ITU assignment to Bharti Airtel Ltd. ${NOT_PROOF}` },
  bsnl: { id: "bsnl", brand: "BSNL", evidence: "official", major: "bsnl", qualifier: "ITU assignment", successor: null, limitation: `Based on the 2018 ITU assignment to BSNL. ${NOT_PROOF}` },
  jio: {
    id: "jio", brand: "Jio", evidence: "directory", major: "jio", qualifier: "directory match", successor: null,
    limitation: `Not in the 2018 ITU list; named Jio (Tamil Nadu) by three independent MCC/MNC directories. ${NOT_PROOF}`,
  },
  "vi-idea": {
    id: "vi-idea", brand: "Vi (legacy Idea)", evidence: "directory", major: "vi", qualifier: "directory match",
    successor: { name: "Vodafone Idea Ltd (Vi)", note: "Idea Cellular merged with Vodafone India in 2018; the combined brand became Vi in 2020.", source: VI },
    limitation: `Not in the 2018 ITU list; named Idea / Vi (Tamil Nadu) by three independent MCC/MNC directories. ${NOT_PROOF}`,
  },
  "vodafone-vi": {
    id: "vodafone-vi", brand: "Vodafone (Vi lineage)", evidence: "historical", major: "vi", qualifier: "Hutch/Vodafone, Vi lineage",
    successor: { name: "Vodafone Idea Ltd (Vi)", note: "Hutchison Essar became Vodafone Essar (2007), merged with Idea Cellular (2018) and rebranded Vi (2020).", source: VI },
    limitation: `Historical 2018 ITU assignment to Hutchison Essar. Grouped with Vi by documented corporate lineage only. ${NOT_PROOF}`,
  },
  aircel: {
    id: "aircel", brand: "Aircel (legacy)", evidence: "historical", major: "other", qualifier: "historical",
    successor: { name: "None (insolvency)", note: "Aircel filed for insolvency in 2018 and stopped mobile services.", source: AIRCEL },
    limitation: `Historical 2018 ITU assignment. ${NOT_PROOF}`,
  },
  "tata-docomo": {
    id: "tata-docomo", brand: "Tata Docomo (legacy)", evidence: "historical", major: "other", qualifier: "historical",
    successor: { name: "Bharti Airtel (consumer mobile business)", note: "Tata Teleservices’ consumer mobile business merged into Bharti Airtel in 2019.", source: TATA },
    limitation: `Historical 2018 ITU assignment. A merger does not prove that Airtel operates this recorded cell. ${NOT_PROOF}`,
  },
  rcom: {
    id: "rcom", brand: "Reliance Communications (legacy)", evidence: "historical", major: "other", qualifier: "historical",
    successor: { name: "None (services discontinued)", note: "Reliance Communications stopped voice services from 1 December 2017. Not Reliance Jio.", source: RCOM },
    limitation: `Historical 2018 ITU assignment. Reliance Communications is a different company from Reliance Jio. ${NOT_PROOF}`,
  },
};

export const CODES: readonly CodeAssignment[] = [
  { mcc: 404, mnc: 40, identityId: "airtel", assignee: "Bharti Airtel Ltd.", serviceArea: "Chennai", sources: [ITU], directoryEntries: [] },
  { mcc: 404, mnc: 94, identityId: "airtel", assignee: "Bharti Airtel Ltd.", serviceArea: "Tamil Nadu", sources: [ITU], directoryEntries: [] },
  { mcc: 404, mnc: 64, identityId: "bsnl", assignee: "BSNL", serviceArea: "Chennai", sources: [ITU], directoryEntries: [] },
  { mcc: 404, mnc: 43, identityId: "vodafone-vi", assignee: "Hutchison Essar Cellular Ltd.", serviceArea: "Tamil Nadu", sources: [ITU], directoryEntries: [] },
  { mcc: 404, mnc: 84, identityId: "vodafone-vi", assignee: "Hutchison Essar South Ltd.", serviceArea: "Chennai", sources: [ITU], directoryEntries: [] },
  { mcc: 404, mnc: 41, identityId: "aircel", assignee: "Aircell Cellular Ltd", serviceArea: "Chennai", sources: [ITU], directoryEntries: [] },
  { mcc: 405, mnc: 35, identityId: "tata-docomo", assignee: "Tata Teleservices Ltd/GSM", serviceArea: "Kerala", sources: [ITU], directoryEntries: [] },
  { mcc: 405, mnc: 44, identityId: "tata-docomo", assignee: "Tata Teleservices Ltd/GSM", serviceArea: "Tamilnadu", sources: [ITU], directoryEntries: [] },
  { mcc: 405, mnc: 20, identityId: "rcom", assignee: "Reliance Communications Ltd/GSM", serviceArea: "Tamilnadu", sources: [ITU], directoryEntries: [] },
  // Absent from the ITU list (India 405 entries end at 405 809); corroborated by three independent directories.
  { mcc: 405, mnc: 869, identityId: "jio", assignee: null, serviceArea: "Tamil Nadu (incl. Chennai)", sources: [DIR.mccmnc, DIR.e164, DIR.melissa],
    directoryEntries: ["mcc-mnc.org: 869 | Jio | Tamil Nadu (incl. Chennai) | 405869 | INDJS | 4G", "e164.com: India | 405 | 869 | JIO - Tamil Nadu", "Melissa: India | Reliance Jio // Tamil Nadu | 405869"] },
  { mcc: 405, mnc: 852, identityId: "vi-idea", assignee: null, serviceArea: "Tamil Nadu", sources: [DIR.mccmnc, DIR.e164, DIR.melissa],
    directoryEntries: ["mcc-mnc.org: 852 | IDEA | Tamil Nadu | 405852 | INDIT | 2G", "e164.com: India | 405 | 852 | IDEA (Vi) - Tamil Nadu", "Melissa: India | IDEA // Tamil Nadu | 405852"] },
];

export const MAJOR_GROUPS: readonly { id: MajorGroup; label: string; short: string }[] = [
  { id: "jio", label: "Jio", short: "Jio" },
  { id: "airtel", label: "Airtel", short: "Airtel" },
  { id: "vi", label: "Vi", short: "Vi" },
  { id: "bsnl", label: "BSNL", short: "BSNL" },
  { id: "other", label: "Legacy and other operators", short: "Other" },
];
export const EVIDENCE_LABEL: Record<EvidenceClass, string> = {
  official: "Official assignment",
  directory: "Directory match",
  historical: "Historical assignment / lineage",
  unresolved: "Unresolved",
};

export const UNKNOWN_BRAND = "Unknown operator";
const byCode = new Map(CODES.map((c) => [`${c.mcc}-${c.mnc}`, c]));
export const codeOf = (r: Pick<SignalRecord, "mcc" | "mnc">) => (r.mcc !== null && r.mnc !== null ? `${r.mcc}-${r.mnc}` : null);

export interface ResolvedIdentity {
  /** Grouping/filter key and display label. Unknown codes are never merged with each other. */
  key: string;
  brand: string;
  id: string;
  evidence: EvidenceClass;
  major: MajorGroup;
  code: string | null;
  assignee: string | null;
  serviceArea: string | null;
  identity: OperatorIdentity | null;
  assignment: CodeAssignment | null;
}

/** Brand identity for a record's MCC/MNC. Unlisted codes → "Unknown operator (MCC-MNC)". */
export function identify(r: Pick<SignalRecord, "mcc" | "mnc">): ResolvedIdentity {
  const code = codeOf(r);
  const a = code ? byCode.get(code) ?? null : null;
  const identity = a ? IDENTITIES[a.identityId] ?? null : null;
  if (identity && a) return { key: identity.brand, brand: identity.brand, id: identity.id, evidence: identity.evidence, major: identity.major, code, assignee: a.assignee, serviceArea: a.serviceArea, identity, assignment: a };
  const key = code ? `${UNKNOWN_BRAND} (${code})` : `${UNKNOWN_BRAND} (no code)`;
  return { key, brand: UNKNOWN_BRAND, id: code ? `unknown-${code}` : "unknown", evidence: "unresolved", major: "other", code, assignee: null, serviceArea: null, identity: null, assignment: null };
}
export const brandKey = (r: Pick<SignalRecord, "mcc" | "mnc">) => identify(r).key;
export const majorOf = (r: Pick<SignalRecord, "mcc" | "mnc">) => identify(r).major;
export const isMajorGroup = (v: string): v is MajorGroup => MAJOR_GROUPS.some((g) => g.id === v);

/** Earlier filter/compare values → current keys, so shared links keep working. */
const ALIASES: Record<string, string> = {
  "Unknown operator (405-869)": "Jio",
  "Unknown operator (405-852)": "Vi (legacy Idea)",
  "Hutch/Vodafone (legacy)": "Vodafone (Vi lineage)",
};
export function legacyOperatorParam(v: string): string | null {
  if (ALIASES[v]) return ALIASES[v];
  const un = /^Unresolved (\d{3})-(\d{1,3})$/.exec(v);
  if (un) return identify({ mcc: Number(un[1]), mnc: Number(un[2]) }).key;
  const c = CODES.find((x) => x.assignee === v);
  return c ? identify(c).key : null;
}

/** Search text for a record's operator: brand, major group, historical assignee, successor and MCC/MNC. */
export function operatorSearchText(r: Pick<SignalRecord, "mcc" | "mnc">): string {
  const i = identify(r);
  const major = MAJOR_GROUPS.find((g) => g.id === i.major)?.label;
  return [i.key, major, i.assignee, i.identity?.successor?.name, i.code, i.code?.replace("-", " ")].filter(Boolean).join(" ");
}

export const OPERATOR_DISCLOSURE = "Operator names are derived from available network-assignment records. Historical assignments may not reflect current operation or physical tower ownership.";
