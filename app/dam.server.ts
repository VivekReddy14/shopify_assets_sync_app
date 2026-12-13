// Mock DAM client. Swap the body of these functions for a real DAM API call;
// the rest of the app only depends on this interface.

export type DamAsset = {
  id: string;
  url: string;
  sku: string;
  campaign: string;
  alt: string;
  rightsExpiresAt: string; // ISO date (YYYY-MM-DD)
};

const img = (seed: string) => `https://picsum.photos/seed/${seed}/800/1000`;

const ASSETS: DamAsset[] = [
  { id: "dam-001", sku: "AS-1001", campaign: "SS26", alt: "Linen relaxed shirt, front view", rightsExpiresAt: "2027-06-30", url: img("dam-001") },
  { id: "dam-002", sku: "AS-1001", campaign: "SS26", alt: "Linen relaxed shirt, back view", rightsExpiresAt: "2027-06-30", url: img("dam-002") },
  { id: "dam-003", sku: "AS-1002", campaign: "SS26", alt: "Cotton crew tee in white", rightsExpiresAt: "2027-06-30", url: img("dam-003") },
  { id: "dam-004", sku: "AS-1003", campaign: "SS26", alt: "Denim mini skirt, model shot", rightsExpiresAt: "2027-03-31", url: img("dam-004") },
  { id: "dam-005", sku: "AS-1004", campaign: "SS26", alt: "Board shorts on the beach", rightsExpiresAt: "2026-11-30", url: img("dam-005") }, // expired
  { id: "dam-006", sku: "AS-1005", campaign: "SS26", alt: "Straw bucket hat, flat lay", rightsExpiresAt: "2027-06-30", url: img("dam-006") },
  { id: "dam-007", sku: "AS-1006", campaign: "SS26", alt: "Rib tank top in black", rightsExpiresAt: "2027-06-30", url: img("dam-007") },
  { id: "dam-008", sku: "AS-1099", campaign: "SS26", alt: "Crochet halter top", rightsExpiresAt: "2027-06-30", url: img("dam-008") }, // no product yet
  { id: "dam-009", sku: "AS-2001", campaign: "AW26", alt: "Wool blend coat in camel", rightsExpiresAt: "2027-12-31", url: img("dam-009") },
  { id: "dam-010", sku: "AS-2002", campaign: "AW26", alt: "Chunky knit jumper, close-up", rightsExpiresAt: "2027-12-31", url: img("dam-010") },
  { id: "dam-011", sku: "AS-2003", campaign: "AW26", alt: "Fleece trackpants in grey marle", rightsExpiresAt: "2027-12-31", url: img("dam-011") },
];

export async function listAssets(campaign?: string): Promise<DamAsset[]> {
  // Real DAM: fetch(`${DAM_URL}/assets?campaign=...`, { headers: { Authorization: ... } })
  return campaign ? ASSETS.filter((a) => a.campaign === campaign) : ASSETS;
}

export function listCampaigns(): string[] {
  return [...new Set(ASSETS.map((a) => a.campaign))];
}