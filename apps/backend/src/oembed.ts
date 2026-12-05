// Free tweet lookup through X's public oEmbed endpoint (no API key, no paid X API).
// Used to confirm who really wrote a tweet and what it says, so a client cannot claim
// someone else's tweet id as a call, and so users can submit an earlier call by URL.

import { createHash } from "node:crypto";

type Fetch = typeof fetch;

export interface OEmbedTweet {
  status: "ok" | "not_found" | "error";
  handle: string | null; // real author, from author_url
  text: string | null; // tweet text, tags stripped
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", apos: "'", nbsp: " ", mdash: "—" };

export function htmlToText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
      const k = e.toLowerCase();
      if (k.startsWith("#x")) return String.fromCodePoint(parseInt(k.slice(2), 16));
      if (k.startsWith("#") && k !== "#39") return String.fromCodePoint(Number(k.slice(1)));
      return ENTITIES[k] ?? m;
    });
}

// Same normalisation as the extension: lowercase, links removed, whitespace collapsed.
export function normaliseText(text: string): string {
  return text.toLowerCase().replace(/https?:\/\/\S+/g, "").replace(/pic\.(twitter|x)\.com\/\S+/g, "").replace(/\s+/g, " ").trim();
}

export const textHash = (text: string) => createHash("sha256").update(normaliseText(text)).digest("hex");

export async function fetchTweet(handle: string, tweetId: string, fetchImpl: Fetch = fetch): Promise<OEmbedTweet> {
  const target = `https://twitter.com/${encodeURIComponent(handle)}/status/${tweetId}`;
  const url = `https://publish.twitter.com/oembed?omit_script=1&dnt=true&url=${encodeURIComponent(target)}`;
  try {
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(6_000) });
    if (res.status === 404) return { status: "not_found", handle: null, text: null };
    if (!res.ok) {
      console.warn(`[calltrace] X oEmbed ${res.status} for tweet ${tweetId}`);
      return { status: "error", handle: null, text: null };
    }
    const body = (await res.json()) as { author_url?: string; html?: string };
    const author = body.author_url?.match(/(?:twitter|x)\.com\/([A-Za-z0-9_]{1,15})\/?$/)?.[1] ?? null;
    const p = body.html?.match(/<p[^>]*>([\s\S]*?)<\/p>/i)?.[1];
    return { status: "ok", handle: author, text: p ? htmlToText(p) : null };
  } catch (err) {
    console.warn(`[calltrace] X oEmbed failed for tweet ${tweetId}:`, err instanceof Error ? err.message : err);
    return { status: "error", handle: null, text: null };
  }
}

// true = the claimed handle wrote it; false = someone else did, or it is deleted or private;
// null = could not check right now (leave the call as it is).
export async function verifyAuthor(handle: string, tweetId: string, fetchImpl: Fetch = fetch): Promise<boolean | null> {
  const t = await fetchTweet(handle, tweetId, fetchImpl);
  if (t.status === "error") return null;
  if (t.status === "not_found") return false;
  return t.handle !== null && t.handle.toLowerCase() === handle.toLowerCase();
}

export const TWEET_URL = /^https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/([A-Za-z0-9_]{1,15})\/status\/(\d{15,20})(?:[/?#].*)?$/;
