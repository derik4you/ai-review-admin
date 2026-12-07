import { db } from './firebase';
import {
  collection, getDocs, doc, setDoc, query, where, getDoc, updateDoc, getCountFromServer, orderBy, limit
} from 'firebase/firestore';
import {
  getJsonBusinesses, saveJsonBusiness, getJsonStands, saveJsonStands,
  BusinessRecord, QrStandRecord, BusinessAiProfile, ReviewHistoryRecord, CompetitorInsightRecord
} from './jsonDb';
import {
  isBlobEnabled,
  saveBusinessToBlob,
  getBusinessesFromBlob,
  getBusinessFromBlobById,
  getBusinessFromBlobBySlug,
  getBusinessFromBlobByLoginId,
  saveStandToBlob,
  getStandsFromBlob,
  saveFeedbackToBlob,
  getFeedbacksFromBlob,
  saveReviewToBlob,
  getReviewHistoryFromBlob,
} from './blobDb';

export type { BusinessRecord, QrStandRecord, BusinessAiProfile, ReviewHistoryRecord, CompetitorInsightRecord };

export interface FeedbackRecord {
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

let firestoreDeniedUntil = 0;

function shouldTryFirestore(): boolean {
  if (isBlobEnabled() && process.env.USE_FIRESTORE_PRIMARY !== 'true') return false;
  return Date.now() > firestoreDeniedUntil;
}

function handleFirestoreErr(err: any) {
  if (err?.code === 'permission-denied') {
    firestoreDeniedUntil = Date.now() + 5 * 60 * 1000;
  }
}

// ─────────────────────────────────────────────
// Get a single business by its loginId (with flexible match)
// ─────────────────────────────────────────────
export async function getBusinessByLoginId(loginId: string): Promise<BusinessRecord | null> {
  const clean = loginId.trim().toLowerCase();
  const normalized = clean.replace(/[^a-z0-9]/g, '');

  if (shouldTryFirestore()) {
    try {
      const colRef = collection(db, 'businesses');
      const q = query(colRef, where('loginId', '==', clean));
      const snapshot = await getDocs(q);
      if (!snapshot.empty) {
        const d = snapshot.docs[0];
        const data = d.data();
        return formatBusinessDoc(d.id, data);
      }

      // Secondary scan across businesses to match normalized loginId or slug
      const allDocs = await getDocs(colRef);
      for (const d of allDocs.docs) {
        const data = d.data();
        const docLogin = (data.loginId || '').toLowerCase().replace(/[^a-z0-9]/g, '');
        const docSlug = (data.slug || '').toLowerCase().replace(/[^a-z0-9]/g, '');
        if (docLogin === normalized || docSlug === normalized) {
          return formatBusinessDoc(d.id, data);
        }
      }
    } catch (err) {
      handleFirestoreErr(err);
      console.warn('getBusinessByLoginId warning:', err);
    }
  }

  if (isBlobEnabled()) {
    const blobBiz = await getBusinessFromBlobByLoginId(clean);
    if (blobBiz) return formatBusinessDoc(blobBiz.id, blobBiz);
  }

  // Fallback: check local JSON cache
  const jsonBusinesses = getJsonBusinesses();
  return (
    jsonBusinesses.find(
      (b) =>
        (b as any).loginId === clean ||
        ((b as any).loginId || '').replace(/[^a-z0-9]/g, '') === normalized
    ) || null
  );
}

// ─────────────────────────────────────────────
// Check whether a loginId is already taken
// ─────────────────────────────────────────────
export async function checkLoginIdExists(loginId: string): Promise<boolean> {
  const clean = loginId.trim().toLowerCase();
  if (shouldTryFirestore()) {
    try {
      const colRef = collection(db, 'businesses');
      const q = query(colRef, where('loginId', '==', clean));
      const snapshot = await getDocs(q);
      if (!snapshot.empty) return true;
    } catch (err) {
      handleFirestoreErr(err);
      console.warn('checkLoginIdExists warning:', err);
    }
  }
  if (isBlobEnabled()) {
    const blobBiz = await getBusinessFromBlobByLoginId(clean);
    if (blobBiz && (blobBiz.loginId || '').toLowerCase() === clean) return true;
  }
  const jsonBusinesses = getJsonBusinesses();
  return jsonBusinesses.some((b) => (b as any).loginId === clean);
}

// ─────────────────────────────────────────────
// Get a single business document by its Firestore doc ID
// ─────────────────────────────────────────────
export async function getBusinessById(id: string): Promise<BusinessRecord | null> {
  const cleanId = String(id).trim();
  if (shouldTryFirestore()) {
    try {
      const docRef = doc(db, 'businesses', cleanId);
      const snapshot = await getDoc(docRef);
      if (snapshot.exists()) {
        return formatBusinessDoc(snapshot.id, snapshot.data());
      }

      // Look by field id or slug
      const colRef = collection(db, 'businesses');
      const q = query(colRef, where('id', '==', cleanId));
      const snap = await getDocs(q);
      if (!snap.empty) {
        return formatBusinessDoc(snap.docs[0].id, snap.docs[0].data());
      }
    } catch (err) {
      handleFirestoreErr(err);
      console.warn('getBusinessById warning:', err);
    }
  }

  if (isBlobEnabled()) {
    const blobBiz = await getBusinessFromBlobById(cleanId);
    if (blobBiz) return formatBusinessDoc(blobBiz.id, blobBiz);
  }

  const jsonBusinesses = getJsonBusinesses();
  return jsonBusinesses.find((b) => b.id === cleanId) || null;
}

// ─────────────────────────────────────────────
// Get a single business by slug
// ─────────────────────────────────────────────
export async function getBusinessBySlug(slug: string): Promise<BusinessRecord | null> {
  if (shouldTryFirestore()) {
    try {
      const colRef = collection(db, 'businesses');
      const q = query(colRef, where('slug', '==', slug));
      const snapshot = await getDocs(q);
      if (!snapshot.empty) {
        const d = snapshot.docs[0];
        return formatBusinessDoc(d.id, d.data());
      }
    } catch (err) {
      handleFirestoreErr(err);
      console.warn('getBusinessBySlug warning:', err);
    }
  }
  if (isBlobEnabled()) {
    const blobBiz = await getBusinessFromBlobBySlug(slug);
    if (blobBiz) return formatBusinessDoc(blobBiz.id, blobBiz);
  }
  const jsonBusinesses = getJsonBusinesses();
  return jsonBusinesses.find((b) => b.slug === slug) || null;
}

// ─────────────────────────────────────────────
// Get ALL businesses
// ─────────────────────────────────────────────
export async function getBusinessesFromFirebase(): Promise<BusinessRecord[]> {
  if (shouldTryFirestore()) {
    try {
      const colRef = collection(db, 'businesses');
      const snapshot = await getDocs(colRef);
      const fbList: BusinessRecord[] = [];

      snapshot.forEach((d) => {
        fbList.push(formatBusinessDoc(d.id, d.data()));
      });

      if (fbList.length > 0) {
        fbList.forEach((b) => saveJsonBusiness(b));
        return fbList;
      }
    } catch (err) {
      handleFirestoreErr(err);
      console.warn('Firebase getBusinesses warning:', err);
    }
  }
  if (isBlobEnabled()) {
    const blobList = await getBusinessesFromBlob();
    if (blobList.length > 0) {
      return blobList.map((b) => formatBusinessDoc(b.id, b));
    }
  }
  return getJsonBusinesses();
}

function sanitizeForFirestore(obj: any): any {
  if (obj === undefined) return null;
  if (obj === null || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) return obj.map(sanitizeForFirestore);
  
  const clean: Record<string, any> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) {
      clean[key] = sanitizeForFirestore(value);
    }
  }
  return clean;
}

// ─────────────────────────────────────────────
// Save / update a business document (stores assigned stands inside doc)
// ─────────────────────────────────────────────
export async function saveBusinessToFirebase(record: BusinessRecord): Promise<void> {
  saveJsonBusiness(record);

  let blobSaved = false;
  if (isBlobEnabled()) {
    try {
      await saveBusinessToBlob(record);
      blobSaved = true;
    } catch (blobErr) {
      console.warn('Blob saveBusiness warning:', blobErr);
    }
  }

  if (shouldTryFirestore()) {
    try {
      const docId = record.id || record.slug;
      const docRef = doc(db, 'businesses', docId);
      const cleanRecord = sanitizeForFirestore(record);
      await setDoc(docRef, cleanRecord, { merge: true });
    } catch (err: any) {
      handleFirestoreErr(err);
      console.warn('Firebase saveBusiness warning:', err);
      if (process.env.VERCEL && !blobSaved) {
        throw new Error(
          `Database save failed (${err?.code || 'firestore-error'}). Ensure Firestore rules or Blob storage are configured.`
        );
      }
    }
  } else if (process.env.VERCEL && !blobSaved) {
    throw new Error('Database save failed: Blob storage write failed.');
  }
}

// ─────────────────────────────────────────────
// QR Stands helpers: Read from Firestore qr_stands collection
// ─────────────────────────────────────────────
export async function getStandsFromFirebase(): Promise<QrStandRecord[]> {
  const baseStands = getJsonStands();
  if (shouldTryFirestore()) {
    try {
      const colRef = collection(db, 'qr_stands');
      const snapshot = await getDocs(colRef);
      const fbStands: QrStandRecord[] = [];

      snapshot.forEach((d) => {
        const data = d.data();
        fbStands.push({
          standNumber: Number(data.standNumber),
          status: (data.status === 'ASSIGNED' ? 'ASSIGNED' : 'UNASSIGNED') as 'ASSIGNED' | 'UNASSIGNED',
          businessId: data.businessId || null,
          businessName: data.businessName || null,
          businessSlug: data.businessSlug || null,
          updatedAt: data.updatedAt || new Date().toISOString(),
        });
      });

      const maxStand = Math.max(100, ...baseStands.map((s) => s.standNumber), ...fbStands.map((s) => s.standNumber));
      const standMap = new Map<number, QrStandRecord>();

      for (let i = 1; i <= maxStand; i++) {
        const existing = baseStands.find((s) => s.standNumber === i);
        standMap.set(i, existing || {
          standNumber: i,
          status: 'UNASSIGNED',
          businessId: null,
          businessName: null,
          businessSlug: null,
          updatedAt: new Date().toISOString(),
        });
      }

      fbStands.forEach((fbStand) => {
        standMap.set(fbStand.standNumber, fbStand);
      });

      const merged = Array.from(standMap.values()).sort((a, b) => a.standNumber - b.standNumber);
      saveJsonStands(merged);
      return merged;
    } catch (err) {
      handleFirestoreErr(err);
      console.warn('Firebase getStands warning:', err);
    }
  }
  if (isBlobEnabled()) {
    return getStandsFromBlob();
  }
  return baseStands;
}

// ─────────────────────────────────────────────
// Update Stand in Firestore (stores QR stand in qr_stands AND in business doc)
// ─────────────────────────────────────────────
export async function updateStandInFirebase(
  standNumber: number,
  businessId: string | null,
  businessName?: string | null,
  businessSlug?: string | null
): Promise<void> {
  const isUnbind = !businessId || businessId === 'UNBIND' || businessId === 'null';

  const updateData: QrStandRecord = {
    standNumber,
    status: isUnbind ? 'UNASSIGNED' : 'ASSIGNED',
    businessId: isUnbind ? null : businessId,
    businessName: isUnbind ? null : businessName || null,
    businessSlug: isUnbind ? null : businessSlug || null,
    updatedAt: new Date().toISOString(),
  };

  const currentStands = getJsonStands();
  const updatedList: QrStandRecord[] = currentStands.map((s) => {
    if (s.standNumber === standNumber) {
      return { ...s, ...updateData };
    }
    return s;
  });
  saveJsonStands(updatedList);

  if (isBlobEnabled()) {
    try {
      await saveStandToBlob(updateData);
      if (!isUnbind && businessId) {
        const existingBiz = await getBusinessById(businessId);
        if (existingBiz) {
          await saveBusinessToBlob({
            ...existingBiz,
            assignedStandNumber: standNumber,
            assignedStandUrl: `/q/${standNumber}`,
          });
        }
      }
    } catch (blobErr) {
      console.warn('Blob updateStand warning:', blobErr);
    }
  }

  try {
    // 1. Save to Firestore qr_stands collection
    const standDocRef = doc(db, 'qr_stands', `stand-${standNumber}`);
    await setDoc(standDocRef, updateData, { merge: true });

    // 2. Also update the business document with its assigned stand
    if (!isUnbind && businessId) {
      const bizDocRef = doc(db, 'businesses', businessId);
      await setDoc(
        bizDocRef,
        {
          assignedStandNumber: standNumber,
          assignedStandUrl: `/q/${standNumber}`,
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      );
    }
  } catch (err) {
    console.warn('Firebase updateStand warning:', err);
  }
}

// Helper to format Firestore Business document
function formatBusinessDoc(docId: string, data: any): BusinessRecord {
  let parsedReviewTags: string[] | undefined = undefined;
  if (Array.isArray(data.reviewTags)) {
    parsedReviewTags = data.reviewTags;
  } else if (typeof data.reviewTags === 'string') {
    try { parsedReviewTags = JSON.parse(data.reviewTags); } catch {}
  }

  return {
    id: data.id || docId,
    loginId: data.loginId || '',
    passwordHash: data.passwordHash || '',
    name: data.name,
    slug: data.slug,
    category: data.category || 'General Store',
    city: data.city || null,
    area: data.area || null,
    landmark: data.landmark || null,
    location: data.location || null,
    locationContext: data.locationContext || (data.city || data.area || data.landmark ? { city: data.city, area: data.area, landmark: data.landmark } : null),
    description: data.description || null,
    services: data.services || null,
    website: data.website || null,
    instagram: data.instagram || null,
    googleReviewUrl: data.googleReviewUrl || null,
    googlePlaceId: data.googlePlaceId || null,
    positiveTags: data.positiveTags || JSON.stringify(['Great Service', 'Friendly Staff']),
    reviewTags: parsedReviewTags,
    keywords: data.keywords || '',
    aiProfile: data.aiProfile || null,
    aiLength: data.aiLength || 'MEDIUM',
    aiLanguage: data.aiLanguage || 'English',
    aiTone: data.aiTone || 'Enthusiastic',
    aiHumanize: data.aiHumanize !== false,
    aiCustomPrompt: data.aiCustomPrompt || null,
    assignedStandNumber: data.assignedStandNumber || null,
    assignedStandUrl: data.assignedStandUrl || null,
    createdAt: data.createdAt || new Date().toISOString(),
    ownerName: data.ownerName || null,
    ownerEmail: data.ownerEmail || null,
    profileCompleted: data.profileCompleted !== false,
    hasAiProfile: !!(data.aiProfile && data.aiProfile.businessPersonality),
    // Admin lifecycle fields — existing documents without status default to ACTIVE
    status: data.status || 'ACTIVE',
    customerFlowEnabled: data.customerFlowEnabled !== false, // true by default
    adminNotes: data.adminNotes || null,
    approvedAt: data.approvedAt || null,
    approvedBy: data.approvedBy || null,
    rejectedAt: data.rejectedAt || null,
    rejectedReason: data.rejectedReason || null,
    suspendedAt: data.suspendedAt || null,
    suspendedBy: data.suspendedBy || null,
    suspendedReason: data.suspendedReason || null,
    archivedAt: data.archivedAt || null,
    archivedBy: data.archivedBy || null,
    normalizedCategory: data.normalizedCategory || null,
    needsAiRegeneration: data.needsAiRegeneration === true,
    needsTagRegeneration: data.needsTagRegeneration === true,
  } as BusinessRecord;
}

// ─────────────────────────────────────────────
// Business AI Profile helper
// ─────────────────────────────────────────────
export async function saveBusinessAiProfile(
  businessId: string,
  aiProfile: BusinessAiProfile,
  reviewTags?: string[]
): Promise<void> {
  if (isBlobEnabled()) {
    try {
      const existing = await getBusinessById(businessId);
      if (existing) {
        await saveBusinessToBlob({
          ...existing,
          aiProfile,
          ...(reviewTags && reviewTags.length > 0
            ? { reviewTags, positiveTags: JSON.stringify(reviewTags) }
            : {}),
        });
      }
    } catch (blobErr) {
      console.warn('Blob saveBusinessAiProfile warning:', blobErr);
    }
  }

  if (shouldTryFirestore()) {
    try {
      const docRef = doc(db, 'businesses', businessId);
      const updatePayload: any = {
        aiProfile,
        updatedAt: new Date().toISOString(),
      };
      if (reviewTags && reviewTags.length > 0) {
        updatePayload.reviewTags = reviewTags;
        updatePayload.positiveTags = JSON.stringify(reviewTags);
      }
      await setDoc(docRef, updatePayload, { merge: true });

      // Also update local JSON cache
      const existing = await getBusinessById(businessId);
      if (existing) {
        saveJsonBusiness({
          ...existing,
          aiProfile,
          ...(reviewTags ? { reviewTags, positiveTags: JSON.stringify(reviewTags) } : {}),
        });
      }
    } catch (err) {
      handleFirestoreErr(err);
      console.warn('saveBusinessAiProfile warning:', err);
    }
  }
}

// ─────────────────────────────────────────────
// Feedbacks helpers
// ─────────────────────────────────────────────
export async function getFeedbacksFromFirebase(businessId?: string, status?: string): Promise<FeedbackRecord[]> {
  if (shouldTryFirestore()) {
    try {
      const colRef = collection(db, 'feedbacks');
      let q = query(colRef);
      if (businessId && businessId !== 'ALL') {
        q = query(colRef, where('businessId', '==', businessId));
      }
      if (status && status !== 'ALL') {
        q = query(colRef, where('status', '==', status));
      }
      const snapshot = await getDocs(q);
      const list: FeedbackRecord[] = [];
      snapshot.forEach((d) => {
        const data = d.data();
        list.push({
          id: data.id || d.id,
          businessId: data.businessId,
          businessSlug: data.businessSlug,
          rating: Number(data.rating),
          customerName: data.customerName || null,
          customerContact: data.customerContact || null,
          message: data.message || '',
          status: data.status || 'UNRESOLVED',
          createdAt: data.createdAt || new Date().toISOString(),
        });
      });
      return list;
    } catch (err) {
      handleFirestoreErr(err);
      console.warn('getFeedbacksFromFirebase warning:', err);
    }
  }
  if (isBlobEnabled()) {
    return getFeedbacksFromBlob(businessId, status);
  }
  return [];
}

export async function saveFeedbackToFirebase(feedback: FeedbackRecord): Promise<void> {
  if (isBlobEnabled()) {
    try {
      await saveFeedbackToBlob(feedback);
    } catch (blobErr) {
      console.warn('Blob saveFeedback warning:', blobErr);
    }
  }
  if (shouldTryFirestore()) {
    try {
      const docRef = doc(db, 'feedbacks', feedback.id);
      await setDoc(docRef, feedback, { merge: true });
    } catch (err) {
      handleFirestoreErr(err);
      console.warn('saveFeedbackToFirebase warning:', err);
    }
  }
}

// ─────────────────────────────────────────────
// Review History helpers
// ─────────────────────────────────────────────
export async function saveReviewToHistory(reviewRecord: ReviewHistoryRecord): Promise<void> {
  if (isBlobEnabled()) {
    try {
      await saveReviewToBlob(reviewRecord);
    } catch (blobErr) {
      console.warn('Blob saveReviewToHistory warning:', blobErr);
    }
  }
  if (shouldTryFirestore()) {
    try {
      const docRef = doc(db, 'reviewHistory', reviewRecord.id);
      await setDoc(docRef, reviewRecord, { merge: true });
    } catch (err) {
      handleFirestoreErr(err);
      console.warn('saveReviewToHistory warning:', err);
    }
  }
}

export async function updateReviewHistoryStatus(
  reviewId: string,
  status: 'generated' | 'copied' | 'redirected'
): Promise<void> {
  if (shouldTryFirestore()) {
    try {
      const docRef = doc(db, 'reviewHistory', reviewId);
      await updateDoc(docRef, { status, updatedAt: new Date().toISOString() });
    } catch (err) {
      handleFirestoreErr(err);
      console.warn('updateReviewHistoryStatus warning:', err);
    }
  }
}

export async function getReviewHistory(businessId: string, limitCount: number = 100): Promise<ReviewHistoryRecord[]> {
  if (shouldTryFirestore()) {
    try {
      const colRef = collection(db, 'reviewHistory');
      const q = query(colRef, where('businessId', '==', businessId));
      const snapshot = await getDocs(q);
      const list: ReviewHistoryRecord[] = [];
      snapshot.forEach((d) => {
        const data = d.data();
        list.push({
          id: data.id || d.id,
          businessId: data.businessId,
          businessSlug: data.businessSlug,
          businessName: data.businessName,
          generatedReview: data.generatedReview,
          selectedTags: Array.isArray(data.selectedTags) ? data.selectedTags : [],
          rating: Number(data.rating) || 5,
          language: data.language || 'English',
          customNotes: data.customNotes || '',
          timestamp: data.timestamp || new Date().toISOString(),
          status: data.status || 'generated',
        });
      });

      // Sort in memory by timestamp descending
      list.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
      return list.slice(0, limitCount);
    } catch (err) {
      handleFirestoreErr(err);
      console.warn('getReviewHistory warning:', err);
    }
  }
  if (isBlobEnabled()) {
    return getReviewHistoryFromBlob(businessId, limitCount);
  }
  return [];
}


export function sanitizeBusinessRecord(biz: any): BusinessRecord {
  if (!biz) return biz;
  const copy = { ...biz };
  delete copy.password;
  delete copy.passwordHash;
  delete copy.ownerPasswordHash;
  delete copy.token;
  delete copy.apiKey;
  delete copy.secret;
  return copy as BusinessRecord;
}

export interface PaginatedBusinessesQuery {
  page?: number;
  limit?: number;
  status?: string;
  category?: string;
  search?: string;
  sortBy?: 'createdAt' | 'name' | 'rating' | string;
  sortOrder?: 'asc' | 'desc';
}

export interface PaginatedBusinessesResult {
  businesses: BusinessRecord[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasMore: boolean;
  };
  counts: {
    all: number;
    pending: number;
    active: number;
    suspended: number;
    rejected: number;
    archived: number;
  };
}

export async function getPaginatedBusinessesFromFirebase(
  options: PaginatedBusinessesQuery = {}
): Promise<PaginatedBusinessesResult> {
  const page = Math.max(1, Number(options.page) || 1);
  const limitNum = Math.min(100, Math.max(1, Number(options.limit) || 25));
  const search = (options.search || '').trim().toLowerCase();
  const statusFilter = (options.status || 'ALL').toUpperCase();
  const categoryFilter = options.category || 'ALL';
  const sortBy = options.sortBy || 'createdAt';
  const sortOrder = options.sortOrder || 'desc';

  const computeCountsFromList = (list: any[]) => ({
    all: list.length,
    pending: list.filter((b: any) => (b.status || 'ACTIVE').toUpperCase() === 'PENDING').length,
    active: list.filter((b: any) => (b.status || 'ACTIVE').toUpperCase() === 'ACTIVE').length,
    suspended: list.filter((b: any) => (b.status || 'ACTIVE').toUpperCase() === 'SUSPENDED').length,
    rejected: list.filter((b: any) => (b.status || 'ACTIVE').toUpperCase() === 'REJECTED').length,
    archived: list.filter((b: any) => (b.status || 'ACTIVE').toUpperCase() === 'ARCHIVED').length,
  });

  if (!shouldTryFirestore()) {
    let allBusinesses = await getBusinessesFromFirebase();
    const counts = computeCountsFromList(allBusinesses);
    if (statusFilter !== 'ALL') {
      allBusinesses = allBusinesses.filter((b: any) => ((b.status || 'ACTIVE').toUpperCase() === statusFilter));
    }
    if (categoryFilter !== 'ALL') {
      allBusinesses = allBusinesses.filter((b: any) => (b.category || '').toLowerCase() === categoryFilter.toLowerCase());
    }
    if (search) {
      allBusinesses = allBusinesses.filter((b: any) => {
        const mName = (b.name || '').toLowerCase().includes(search);
        const mSlug = (b.slug || '').toLowerCase().includes(search);
        const mLogin = (b.loginId || '').toLowerCase().includes(search);
        const mOwner = (b.ownerName || '').toLowerCase().includes(search);
        const mEmail = (b.ownerEmail || b.email || '').toLowerCase().includes(search);
        const mCity = (b.city || '').toLowerCase().includes(search);
        const mCat = (b.category || '').toLowerCase().includes(search);
        return mName || mSlug || mLogin || mOwner || mEmail || mCity || mCat;
      });
    }
    allBusinesses.sort((a: any, b: any) => {
      if (sortBy === 'name') return (a.name || '').localeCompare(b.name || '');
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
    const total = allBusinesses.length;
    const docsList = allBusinesses.slice((page - 1) * limitNum, page * limitNum).map(b => sanitizeBusinessRecord(b));
    const totalPages = Math.ceil(total / limitNum) || 1;
    return {
      businesses: docsList,
      pagination: { page, limit: limitNum, total, totalPages, hasMore: page < totalPages },
      counts,
    };
  }

  const colRef = collection(db, 'businesses');

  // 1. Parallel Status Count Aggregations directly in Firestore (NO document downloads)
  const [allSnap, pendingSnap, activeSnap, suspendedSnap, rejectedSnap, archivedSnap] = await Promise.all([
    getCountFromServer(colRef).catch(() => ({ data: () => ({ count: 0 }) })),
    getCountFromServer(query(colRef, where('status', '==', 'PENDING'))).catch(() => ({ data: () => ({ count: 0 }) })),
    getCountFromServer(query(colRef, where('status', '==', 'ACTIVE'))).catch(() => ({ data: () => ({ count: 0 }) })),
    getCountFromServer(query(colRef, where('status', '==', 'SUSPENDED'))).catch(() => ({ data: () => ({ count: 0 }) })),
    getCountFromServer(query(colRef, where('status', '==', 'REJECTED'))).catch(() => ({ data: () => ({ count: 0 }) })),
    getCountFromServer(query(colRef, where('status', '==', 'ARCHIVED'))).catch(() => ({ data: () => ({ count: 0 }) })),
  ]);

  let counts = {
    all: allSnap.data().count,
    pending: pendingSnap.data().count,
    active: activeSnap.data().count,
    suspended: suspendedSnap.data().count,
    rejected: rejectedSnap.data().count,
    archived: archivedSnap.data().count,
  };

  // 2. Construct targeted Firestore query with server-side filters & limits
  let baseQuery = colRef as any;

  if (statusFilter !== 'ALL') {
    baseQuery = query(baseQuery, where('status', '==', statusFilter));
  }
  if (categoryFilter !== 'ALL') {
    baseQuery = query(baseQuery, where('category', '==', categoryFilter));
  }

  const totalSnap = await getCountFromServer(baseQuery).catch(() => ({ data: () => ({ count: 0 }) }));
  let total = totalSnap.data().count;

  let docsList: any[] = [];

  if (search) {
    try {
      // Search condition: Range query / bounded subset
      const boundedQuery = query(baseQuery, limit(200));
      const snapshot = await getDocs(boundedQuery);
      if (snapshot.empty && counts.all === 0) {
        throw new Error('Empty Firestore snapshot');
      }
      docsList = snapshot.docs.map(d => formatBusinessDoc(d.id, d.data()));
    } catch (err) {
      console.warn('Firestore search query fallback:', err);
      const allBusinesses = await getBusinessesFromFirebase();
      if (counts.all === 0 && allBusinesses.length > 0) {
        counts = computeCountsFromList(allBusinesses);
      }
      docsList = allBusinesses;
      if (statusFilter !== 'ALL') {
        docsList = docsList.filter((b: any) => ((b.status || 'ACTIVE').toUpperCase() === statusFilter));
      }
      if (categoryFilter !== 'ALL') {
        docsList = docsList.filter((b: any) => (b.category || '').toLowerCase() === categoryFilter.toLowerCase());
      }
    }

    docsList = docsList.filter((b: any) => {
      const mName = (b.name || '').toLowerCase().includes(search);
      const mSlug = (b.slug || '').toLowerCase().includes(search);
      const mLogin = (b.loginId || '').toLowerCase().includes(search);
      const mOwner = (b.ownerName || '').toLowerCase().includes(search);
      const mEmail = (b.ownerEmail || b.email || '').toLowerCase().includes(search);
      const mCity = (b.city || '').toLowerCase().includes(search);
      const mCat = (b.category || '').toLowerCase().includes(search);
      return mName || mSlug || mLogin || mOwner || mEmail || mCity || mCat;
    });

    docsList.sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    total = docsList.length;
    docsList = docsList.slice((page - 1) * limitNum, page * limitNum);
  } else {
    try {
      // NON-SEARCH DIRECT FIRESTORE QUERY: Limit (page * limitNum) directly at database level!
      const sortField = sortBy === 'name' ? 'name' : 'createdAt';
      const paginatedQuery = query(baseQuery, orderBy(sortField, sortOrder as any), limit(page * limitNum));
      const snapshot = await getDocs(paginatedQuery);
      if (snapshot.empty && counts.all === 0) {
        throw new Error('Empty Firestore snapshot');
      }
      const allFetched = snapshot.docs.map(d => formatBusinessDoc(d.id, d.data()));
      docsList = allFetched.slice((page - 1) * limitNum, page * limitNum);
    } catch (err) {
      // Fallback if Firestore composite index (e.g. status + createdAt) is missing
      console.warn('Firestore paginated query fallback:', err);
      let allBusinesses = await getBusinessesFromFirebase();
      if (counts.all === 0 && allBusinesses.length > 0) {
        counts = computeCountsFromList(allBusinesses);
      }
      if (statusFilter !== 'ALL') {
        allBusinesses = allBusinesses.filter((b: any) => ((b.status || 'ACTIVE').toUpperCase() === statusFilter));
      }
      if (categoryFilter !== 'ALL') {
        allBusinesses = allBusinesses.filter((b: any) => (b.category || '').toLowerCase() === categoryFilter.toLowerCase());
      }
      allBusinesses.sort((a: any, b: any) => {
        if (sortBy === 'name') {
          return (a.name || '').localeCompare(b.name || '');
        }
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      });
      total = allBusinesses.length;
      docsList = allBusinesses.slice((page - 1) * limitNum, page * limitNum);
    }
  }

  const sanitizedBusinesses = docsList.map(b => sanitizeBusinessRecord(b));
  const totalPages = Math.ceil(total / limitNum) || 1;

  return {
    businesses: sanitizedBusinesses,
    pagination: {
      page: page,
      limit: limitNum,
      total: total,
      totalPages: totalPages,
      hasMore: page < totalPages,
    },
    counts: counts,
  };
}
