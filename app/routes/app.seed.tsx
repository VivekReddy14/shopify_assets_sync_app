import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import { useFetcher } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";

type SeedProduct = {
  handle: string;
  title: string;
  sku: string;
  productType: string;
  price: string;
  tags: string[];
};

const SEED: SeedProduct[] = [
  { handle: "linen-relaxed-shirt", title: "Linen Relaxed Shirt", sku: "AS-1001", productType: "Shirts", price: "49.99", tags: ["SS26"] },
  { handle: "cotton-crew-tee", title: "Cotton Crew Tee", sku: "AS-1002", productType: "T-Shirts", price: "19.99", tags: ["SS26"] },
  { handle: "denim-mini-skirt", title: "Denim Mini Skirt", sku: "AS-1003", productType: "Skirts", price: "39.99", tags: ["SS26"] },
  { handle: "board-shorts", title: "Board Shorts", sku: "AS-1004", productType: "Shorts", price: "34.99", tags: ["SS26"] },
  { handle: "straw-bucket-hat", title: "Straw Bucket Hat", sku: "AS-1005", productType: "Accessories", price: "24.99", tags: ["SS26"] },
  { handle: "rib-tank-top", title: "Rib Tank Top", sku: "AS-1006", productType: "Tops", price: "14.99", tags: ["SS26"] },
  { handle: "wool-blend-coat", title: "Wool Blend Coat", sku: "AS-2001", productType: "Jackets", price: "129.99", tags: ["AW26"] },
  { handle: "chunky-knit-jumper", title: "Chunky Knit Jumper", sku: "AS-2002", productType: "Knitwear", price: "59.99", tags: ["AW26"] },
  { handle: "fleece-trackpants", title: "Fleece Trackpants", sku: "AS-2003", productType: "Pants", price: "44.99", tags: ["AW26"] },
  { handle: "everyday-socks-3pk", title: "Everyday Socks 3 Pack", sku: "AS-3001", productType: "Accessories", price: "12.99", tags: ["CORE"] },
];

const PRODUCT_SET = `#graphql
  mutation SeedProduct($identifier: ProductSetIdentifiers, $input: ProductSetInput!) {
    productSet(identifier: $identifier, input: $input, synchronous: true) {
      product { id handle title }
      userErrors { field message code }
    }
  }`;

const FIND_COLLECTION = `#graphql
  query FindCollection($query: String!) {
    collections(first: 1, query: $query) { nodes { id title } }
  }`;

const CREATE_COLLECTION = `#graphql
  mutation CreateSmartCollection($collection: CollectionCreateInput!) {
    collectionCreate(collection: $collection) {
      collection { id title handle }
      userErrors { field message }
    }
  }`;

const PUBLICATIONS = `#graphql
  query Publications {
    publications(first: 20) {
      nodes { id name catalog { title } }
    }
  }`;

const PUBLISH = `#graphql
  mutation Publish($id: ID!, $input: [PublicationInput!]!) {
    publishablePublish(id: $id, input: $input) {
      userErrors { field message }
    }
  }`;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  await authenticate.admin(request);
  return null;
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { admin } = await authenticate.admin(request);

  // 1. Upsert products (by handle => safe to run repeatedly)
  const products = [];
  for (const p of SEED) {
    const res = await admin.graphql(PRODUCT_SET, {
      variables: {
        identifier: { handle: p.handle },
        input: {
          handle: p.handle,
          title: p.title,
          productType: p.productType,
          vendor: "Asset Sync Demo",
          status: "ACTIVE",
          tags: p.tags,
          productOptions: [{ name: "Title", values: [{ name: "Default Title" }] }],
          variants: [
            {
              optionValues: [{ optionName: "Title", name: "Default Title" }],
              price: p.price,
              sku: p.sku,
            },
          ],
        },
      },
    });
    const json = await res.json();
    const { product, userErrors } = json.data!.productSet!;
    products.push({ sku: p.sku, id: product?.id ?? null, errors: userErrors });
  }

  // 2. Create the smart collection once
  const findRes = await admin.graphql(FIND_COLLECTION, {
    variables: { query: "title:'Summer 26'" },
  });
  const existing = (await findRes.json()).data!.collections.nodes[0];

  let collection = existing ?? null;
  let collectionErrors: unknown[] = [];
  if (!existing) {
    const createRes = await admin.graphql(CREATE_COLLECTION, {
      variables: {
        collection: {
          title: "Summer 26",
          sources: [
            {
              source: {
                title: "Products tagged SS26",
                inclusion: {
                  matchType: "ALL",
                  conditions: [
                    { productTag: { relation: "TAGGED_WITH", values: ["SS26"], matchType: "ANY" } },
                  ],
                },
              },
            },
          ],
        },
      },
    });
    const created = (await createRes.json()).data!.collectionCreate!;
    collection = created.collection;
    collectionErrors = created.userErrors;
  }

  // 3. Publish products + collection to the Online Store channel
  //    (productSet can't publish; status ACTIVE != visible in a channel)
  const pubRes = await admin.graphql(PUBLICATIONS);
  type Pub = { id: string; name: string; catalog: { title: string } | null };
  const pubs: Pub[] = (await pubRes.json()).data!.publications.nodes;
  // Publication.name is deprecated in 2026-07; catalog.title looks like
  // "Channel Catalog <id> for Online Store", so match its suffix first.
  const onlineStore = pubs.find(
    (p) =>
      p.catalog?.title.endsWith(" for Online Store") || p.name === "Online Store",
  );

  const publishErrors: unknown[] = [];
  if (onlineStore) {
    const ids = [
      ...products.map((p) => p.id),
      collection?.id,
    ].filter((id): id is string => Boolean(id));

    for (const id of ids) {
      const res = await admin.graphql(PUBLISH, {
        variables: { id, input: [{ publicationId: onlineStore.id }] },
      });
      const errs = (await res.json()).data!.publishablePublish!.userErrors;
      if (errs.length) publishErrors.push({ id, errs });
    }
  }

  return {
    products,
    collection,
    collectionErrors,
    collectionExisted: !!existing,
    onlineStore: onlineStore ?? null,
    publications: pubs,
    publishErrors,
  };
};

export default function Seed() {
  const fetcher = useFetcher<typeof action>();
  const busy = fetcher.state !== "idle";

  return (
    <s-page heading="Seed demo data">
      <s-section heading="Products + Summer 26 collection">
        <s-paragraph>
          Upserts 10 products by handle (safe to run twice) and creates a smart
          collection of every product tagged SS26.
        </s-paragraph>
        <s-button
          variant="primary"
          onClick={() => fetcher.submit({}, { method: "POST" })}
          {...(busy ? { loading: true } : {})}
        >
          Seed products
        </s-button>
      </s-section>

      {fetcher.data && (
        <s-section heading="Result">
          <pre style={{ whiteSpace: "pre-wrap" }}>
            {JSON.stringify(fetcher.data, null, 2)}
          </pre>
        </s-section>
      )}
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);