import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData, useNavigate } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { listAssets, listCampaigns } from "../dam.server";

type MatchedProduct = { id: string; title: string; handle: string };

const VARIANTS_BY_SKU = `#graphql
  query VariantsBySku($query: String!, $first: Int!) {
    productVariants(first: $first, query: $query) {
      nodes { sku product { id title handle } }
    }
  }`;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin } = await authenticate.admin(request);
  const campaign = new URL(request.url).searchParams.get("campaign") ?? "";
  const assets = await listAssets(campaign || undefined);

  // One Shopify query for all SKUs on the page (chunk this if > ~50 SKUs)
  const skus = [...new Set(assets.map((a) => a.sku))];
  const productsBySku: Record<string, MatchedProduct> = {};
  if (skus.length) {
    const res = await admin.graphql(VARIANTS_BY_SKU, {
      variables: {
        query: skus.map((s) => `sku:${s}`).join(" OR "),
        first: Math.min(skus.length * 3, 100),
      },
    });
    const json = await res.json();
    const nodes: { sku: string | null; product: MatchedProduct }[] =
      json.data!.productVariants.nodes;
    for (const v of nodes) if (v.sku) productsBySku[v.sku] = v.product;
  }

  const today = new Date().toISOString().slice(0, 10);
  const rows = assets.map((a) => ({
    ...a,
    product: productsBySku[a.sku] ?? null,
    expired: a.rightsExpiresAt < today,
  }));

  return { campaign, campaigns: listCampaigns(), rows };
};

export default function Assets() {
  const { campaign, campaigns, rows } = useLoaderData<typeof loader>();
  const navigate = useNavigate();
  const matched = rows.filter((r) => r.product).length;

  return (
    <s-page heading="DAM assets">
      <s-section>
        <s-stack direction="inline" gap="small">
          {["", ...campaigns].map((c) => (
            <s-button
              key={c || "all"}
              variant={c === campaign ? "primary" : "secondary"}
              onClick={() => navigate(c ? `/app/assets?campaign=${c}` : "/app/assets")}
            >
              {c || "All"}
            </s-button>
          ))}
        </s-stack>
        <s-paragraph>
          {rows.length} assets, {matched} matched to Shopify products
        </s-paragraph>
      </s-section>

      <s-section>
        <s-table>
          <s-table-header-row>
            <s-table-header>Image</s-table-header>
            <s-table-header listSlot="primary">Alt text</s-table-header>
            <s-table-header>SKU</s-table-header>
            <s-table-header>Campaign</s-table-header>
            <s-table-header listSlot="secondary">Shopify product</s-table-header>
            <s-table-header>Usage rights</s-table-header>
          </s-table-header-row>
          <s-table-body>
            {rows.map((r) => (
              <s-table-row key={r.id}>
                <s-table-cell>
                  <s-thumbnail src={r.url} alt={r.alt} size="small" />
                </s-table-cell>
                <s-table-cell>{r.alt}</s-table-cell>
                <s-table-cell>{r.sku}</s-table-cell>
                <s-table-cell>{r.campaign}</s-table-cell>
                <s-table-cell>
                  {r.product ? (
                    r.product.title
                  ) : (
                    <s-badge tone="warning">No product</s-badge>
                  )}
                </s-table-cell>
                <s-table-cell>
                  <s-badge tone={r.expired ? "critical" : "success"}>
                    {r.expired ? "Expired" : "Until"} {r.rightsExpiresAt}
                  </s-badge>
                </s-table-cell>
              </s-table-row>
            ))}
          </s-table-body>
        </s-table>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);