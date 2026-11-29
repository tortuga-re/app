import "server-only";

import type { LiveTvCustomerSubmission } from "@/lib/live-tv/types";
import { getAppStateJson, updateAppStateJson } from "@/lib/server/app-state";
import { deleteLiveTvMediaFile } from "@/lib/live-tv/media-storage";

const LIVE_TV_CUSTOMER_SUBMISSIONS_KEY = "live_tv_customer_submissions";

let customerPhotosCacheVersion = 0;
export const getCustomerPhotosCacheVersion = () => customerPhotosCacheVersion;
export const bumpCustomerPhotosCacheVersion = () => {
  customerPhotosCacheVersion += 1;
};

const sortSubmissions = (submissions: LiveTvCustomerSubmission[]) =>
  [...submissions].sort((left, right) => right.createdAt.localeCompare(left.createdAt));

export const listLiveTvCustomerSubmissions = async () =>
  sortSubmissions(
    await getAppStateJson<LiveTvCustomerSubmission[]>(
      LIVE_TV_CUSTOMER_SUBMISSIONS_KEY,
      [],
    ),
  );

export const getLiveTvCustomerSubmissionById = async (submissionId: string) => {
  const current = await listLiveTvCustomerSubmissions();
  return current.find((submission) => submission.id === submissionId) ?? null;
};

export const saveLiveTvCustomerSubmission = async (
  submission: LiveTvCustomerSubmission,
) => {
  const next = await updateAppStateJson<LiveTvCustomerSubmission[]>(
    LIVE_TV_CUSTOMER_SUBMISSIONS_KEY,
    [],
    (current) =>
      sortSubmissions([
        submission,
        ...current.filter((existing) => existing.id !== submission.id),
      ]),
  );
  bumpCustomerPhotosCacheVersion();
  return next;
};

export const likeLiveTvCustomerSubmission = async (
  photoId: string,
  deviceId: string,
): Promise<LiveTvCustomerSubmission | null> => {
  let updatedPhoto: LiveTvCustomerSubmission | null = null;

  await updateAppStateJson<LiveTvCustomerSubmission[]>(
    LIVE_TV_CUSTOMER_SUBMISSIONS_KEY,
    [],
    (current) => {
      const target = current.find((item) => item.id === photoId);
      if (!target) {
        updatedPhoto = null;
        return current;
      }

      const currentLikedDevices = target.likedByDevices ?? [];
      const updatedDevices = currentLikedDevices.includes(deviceId)
        ? currentLikedDevices
        : [...currentLikedDevices, deviceId];

      updatedPhoto = {
        ...target,
        likedByDevices: updatedDevices,
        likesCount: updatedDevices.length,
      };

      return sortSubmissions([
        updatedPhoto,
        ...current.filter((existing) => existing.id !== photoId),
      ]);
    },
  );

  if (updatedPhoto) {
    bumpCustomerPhotosCacheVersion();
  }

  return updatedPhoto;
};

export const deleteLiveTvCustomerSubmission = async (submissionId: string) => {
  let target: LiveTvCustomerSubmission | undefined;

  const next = await updateAppStateJson<LiveTvCustomerSubmission[]>(
    LIVE_TV_CUSTOMER_SUBMISSIONS_KEY,
    [],
    (current) => {
      target = current.find((s) => s.id === submissionId);
      return current.filter((s) => s.id !== submissionId);
    },
  );
  bumpCustomerPhotosCacheVersion();

  if (target && target.fileName) {
    try {
      await deleteLiveTvMediaFile({
        kind: target.kind as "image" | "video",
        fileName: target.fileName,
        storageMode: target.storageMode as any,
      });
    } catch (err) {
      console.warn("Avviso eliminazione file fisico media:", err);
    }
  }

  return next;
};
