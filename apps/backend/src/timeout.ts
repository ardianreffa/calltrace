// Per-part deadlines for /resolve. The extension gives up after ~9s, and Vercel functions should
// answer fast, so no single slow upstream (wallet paging, oEmbed, trades) can stall the card.

export class TimeoutError extends Error {}

export const PART_MS = {
  since: Number(process.env.PART_MS_SINCE ?? 5000),
  info: Number(process.env.PART_MS_INFO ?? 3500),
  timeline: Number(process.env.PART_MS_TIMELINE ?? 6000),
  frontRun: Number(process.env.PART_MS_FRONTRUN ?? 6000),
  firstBuyers: Number(process.env.PART_MS_FIRSTBUYERS ?? 6000),
  exit: Number(process.env.PART_MS_EXIT ?? 6000),
};

// Resolves or rejects like `p`, or rejects with TimeoutError after `ms`. `p` keeps running.
export function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TimeoutError(`${what} still loading, hover again in a few seconds`)), ms);
  });
  return Promise.race([p, deadline]).finally(() => clearTimeout(timer));
}
