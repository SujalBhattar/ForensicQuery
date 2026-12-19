import type { EvidenceDocument } from "./types";

export const demoDocuments: EvidenceDocument[] = [
  {
    id: "EV-001",
    title: "Northbridge Site Incident Report",
    kind: "Incident report",
    date: "14 Oct 2026",
    pages: 2,
    source: "demo",
    text: "At 19:42, the site supervisor recorded an access alarm at the east service entrance. The report states that the alarm panel returned to normal status at 19:49. No identity was verified by the alarm system. The maintenance log notes that a scheduled sensor inspection had been requested earlier that afternoon. The report does not confirm whether the inspection was completed before the alarm.",
    pageTexts: ["At 19:42, the site supervisor recorded an access alarm at the east service entrance. The report states that the alarm panel returned to normal status at 19:49. No identity was verified by the alarm system.", "The maintenance log notes that a scheduled sensor inspection had been requested earlier that afternoon. The report does not confirm whether the inspection was completed before the alarm."]
  },
  {
    id: "EV-002",
    title: "Witness Statement - Mara Ellison",
    kind: "Witness statement",
    date: "15 Oct 2026",
    pages: 2,
    source: "demo",
    text: "Mara Ellison stated that she heard a short alert from the east corridor shortly before the evening shift handover. She could not identify its exact time. The witness said she saw a maintenance contractor near the reception desk earlier in the evening. She did not state that the contractor entered the east service area.",
    pageTexts: ["Mara Ellison stated that she heard a short alert from the east corridor shortly before the evening shift handover. She could not identify its exact time.", "The witness said she saw a maintenance contractor near the reception desk earlier in the evening. She did not state that the contractor entered the east service area."]
  },
  {
    id: "EV-003",
    title: "Facilities Maintenance Log",
    kind: "Operations log",
    date: "14 Oct 2026",
    pages: 2,
    source: "demo",
    text: "A sensor inspection for the east service entrance was listed as pending at 16:10. The log contains no completion signature for that inspection on 14 October. A technician recorded a separate reception-area maintenance visit at 18:55. The entry does not identify any work at the east service entrance.",
    pageTexts: ["A sensor inspection for the east service entrance was listed as pending at 16:10. The log contains no completion signature for that inspection on 14 October.", "A technician recorded a separate reception-area maintenance visit at 18:55. The entry does not identify any work at the east service entrance."]
  },
  {
    id: "EV-004",
    title: "Security Desk Shift Notes",
    kind: "Shift notes",
    date: "14 Oct 2026",
    pages: 2,
    source: "demo",
    text: "The desk notes record a corridor alert during the evening shift. The handwritten time is unclear and may read 19:40 or 19:48. The notes do not identify a person associated with the alert. The next entry records that the desk received a request to review the access system.",
    pageTexts: ["The desk notes record a corridor alert during the evening shift. The handwritten time is unclear and may read 19:40 or 19:48.", "The notes do not identify a person associated with the alert. The next entry records that the desk received a request to review the access system."]
  }
];
