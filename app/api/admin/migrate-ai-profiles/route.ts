import { NextResponse } from 'next/server';
import { getBusinessesFromFirebase, saveBusinessAiProfile } from '@/lib/firebaseDb';
import { generateBusinessAIProfile } from '@/lib/aiService';
import { getAdminSession } from '@/lib/adminAuth';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  try {
    // Verify admin authorization
    const session = await getAdminSession();
    const adminKey = req.headers.get('x-admin-key');
    const isValidAdminKey = adminKey && adminKey === (process.env.ADMIN_SECRET || 'ai-review-booster-super-secret-jwt-key-2026');

    if (session?.adminRole !== 'ADMIN' && session?.adminRole !== 'SUPER_ADMIN' && !isValidAdminKey && process.env.NODE_ENV === 'production') {
      return NextResponse.json({ error: 'Unauthorized: Admin access required.' }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);
    const force = searchParams.get('force') === 'true';
    const mainAppUrl = (process.env.MAIN_APP_URL || process.env.NEXT_PUBLIC_MAIN_APP_URL || 'https://ai-review-ecru.vercel.app').replace(/\/$/, '');

    const businesses = await getBusinessesFromFirebase();
    const results = {
      total: businesses.length,
      migrated: 0,
      skipped: 0,
      failed: 0,
      details: [] as any[],
    };

    for (const biz of businesses) {
      try {
        const hasFallbackOnly = Array.isArray(biz.aiProfile?.wordsToUse) && biz.aiProfile.wordsToUse.includes('smooth experience');
        if (!force && !hasFallbackOnly && biz.aiProfile && biz.aiProfile.businessPersonality) {
          results.skipped++;
          results.details.push({ id: biz.id, name: biz.name, status: 'SKIPPED (already has AI profile)' });
          continue;
        }

        console.log(`[AI Migration] Generating profile for: ${biz.name} (${biz.id})...`);
        let aiProfile: any = null;
        let reviewTags: string[] = [];

        const localRes = await generateBusinessAIProfile({
          id: biz.id,
          name: biz.name,
          category: biz.category || 'General Store',
          city: biz.city || null,
          location: biz.city || null,
          description: biz.description,
          services: biz.services,
          keywords: biz.keywords,
          website: biz.website,
          instagram: biz.instagram,
        });

        if (localRes.methodUsed !== 'deterministic_fallback') {
          aiProfile = localRes.aiProfile;
          reviewTags = localRes.reviewTags;
        } else {
          const delegateRes = await fetch(`${mainAppUrl}/api/generate-tags`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ businessId: biz.id, forceRegenerateProfile: true }),
          });
          if (delegateRes.ok) {
            const d = await delegateRes.json();
            aiProfile = d.aiProfile || localRes.aiProfile;
            reviewTags = d.reviewTags || localRes.reviewTags;
          } else {
            aiProfile = localRes.aiProfile;
            reviewTags = localRes.reviewTags;
          }
        }

        await saveBusinessAiProfile(biz.id, aiProfile, reviewTags);
        results.migrated++;
        results.details.push({ id: biz.id, name: biz.name, status: 'MIGRATED', reviewTags });
      } catch (err: any) {
        console.warn(`[AI Migration] Error migrating business ${biz.id}:`, err);
        results.failed++;
        results.details.push({ id: biz.id, name: biz.name, status: 'FAILED', error: err?.message });
      }
    }

    return NextResponse.json({
      success: true,
      message: `Migration complete: ${results.migrated} migrated, ${results.skipped} skipped, ${results.failed} failed.`,
      results,
    });
  } catch (error: any) {
    console.error('Migration endpoint error:', error);
    return NextResponse.json({ error: error?.message || 'Migration failed' }, { status: 500 });
  }
}
