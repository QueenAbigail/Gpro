import { supabase } from "./supabase";

export interface PublicUser {
  id: string;
  name: string | null;
  employeeCode: string | null;
  role: string | null;
  position: string | null;
  siteId: string | null;
  siteName: string | null;
  avatar: string | null;
  phoneNumber: string | null;
}

export interface MyProfile {
  id: string;
  name?: string | null;
  employeeCode?: string | null;
  role?: string | null;
  position?: string | null;
  siteId?: string | null;
  siteName?: string | null;
  companyId?: string | null;
  companyName?: string | null;
  avatar?: string | null;
  joinDate?: string | null;
  birthCity?: string | null;
  birthDate?: string | null;
  gender?: string | null;
  religion?: string | null;
  bloodType?: string | null;
  maritalStatus?: string | null;
  personalEmail?: string | null;
  phoneNumber?: string | null;
  address?: string | null;
  ktpNumber?: string | null;
  bpjsNumber?: string | null;
  npwpNumber?: string | null;
  bankName?: string | null;
  accountHolder?: string | null;
  accountNumber?: string | null;
  allowMobileAttendance?: boolean | null;
  allowWebAppAccess?: boolean | null;
  [key: string]: any;
}

export interface DeviceBindingCheckResult {
  ownedByMe: boolean;
  boundToOther: boolean;
  userBoundToOtherDevice: boolean;
}

export type MobileNotificationPayload =
  | { eventType: "sos"; lat: number | null; lng: number | null }
  | { eventType: "leave"; leaveId: string }
  | { eventType: "patrol"; patrolId: string }
  | { eventType: "bko"; bkoId: string };

export interface MobileNotificationResponse {
  ok: boolean;
  eventType: string;
  createdCount?: number;
  pushAttemptedCount?: number;
  pushSentCount?: number;
}

/**
 * Ambil profil lengkap milik user yang sedang login via RPC get_my_profile().
 */
export const getMyProfile = async (): Promise<{
  data: MyProfile | null;
  error: any;
}> => {
  const { data, error } = await supabase.rpc("get_my_profile");
  if (error) {
    return { data: null, error };
  }
  const row = Array.isArray(data) ? data[0] || null : data || null;
  return { data: row, error: null };
};

/**
 * Ambil data non-sensitif user lain yang berhak dilihat via RPC get_public_users().
 * Kirim array userIds spesifik, atau null/undefined untuk semua user yang berhak dilihat.
 */
export const getPublicUsers = async (
  userIds?: string[] | null,
): Promise<{
  data: PublicUser[] | null;
  error: any;
}> => {
  const filteredIds =
    Array.isArray(userIds) && userIds.length > 0
      ? userIds.filter(Boolean)
      : userIds === null || userIds === undefined
        ? null
        : [];

  if (Array.isArray(filteredIds) && filteredIds.length === 0) {
    return { data: [], error: null };
  }

  const { data, error } = await supabase.rpc("get_public_users", {
    p_user_ids: filteredIds,
  });

  if (error) {
    return { data: null, error };
  }

  return { data: Array.isArray(data) ? data : [], error: null };
};

/**
 * Cek status binding device secara aman via RPC check_device_binding().
 */
export const checkDeviceBinding = async (
  deviceId: string,
): Promise<{
  data: DeviceBindingCheckResult | null;
  error: any;
}> => {
  const { data, error } = await supabase.rpc("check_device_binding", {
    p_device_id: deviceId,
  });

  if (error) {
    return { data: null, error };
  }

  const row = Array.isArray(data) ? data[0] || null : data || null;
  return { data: row, error: null };
};

/**
 * Kirim notifikasi + Expo Push server-side via POST /api/mobile/notifications.
 */
export const sendMobileNotification = async (
  payload: MobileNotificationPayload,
): Promise<{
  data: MobileNotificationResponse | null;
  error: Error | null;
}> => {
  try {
    const baseUrl = process.env.EXPO_PUBLIC_API_BASE_URL;
    if (!baseUrl) {
      throw new Error("EXPO_PUBLIC_API_BASE_URL belum diatur di .env");
    }

    const { data: sessionData, error: sessionError } =
      await supabase.auth.getSession();
    const accessToken = sessionData?.session?.access_token;

    if (sessionError || !accessToken) {
      throw new Error("Sesi login tidak ditemukan untuk mengirim notifikasi.");
    }

    const bodyPayload: Record<string, any> = { eventType: payload.eventType };
    if (payload.eventType === "sos") {
      if (typeof payload.lat === "number") bodyPayload.lat = payload.lat;
      if (typeof payload.lng === "number") bodyPayload.lng = payload.lng;
    } else if (payload.eventType === "leave") {
      bodyPayload.leaveId = payload.leaveId;
    } else if (payload.eventType === "patrol") {
      bodyPayload.patrolId = payload.patrolId;
    } else if (payload.eventType === "bko") {
      bodyPayload.bkoId = payload.bkoId;
    }

    const response = await fetch(`${baseUrl}/api/mobile/notifications`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify(bodyPayload),
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => "");
      throw new Error(
        `Gagal mengirim notifikasi (${response.status}): ${errText || "Unknown error"}`,
      );
    }

    const result = (await response.json()) as MobileNotificationResponse;
    return { data: result, error: null };
  } catch (err: any) {
    console.error("Gagal memanggil /api/mobile/notifications:", err);
    return {
      data: null,
      error: err instanceof Error ? err : new Error(String(err)),
    };
  }
};
