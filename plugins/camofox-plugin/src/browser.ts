import { randomUUID } from "node:crypto";

const browser = "http://127.0.0.1:9377";

export async function renderPages(pages: readonly string[]) {
  const userId = `amy-brief-${randomUUID()}`;
  const query = `?userId=${userId}`;
  const snapshots: { requestedUrl: string; url: string; snapshot: string }[] = [];

  try {
    for (const page of pages) {
      const tab = await browserRequest<{ tabId: string }>("/tabs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId, sessionKey: userId, url: page }),
      });
      const tabPath = `/tabs/${encodeURIComponent(tab.tabId)}`;
      await browserRequest(`${tabPath}/wait`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId, timeout: 8_000 }),
      });
      const snapshot = await browserRequest<{ url: string; snapshot: string }>(
        `${tabPath}/snapshot${query}`,
      );
      if (snapshot.snapshot?.trim()) snapshots.push({ requestedUrl: page, ...snapshot });
    }
  } catch (error) {
    console.warn(`Camofox não concluiu a consulta de disponibilidade: ${String(error)}`);
  } finally {
    await fetch(`${browser}/sessions/${userId}`, {
      method: "DELETE",
      signal: AbortSignal.timeout(3_000),
    }).catch(() => undefined);
  }

  return snapshots;
}

async function browserRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(`${browser}${path}`, {
    ...options,
    signal: AbortSignal.timeout(25_000),
  });
  if (!response.ok) throw new Error(`Camofox HTTP ${response.status}`);
  return await response.json() as T;
}
