// Shared DAM -> Shopify sync logic. Used by the admin page (single attach and
// campaign launch) and, later, by the products/create webhook.
import type { AdminApiContext } from "@shopify/shopify-app-react-router/server";
import prisma from "./db.server";
import { listAssets, type DamAsset } from "./dam.server";

export type MatchedProduct = { id: string; title: string; handle: string };

export type AttachResult = {
  product: MatchedProduct;
  attached: string[]; // asset ids attached in this call
  skipped: { assetId: string; reason: string }[];
  campaignSet: boolean;
  error?: string;
};

export const today = () => new Date().toISOString().slice(0, 10);
export const isExpired = (asset: DamAsset) => asset.rightsExpiresAt < today();

const VARIANTS_BY_SKU = `#graphql
  query VariantsBySku($query: String!, $first: Int!) {
    productVariants(first: $first, query: $query) {
      nodes { sku product { id title handle } }
    }
  }`;

// One productUpdate per product: all new images + the campaign metafield
const UPDATE_PRODUCT = `#graphql
  mutation SyncProduct($product: ProductUpdateInput!, $media: [CreateMediaInput!]) {
    productUpdate(product: $product, media: $media) {
      product {
        id
        media(first: 100) { nodes { id alt } }
      }
      userErrors { field message }
    }
  }`;

/** Look up Shopify products for many SKUs in one query. */
export async function findProductsBySkus(
  admin: AdminApiContext,
  skus: string[],
): Promise<Record<string, MatchedProduct>> {
  const unique = [...new Set(skus)];
  const bySku: Record<string, MatchedProduct> = {};
  if (!unique.length) return bySku;

  const res = await admin.graphql(VARIANTS_BY_SKU, {
    variables: {
      query: unique.map((s) => `sku:${s}`).join(" OR "),
      first: Math.min(unique.length * 3, 100),
    },
  });
  const nodes: { sku: string | null; product: MatchedProduct }[] =
    (await res.json()).data!.productVariants.nodes;
  for (const v of nodes) if (v.sku) bySku[v.sku] = v.product;
  return bySku;
}

/**
 * Attach DAM assets to ONE product, skipping expired and already-attached
 * assets. If `campaign` is given, also sets the custom.campaign metafield in
 * the same mutation.
 */
export async function attachAssetsToProduct(
  admin: AdminApiContext,
  shop: string,
  product: MatchedProduct,
  assets: DamAsset[],
  campaign?: string,
): Promise<AttachResult> {
  const result: AttachResult = { product, attached: [], skipped: [], campaignSet: false };

  const links = await prisma.assetLink.findMany({
    where: { shop, assetId: { in: assets.map((a) => a.id) } },
    select: { assetId: true },
  });
  const linked = new Set(links.map((l) => l.assetId));

  const toAttach: DamAsset[] = [];
  for (const a of assets) {
    if (isExpired(a)) result.skipped.push({ assetId: a.id, reason: "rights expired" });
    else if (linked.has(a.id)) result.skipped.push({ assetId: a.id, reason: "already attached" });
    else toAttach.push(a);
  }

  // Nothing usable for this product: don't tag it with the campaign either
  const hasUsable = assets.some((a) => !isExpired(a));
  if (!toAttach.length && !(campaign && hasUsable)) return result;

  const res = await admin.graphql(UPDATE_PRODUCT, {
    variables: {
      product: {
        id: product.id,
        ...(campaign && hasUsable
          ? {
              metafields: [
                { namespace: "custom", key: "campaign", type: "single_line_text_field", value: campaign },
              ],
            }
          : {}),
      },
      media: toAttach.length
        ? toAttach.map((a) => ({ originalSource: a.url, alt: a.alt, mediaContentType: "IMAGE" }))
        : undefined,
    },
  });
  const { product: updated, userErrors } = (await res.json()).data!.productUpdate!;
  if (userErrors.length) {
    result.error = userErrors.map((e: { message: string }) => e.message).join(", ");
    return result;
  }
  result.campaignSet = Boolean(campaign && hasUsable);

  // New media is appended at the end. Match each asset to the last media node
  // with its alt text so we can store the mediaId (needed to remove it later).
  const nodes: { id: string; alt: string | null }[] = updated?.media.nodes ?? [];
  const used = new Set<string>();
  for (const a of toAttach) {
    const media = [...nodes].reverse().find((m) => m.alt === a.alt && !used.has(m.id));
    if (media) used.add(media.id);
    await prisma.assetLink.create({
      data: { shop, assetId: a.id, productId: product.id, mediaId: media?.id ?? null },
    });
    result.attached.push(a.id);
  }
  return result;
}

/** Attach one asset (the "Attach" button). */
export async function attachSingleAsset(admin: AdminApiContext, shop: string, assetId: string) {
  const asset = (await listAssets()).find((a) => a.id === assetId);
  if (!asset) return { ok: false, message: "Asset not found in DAM" };
  if (isExpired(asset)) return { ok: false, message: "Usage rights have expired" };

  const product = (await findProductsBySkus(admin, [asset.sku]))[asset.sku];
  if (!product) return { ok: false, message: `No product with SKU ${asset.sku}` };

  const r = await attachAssetsToProduct(admin, shop, product, [asset]);
  if (r.error) return { ok: false, message: r.error };
  if (!r.attached.length) return { ok: true, message: "Already attached" };
  return { ok: true, message: `Attached to ${product.title}` };
}

/**
 * Launch a campaign: for every product with assets in the campaign, attach
 * all valid images and set custom.campaign. One mutation per product.
 */
export async function launchCampaign(admin: AdminApiContext, shop: string, campaign: string) {
  const assets = await listAssets(campaign);
  const products = await findProductsBySkus(admin, assets.map((a) => a.sku));

  // Group assets by product (a product can have several images)
  const byProduct = new Map<string, { product: MatchedProduct; assets: DamAsset[] }>();
  const unmatched: string[] = [];
  for (const a of assets) {
    const p = products[a.sku];
    if (!p) {
      unmatched.push(a.id);
      continue;
    }
    const entry = byProduct.get(p.id) ?? { product: p, assets: [] };
    entry.assets.push(a);
    byProduct.set(p.id, entry);
  }

  // Sequential on purpose: a handful of products is fine. For thousands,
  // use a bulk operation instead (see lesson notes).
  const results: AttachResult[] = [];
  for (const { product, assets: productAssets } of byProduct.values()) {
    results.push(await attachAssetsToProduct(admin, shop, product, productAssets, campaign));
  }

  return {
    campaign,
    products: results.length,
    attached: results.reduce((n, r) => n + r.attached.length, 0),
    tagged: results.filter((r) => r.campaignSet).length,
    errors: results.filter((r) => r.error).map((r) => ({ product: r.product.title, error: r.error })),
    unmatched,
    results,
  };
}
