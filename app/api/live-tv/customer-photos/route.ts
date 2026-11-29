import { NextRequest, NextResponse } from "next/server";
import {
  getCustomerPhotosCacheVersion,
  likeLiveTvCustomerSubmission,
  listLiveTvCustomerSubmissions,
} from "@/lib/live-tv/customer-submissions";
import { isSubmissionInCurrentEvening } from "@/lib/live-tv/evening-window";
import { findLiveTvMediaFilePath } from "@/lib/live-tv/media-storage";

export const dynamic = "force-dynamic";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

const PHOTOS_CACHE_TTL_MS = 5_000;
let photosCache: {
  version: number;
  timestamp: number;
  payload: {
    success: true;
    photos: Array<{
      id: string;
      mediaUrl?: string;
      createdAt: string;
      likesCount: number;
      likedByDevices: string[];
    }>;
  };
} | null = null;

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: corsHeaders });
}

export async function GET() {
  try {
    const currentVersion = getCustomerPhotosCacheVersion();
    if (
      photosCache &&
      photosCache.version === currentVersion &&
      Date.now() - photosCache.timestamp < PHOTOS_CACHE_TTL_MS
    ) {
      return NextResponse.json(photosCache.payload, {
        headers: {
          ...corsHeaders,
          "Cache-Control": "public, s-maxage=5, stale-while-revalidate=10",
        },
      });
    }

    const allSubmissions = await listLiveTvCustomerSubmissions();

    // Filter to photos uploaded within the active evening window (12:00 PM to 02:00 AM next day)
    const activeEveningPhotos = allSubmissions.filter(
      (sub) => sub.kind === "image" && isSubmissionInCurrentEvening(sub.createdAt),
    );

    // Verify media files exist on disk/storage in parallel instead of sequential blocking loop
    const checks = await Promise.all(
      activeEveningPhotos.map(async (photo) => {
        if (!photo.fileName) return photo;
        const filePath = await findLiveTvMediaFilePath("image", photo.fileName);
        return filePath ? photo : null;
      }),
    );

    const availablePhotos = checks.filter((p): p is NonNullable<typeof p> => p !== null);
    const payload = {
      success: true as const,
      photos: availablePhotos.map((p) => ({
        id: p.id,
        mediaUrl: p.mediaUrl,
        createdAt: p.createdAt,
        likesCount: p.likesCount ?? 0,
        likedByDevices: p.likedByDevices ?? [],
      })),
    };

    photosCache = {
      version: currentVersion,
      timestamp: Date.now(),
      payload,
    };

    return NextResponse.json(payload, {
      headers: {
        ...corsHeaders,
        "Cache-Control": "public, s-maxage=5, stale-while-revalidate=10",
      },
    });
  } catch (error) {
    console.error("Errore recupero foto della serata:", error);
    return NextResponse.json(
      { error: "Impossibile recuperare le foto della serata." },
      { status: 500, headers: corsHeaders },
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { photoId, deviceId } = body;

    if (!photoId || !deviceId) {
      return NextResponse.json(
        { error: "Identificativo foto e dispositivo richiesti." },
        { status: 400, headers: corsHeaders },
      );
    }

    const updatedPhoto = await likeLiveTvCustomerSubmission(String(photoId), String(deviceId));
    if (!updatedPhoto) {
      return NextResponse.json(
        { error: "Foto non trovata." },
        { status: 404, headers: corsHeaders },
      );
    }

    photosCache = null;

    return NextResponse.json(
      {
        success: true,
        likesCount: updatedPhoto.likesCount ?? 0,
        liked: true,
      },
      { headers: corsHeaders },
    );
  } catch (error) {
    console.error("Errore aggiunta like foto:", error);
    return NextResponse.json(
      { error: "Errore durante il salvataggio del like." },
      { status: 500, headers: corsHeaders },
    );
  }
}
