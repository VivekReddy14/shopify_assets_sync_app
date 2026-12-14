import { useEffect } from "react";
import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import { useFetcher, useLoaderData, useNavigate } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { listAssets, listCampaigns } from "../dam.server";
import {
  attachSingleAsset,
  findProductsBySkus,
  isExpired,
  launchCampaign,
} from "../asset-sync.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  const campaign = new URL(request.url).searchParams.get("campaign") ?? "";
  const assets = await listAssets(campaign || undefined);

  const productsBySku = await findProductsBySkus(admin, assets.map((a) => a.sku));

  // Which assets has THIS shop already attached?
  const links = await prisma.assetLink.findMany({
    where: { shop: session.shop },
    select: { assetId: true },
  });
  const attachedIds = new Set(links.map((l) => l.assetId));

  const rows = assets.map((a) => ({
    ...a,
    product: productsBySku[a.sku] ?? null,
    expired: isExpired(a),
    attached: attachedIds.has(a.id),
  }));

  return { campaign, campaigns: listCampaigns(), rows };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "attach");

  if (intent === "launch") {
    const campaign = String(form.get("campaign") ?? "");
    if (!listCampaigns().includes(campaign)) {
      return { ok: false, message: `Unknown campaign "${campaign}"` };
    }
    const summary = await launchCampaign(admin, session.shop, campaign);
    const ok = summary.errors.length === 0;
    return {
      ok,
      message: ok
        ? `${campaign} launched: ${summary.attached} images attached, ${summary.tagged} products tagged`
        : `${campaign} launched with ${summary.errors.length} error(s)`,
      summary,
    };
  }

  // Default: attach a single asset. Everything is re-validated server-side.
  return attachSingleAsset(admin, session.shop, String(form.get("assetId") ?? ""));
};

type Row = ReturnType<typeof useLoaderData<typeof loader>>["rows"][number];

function useToastResult(data: { ok: boolean; message: string } | undefined) {
  const shopify = useAppBridge();
  useEffect(() => {
    if (data) shopify.toast.show(data.message, { isError: !data.ok });
  }, [data, shopify]);
}

function AttachCell({ row }: { row: Row }) {
  const fetcher = useFetcher<typeof action>({ key: `attach-${row.id}` });
  useToastResult(fetcher.data);

  if (row.attached) return <s-badge tone="success">Attached</s-badge>;
  if (!row.product) return <>—</>;
  if (row.expired) return <s-badge tone="critical">Blocked</s-badge>;

  return (
    <s-button
      onClick={() => fetcher.submit({ intent: "attach", assetId: row.id }, { method: "POST" })}
      {...(fetcher.state !== "idle" ? { loading: true } : {})}
    >
      Attach
    </s-button>
  );
}

function LaunchCampaign({ campaign }: { campaign: string }) {
  const fetcher = useFetcher<typeof action>({ key: "launch" });
  useToastResult(fetcher.data);
  const summary = fetcher.data && "summary" in fetcher.data ? fetcher.data.summary : null;

  return (
    <s-stack gap="small">
      <s-stack direction="inline" gap="small">
        <s-button
          variant="primary"
          onClick={() => fetcher.submit({ intent: "launch", campaign }, { method: "POST" })}
          {...(fetcher.state !== "idle" ? { loading: true } : {})}
        >
          Launch {campaign}
        </s-button>
      </s-stack>
      <s-paragraph>
        Attaches every valid {campaign} image to its product and sets the
        product&apos;s custom.campaign metafield to {campaign}. Expired and
        already-attached images are skipped, so it is safe to run again.
      </s-paragraph>
      {summary && (
        <s-paragraph>
          {summary.products} products processed, {summary.attached} images attached,{" "}
          {summary.tagged} products tagged
          {summary.unmatched.length > 0 &&
            `, ${summary.unmatched.length} asset(s) with no product (${summary.unmatched.join(", ")})`}
          {summary.errors.length > 0 &&
            `. Errors: ${summary.errors.map((e) => `${e.product}: ${e.error}`).join("; ")}`}
        </s-paragraph>
      )}
    </s-stack>
  );
}

export default function Assets() {
  const { campaign, campaigns, rows } = useLoaderData<typeof loader>();
  const navigate = useNavigate();
  const matched = rows.filter((r) => r.product).length;
  const attached = rows.filter((r) => r.attached).length;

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
          {rows.length} assets, {matched} matched, {attached} attached
        </s-paragraph>
      </s-section>

      {campaign && (
        <s-section heading={`Launch ${campaign}`}>
          <LaunchCampaign campaign={campaign} />
        </s-section>
      )}

      <s-section>
        <s-table>
          <s-table-header-row>
            <s-table-header>Image</s-table-header>
            <s-table-header listSlot="primary">Alt text</s-table-header>
            <s-table-header>SKU</s-table-header>
            <s-table-header>Campaign</s-table-header>
            <s-table-header listSlot="secondary">Shopify product</s-table-header>
            <s-table-header>Usage rights</s-table-header>
            <s-table-header>Action</s-table-header>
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
                  {r.product ? r.product.title : <s-badge tone="warning">No product</s-badge>}
                </s-table-cell>
                <s-table-cell>
                  <s-badge tone={r.expired ? "critical" : "success"}>
                    {r.expired ? "Expired" : "Until"} {r.rightsExpiresAt}
                  </s-badge>
                </s-table-cell>
                <s-table-cell>
                  <AttachCell row={r} />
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
