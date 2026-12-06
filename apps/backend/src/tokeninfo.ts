// Token info from CoinGecko's on-chain API: holder concentration and mint/freeze authority.
// Holders data is beta on CoinGecko; every field may be missing, so all are nullable.

export interface TokenSafety {
  holders: number | null;
  top10Pct: number | null; // % of supply held by the 10 largest wallets (includes CEX/treasury)
  mintAuthority: "revoked" | "active" | null;
  freezeAuthority: "revoked" | "active" | null;
  updatedAt: string | null;
  developerAddress: string | null; // token creator wallet, when CoinGecko knows it
}

const num = (v: unknown) => (v === null || v === undefined || v === "" || Number.isNaN(Number(v)) ? null : Number(v));

// CoinGecko reports "no" when the authority is renounced; anything else non-empty means it still exists.
function authority(v: unknown): "revoked" | "active" | null {
  if (v === null || v === undefined || v === "") return null;
  return String(v).toLowerCase() === "no" ? "revoked" : "active";
}

export function toSafety(info: any): TokenSafety | null {
  const a = info?.data?.attributes;
  if (!a) return null;
  return {
    holders: num(a.holders?.count),
    top10Pct: num(a.holders?.distribution_percentage?.top_10),
    mintAuthority: authority(a.mint_authority),
    freezeAuthority: authority(a.freeze_authority),
    updatedAt: typeof a.holders?.last_updated === "string" ? a.holders.last_updated : null,
    developerAddress: typeof a.developer_address === "string" && a.developer_address ? a.developer_address : null,
  };
}

export function logoFrom(info: any): string | null {
  const a = info?.data?.attributes;
  const url = a?.image_url ?? a?.image?.small;
  return typeof url === "string" && url.startsWith("https://") ? url : null;
}
