# Operator identity (Phase 08.4.2)

**Code:** `src/lib/operator-identity.ts`. Tests: `tests/unit/operator-identity.test.ts` and `tests/e2e/location-operators.spec.ts`.

Brand names are a **presentation and documented-enrichment layer**. The published dataset is unchanged: 1,021 OpenCelliD records at 27 reported coordinates. Each record keeps:
- its raw MCC/MNC;
- its stable id;
- `networkOperator`, the verbatim ITU assignee, or `null`.

## Evidence classes (Phase 08.4.2)

The Phase 08.4.1 rule that only regulatory sources could name a brand was too strict for consumer display. Every code now carries one of four evidence classes, shown next to the brand in record detail and Data Confidence:

| Class | Meaning | Codes |
|---|---|---|
| Official assignment | Named in the ITU-T E.212 list (2018) and still that brand | Airtel 404-40, 404-94; BSNL 404-64 |
| Directory match | Absent from the ITU list; three independent public directories agree | Jio 405-869; Vi (legacy Idea) 405-852 |
| Historical assignment / lineage | Assigned in 2018 to a brand that has since ended or merged | Vodafone (Vi lineage) 404-84, 404-43; Aircel, Tata Docomo, Reliance Communications |
| Unresolved | No source; shown as "Unknown operator (MCC-MNC)" | none in the current dataset |

Every non-official class carries the limitation that the label **may not reflect who operates this cell today**. Nothing here confirms an active cell or physical tower ownership.

## Mapping (codes present in the dataset)

| MCC-MNC | Records | ITU assignee (2018, verbatim) | Brand shown | Evidence | Major group |
|---|---|---|---|---|---|
| 404-40 | 405 | Bharti Airtel Ltd. (Chennai) | **Airtel** | official | Airtel |
| 404-94 | 8 | Bharti Airtel Ltd. (Tamil Nadu) | **Airtel** | official | Airtel |
| 404-64 | 66 | BSNL (Chennai) | **BSNL** | official | BSNL |
| 405-869 | 86 | *not listed* | **Jio** | directory match | Jio |
| 405-852 | 48 | *not listed* | **Vi (legacy Idea)** | directory match | Vi |
| 404-84 | 220 | Hutchison Essar South Ltd. (Chennai) | **Vodafone (Vi lineage)** | historical / lineage | Vi |
| 404-43 | 4 | Hutchison Essar Cellular Ltd. (Tamil Nadu) | **Vodafone (Vi lineage)** | historical / lineage | Vi |
| 404-41 | 114 | Aircell Cellular Ltd (Chennai) | **Aircel (legacy)** | historical | Legacy and other |
| 405-44 | 37 | Tata Teleservices Ltd/GSM (Tamilnadu) | **Tata Docomo (legacy)** | historical | Legacy and other |
| 405-35 | 6 | Tata Teleservices Ltd/GSM (Kerala) | **Tata Docomo (legacy)** | historical | Legacy and other |
| 405-20 | 27 | Reliance Communications Ltd/GSM (Tamilnadu) | **Reliance Communications (legacy)** | historical | Legacy and other |

Total: 1,021 records; the five major groups partition all of them (unit-tested on the published file).

**Major groups** (the Explore operator filter and map labels): Jio 86, Airtel 413, Vi 272 (48 directory + 224 lineage), BSNL 66, Legacy and other 184. The Vi group keeps directory and lineage records distinguishable: Vodafone records keep their own brand and evidence class.

## Directory evidence (checked 1 Dec 2026)

| Code | mcc-mnc.org | e164.com | Melissa |
|---|---|---|---|
| 405-869 | `869 \| Jio \| Tamil Nadu (incl. Chennai) \| 405869 \| INDJS \| 4G` | `India \| 405 \| 869 \| JIO - Tamil Nadu` | `India \| Reliance Jio // Tamil Nadu \| 405869` |
| 405-852 | `852 \| IDEA \| Tamil Nadu \| 405852 \| INDIT \| 2G` | `India \| 405 \| 852 \| IDEA (Vi) - Tamil Nadu` | `India \| IDEA // Tamil Nadu \| 405852` |

**Provenance and terms:**
- [mcc-mnc.org MCC 405](https://mcc-mnc.org/mcc/405): community-maintained, "data compiled from public ITU & GSMA sources".
- [e164.com India operators](https://www.e164.com/directory/operators/ind): commercial directory, all rights reserved, updated weekly.
- [Melissa Global Phone carrier list](https://docs.melissa.com/cloud-api/global-phone/global-phone-other.html): vendor documentation (© Melissa Data Corporation), last updated 13 Oct 2026; checked from the raw page, not a summary.
- Terms pages were not reviewed in depth. Signal uses only factual code-to-name mappings, with citations; no directory content is redistributed.

The directories are not regulators. A code can be reassigned per licensed service area, and the 405-852 entry describes a 2G Idea network that may have been switched off.

## Interpretation rules

- **Reliance Communications is never shown as Jio.** 405-20 stays "Reliance Communications (legacy)" in "Legacy and other" (tested).
- **Lineage is not reclassification.** Hutch/Vodafone records show "Vodafone (Vi lineage)" and sit in the Vi group, but keep the Vodafone identity and historical class. Aircel and Tata are not renamed to their successors.
- **Counts describe records,** not subscribers, market share, network strength or towers.
- **Old shared links still work:** `Unknown operator (405-869)` → Jio, `Unknown operator (405-852)` → Vi (legacy Idea), `Hutch/Vodafone (legacy)` → Vodafone (Vi lineage), plus ITU names and `Unresolved X-Y`. The `mo` URL parameter carries the major filter.
- **Saved reports keep their original evidence.**

## Sources

| Source | Date | Used for |
|---|---|---|
| mcc-mnc.org, e164.com, Melissa (see above) | checked 1 Dec 2026 | Jio and Vi directory matches |
| [ITU-T E.212 MNC list, Annex to ITU OB No. 1162](https://www.itu.int/dms_pub/itu-t/opb/sp/T-SP-E.212B-2018-PDF-E.pdf) | 15 Dec 2018 | All assignees and service areas |
| [Vodafone Idea Ltd, stock-exchange filing on the Vi brand](https://bseindia.com/xml-data/corpfiling/AttachHis/fc0475d1-4f18-49b8-980a-68daebc786ac.pdf) | 7 Sep 2020 | Vodafone and Idea merged (2018) and became Vi |
| [Tata Docomo (consumer mobile business merged into Bharti Airtel)](https://en.wikipedia.org/wiki/Tata_Docomo); [Business Standard, deal highlights](https://www.business-standard.com/article/companies/key-highlights-of-tata-tele-airtel-merger-deal-117101200767_1.html) | 1 Jul 2019 | Tata lineage |
| [Business Standard, NCLT approves Aircel resolution plan](https://business-standard.com/article/companies/nclt-nod-to-resolution-plan-for-aircel-given-by-asset-reconstruction-firm-120060901630_1.html) | 2018–2020 | Aircel insolvency |
| [TRAI direction to Reliance Communications](https://cms.trai.gov.in/sites/default/files/2024-09/Direction_RCOM_Issue_03112017.pdf) | 3 Nov 2017 | RCom voice services discontinued |

**Limitations:**
- Indian MNCs are assigned per licensed service area, and holdings changed after mergers and spectrum trading.
- A 2018 assignment may not describe 2026 operation.
- None of this is physical tower ownership.
