import { put, get, list } from '@vercel/blob';
import {
  BusinessRecord,
  QrStandRecord,
  ReviewHistoryRecord,
  getJsonBusinesses,
  getJsonStands,
} from './jsonDb';

export interface BlobFeedbackRecord {
  id: string;
  businessId: string;
  businessSlug?: string;
  rating: number;
  customerName?: string | null;
  customerContact?: string | null;
  message: string;
  status: string;
  createdAt: string;
}

export function isBlobEnabled(): boolean {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);
}

async function readJsonFromBlob<T>(pathname: string): Promise<T | null> {
  if (!isBlobEnabled()) return null;
  try {
    const res = await get(pathname, { access: 'private', useCache: false });
    if (!res || res.statusCode !== 200 || !res.stream) return null;
    const text = await new Response(res.stream).text();
    return JSON.parse(text) as T;
  } catch (err) {
    console.warn(`Blob read warning (${pathname}):`, err);
    return null;
  }
}

async function writeJsonToBlob(pathname: string, data: unknown): Promise<void> {
  if (!isBlobEnabled()) return;
  await put(pathname, JSON.stringify(data), {
    access: 'private',
    allowOverwrite: true,
    addRandomSuffix: false,
    contentType: 'application/json',
  });
}

async function listPrefixJson<T>(prefix: string): Promise<T[]> {
  if (!isBlobEnabled()) return [];
  try {
    const pathnames: string[] = [];
    let cursor: string | undefined = undefined;
    do {
      const page: Awaited<ReturnType<typeof list>> = await list({ prefix, cursor, limit: 1000 });
      for (const blob of page.blobs) {
        pathnames.push(blob.pathname);
      }
      cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);

    if (pathnames.length === 0) return [];
    const items = await Promise.all(pathnames.map((p) => readJsonFromBlob<T>(p)));
    return (items as (T | null)[]).filter((item): item is T => item !== null);
  } catch (err) {
    console.warn(`Blob list warning (${prefix}):`, err);
    return [];
  }
}

// ─── Businesses ───────────────────────────────────────────────────────────────

export async function saveBusinessToBlob(record: BusinessRecord): Promise<void> {
  const docId = record.id || record.slug;
  await writeJsonToBlob(`db/businesses/${docId}.json`, record);
}

export async function getBusinessesFromBlob(): Promise<BusinessRecord[]> {
  const blobList = await listPrefixJson<BusinessRecord>('db/businesses/');
  const seedList = getJsonBusinesses();

  const merged = new Map<string, BusinessRecord>();
  for (const b of seedList) {
    merged.set(b.id, b);
  }
  for (const b of blobList) {
    merged.set(b.id, b);
  }

  return Array.from(merged.values()).sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
}

export async function getBusinessFromBlobById(id: string): Promise<BusinessRecord | null> {
  const cleanId = String(id).trim();
  const direct = await readJsonFromBlob<BusinessRecord>(`db/businesses/${cleanId}.json`);
  if (direct) return direct;

  const all = await getBusinessesFromBlob();
  return all.find((b) => b.id === cleanId || b.slug === cleanId) || null;
}

export async function getBusinessFromBlobBySlug(slug: string): Promise<BusinessRecord | null> {
  const all = await getBusinessesFromBlob();
  return all.find((b) => b.slug === slug) || null;
}

export async function getBusinessFromBlobByLoginId(loginId: string): Promise<BusinessRecord | null> {
  const clean = loginId.trim().toLowerCase();
  const normalized = clean.replace(/[^a-z0-9]/g, '');
  const all = await getBusinessesFromBlob();
  return (
    all.find((b) => {
      const bLogin = (b.loginId || '').toLowerCase();
      const bNorm = bLogin.replace(/[^a-z0-9]/g, '');
      const bSlugNorm = (b.slug || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      return bLogin === clean || bNorm === normalized || bSlugNorm === normalized;
    }) || null
  );
}

// ─── QR Stands ────────────────────────────────────────────────────────────────

export async function saveStandToBlob(stand: QrStandRecord): Promise<void> {
  await writeJsonToBlob(`db/stands/stand-${stand.standNumber}.json`, stand);
}

export async function getStandsFromBlob(): Promise<QrStandRecord[]> {
  const baseStands = getJsonStands();
  const blobStands = await listPrefixJson<QrStandRecord>('db/stands/');
  if (blobStands.length === 0) return baseStands;

  const standMap = new Map<number, QrStandRecord>();
  for (const s of baseStands) {
    standMap.set(s.standNumber, s);
  }
  for (const s of blobStands) {
    standMap.set(Number(s.standNumber), s);
  }
  return Array.from(standMap.values()).sort((a, b) => a.standNumber - b.standNumber);
}

// ─── Feedbacks ────────────────────────────────────────────────────────────────

export async function saveFeedbackToBlob(feedback: BlobFeedbackRecord): Promise<void> {
  await writeJsonToBlob(`db/feedbacks/${feedback.id}.json`, feedback);
}

export async function getFeedbacksFromBlob(businessId?: string, status?: string): Promise<BlobFeedbackRecord[]> {
  let listItems = await listPrefixJson<BlobFeedbackRecord>('db/feedbacks/');
  if (businessId && businessId !== 'ALL') {
    listItems = listItems.filter((f) => f.businessId === businessId);
  }
  if (status && status !== 'ALL') {
    listItems = listItems.filter((f) => f.status === status);
  }
  return listItems.sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
}

// ─── Review History ───────────────────────────────────────────────────────────

export async function saveReviewToBlob(record: ReviewHistoryRecord): Promise<void> {
  await writeJsonToBlob(`db/reviewHistory/${record.id}.json`, record);
}

export async function getReviewHistoryFromBlob(
  businessId: string,
  limitCount: number = 100
): Promise<ReviewHistoryRecord[]> {
  const items = await listPrefixJson<ReviewHistoryRecord>('db/reviewHistory/');
  return items
    .filter((r) => r.businessId === businessId)
    .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
    .slice(0, limitCount);
}
