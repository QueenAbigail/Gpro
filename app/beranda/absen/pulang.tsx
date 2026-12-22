import { Ionicons } from "@expo/vector-icons";
import * as Location from "expo-location";
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import ScreenHeader from "../../../components/ScreenHeader";
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from "react-native";

import { getDistance } from "../../../lib/locationUtils";
import { getMyProfile } from "../../../lib/mobileApi";
import { supabase } from "../../../lib/supabase";
import { sendActivityLog } from "../../../lib/tracker";

export default function AbsenPulangScreen() {
  const router = useRouter();

  const [currentTime, setCurrentTime] = useState(new Date());
  const [isLoading, setIsLoading] = useState(false);
  const [modalConfig, setModalConfig] = useState<{
    visible: boolean;
    title: string;
    message?: string;
    type: "success" | "error";
    shouldGoBack?: boolean;
  }>({
    visible: false,
    title: "",
    type: "success",
  });

  const [isLocationValid, setIsLocationValid] = useState(false);
  const [locationMessage, setLocationMessage] = useState(
    "Mendapatkan Koordinat...",
  );
  const [userLocation, setUserLocation] = useState<{
    lat: number;
    lon: number;
  } | null>(null);

  const [currentAttendanceId, setCurrentAttendanceId] = useState<string | null>(
    null,
  );
  const [dbJamMasuk, setDbJamMasuk] = useState<string | null>(null);
  const [hasCheckedOut, setHasCheckedOut] = useState(false);
  const [scheduleOutTime, setScheduleOutTime] = useState<Date | null>(null);

  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [bypassWaktuPulang, setBypassWaktuPulang] = useState(false);

  const getAuthInfo = async () => {
    const { data } = await supabase.auth.getSession();
    return {
      token: data.session?.access_token || null,
      email: data.session?.user?.email || "unknown@hris.com",
    };
  };

  const validateLocation = async () => {
    try {
      const authInfo = await getAuthInfo();

      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== "granted") {
        await sendActivityLog(
          "FAILED_GPS_DENIED",
          authInfo.token,
          authInfo.email,
          {
            action: "ATTENDANCE_OUT",
          },
        );
        throw new Error("Izin akses lokasi (GPS) ditolak.");
      }

      setLocationMessage("Mengambil data GPS kamu...");

      let location;
      try {
        location = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.High,
        });
      } catch {
        await sendActivityLog(
          "FAILED_GPS_TIMEOUT",
          authInfo.token,
          authInfo.email,
          {
            action: "ATTENDANCE_OUT",
          },
        );
        throw new Error("Gagal mengunci sinyal GPS. Pastikan GPS menyala.");
      }

      setUserLocation({
        lat: location.coords.latitude,
        lon: location.coords.longitude,
      });

      if (location.mocked) {
        await sendActivityLog(
          "FAILED_FAKE_GPS",
          authInfo.token,
          authInfo.email,
          {
            action: "ATTENDANCE_OUT",
            latitude: location.coords.latitude,
            longitude: location.coords.longitude,
            isMockLocation: true,
          },
        );
        throw new Error(
          "Terdeteksi aplikasi Lokasi Palsu (Fake GPS). Absen dikunci.",
        );
      }

      setLocationMessage("Memeriksa profil & sesi...");
      const { data: authData } = await supabase.auth.getUser();
      if (!authData.user) throw new Error("Gagal mengambil sesi.");

      const { data: userData } = await getMyProfile();

      if (userData?.role === "SUPER_ADMIN") {
        setIsSuperAdmin(true);
      }

      const now = new Date();
      const todayString = `${now.getFullYear()}-${String(
        now.getMonth() + 1,
      ).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;

      // 1. Cari sesi aktif: sudah check-in, belum check-out, tanggal <= hari ini
      const { data: activeAttendance } = await supabase
        .from("attendances")
        .select("id, date, actualCheckIn, actualCheckOut, scheduledEnd")
        .eq("userId", authData.user.id)
        .lte("date", todayString)
        .not("actualCheckIn", "is", null)
        .is("actualCheckOut", null)
        .order("date", { ascending: false })
        .limit(1)
        .maybeSingle();

      let targetAttendance: any = null;

      if (activeAttendance) {
        const checkInTime = new Date(activeAttendance.actualCheckIn).getTime();
        const hoursPassed = (now.getTime() - checkInTime) / (1000 * 60 * 60);

        // Hanya anggap sesi aktif jika di bawah 16 jam (menghindari absen gantung hari lampau)
        if (hoursPassed < 16) {
          targetAttendance = activeAttendance;
        }
      }

      // 2. Jika tidak ada sesi aktif berjalan, periksa record jadwal hari ini
      if (!targetAttendance) {
        const { data: todayAttendance } = await supabase
          .from("attendances")
          .select("id, date, actualCheckIn, actualCheckOut, scheduledEnd")
          .eq("userId", authData.user.id)
          .eq("date", todayString)
          .maybeSingle();

        if (todayAttendance) {
          targetAttendance = todayAttendance;
        }
      }

      if (targetAttendance) {
        setCurrentAttendanceId(targetAttendance.id);

        let safeCheckIn = targetAttendance.actualCheckIn;
        if (
          safeCheckIn &&
          !safeCheckIn.endsWith("Z") &&
          !safeCheckIn.includes("+")
        ) {
          safeCheckIn += "Z";
        }

        if (safeCheckIn) {
          setDbJamMasuk(safeCheckIn);
        } else {
          setDbJamMasuk(null);
        }

        if (targetAttendance.actualCheckOut) {
          setHasCheckedOut(true);
        } else {
          setHasCheckedOut(false);
        }

        if (targetAttendance.scheduledEnd && safeCheckIn) {
          const [h, m, s] = targetAttendance.scheduledEnd.split(":");
          const tempDate = new Date(safeCheckIn);
          tempDate.setHours(
            parseInt(h, 10),
            parseInt(m, 10),
            parseInt(s || "0", 10),
            0,
          );

          if (tempDate < new Date(safeCheckIn)) {
            tempDate.setDate(tempDate.getDate() + 1);
          }

          setScheduleOutTime(tempDate);
        } else {
          setScheduleOutTime(null);
        }
      } else {
        setCurrentAttendanceId(null);
        setDbJamMasuk(null);
        setHasCheckedOut(false);
        setScheduleOutTime(null);
      }

      if (userData?.allowMobileAttendance) {
        setIsLocationValid(true);
        setLocationMessage("Mode Mobile Aktif");
      } else {
        if (!userData?.siteId) throw new Error("Site penempatan belum diatur.");

        const { data: locationData, error: locError } = await supabase
          .from("attendance_locations")
          .select("*")
          .eq("siteId", userData.siteId);

        if (locError || !locationData || locationData.length === 0) {
          throw new Error("Titik absen untuk site ini belum diatur.");
        }

        let foundValidLocation = null;
        let finalDistance = Infinity;

        for (const loc of locationData) {
          const distance = getDistance(
            location.coords.latitude,
            location.coords.longitude,
            loc.latitude,
            loc.longitude,
          );

          if (distance < finalDistance) finalDistance = distance;

          if (distance <= 1000) {
            foundValidLocation = loc;
            break;
          }
        }

        if (foundValidLocation) {
          setIsLocationValid(true);
          setLocationMessage(`Zona Valid: Radius ${foundValidLocation.name}`);
        } else {
          setIsLocationValid(false);
          await sendActivityLog(
            "FAILED_OUT_OF_RADIUS",
            authInfo.token,
            authInfo.email,
            {
              action: "ATTENDANCE_OUT",
              latitude: location.coords.latitude,
              longitude: location.coords.longitude,
              isMockLocation: false,
              distance: finalDistance,
            },
          );

          setLocationMessage("Kamu berada di luar radius kantor!");
        }
      }
    } catch (error: any) {
      setIsLocationValid(false);
      setLocationMessage(error.message || "Gagal memvalidasi lokasi.");
    }
  };

  useEffect(() => {
    const timer = setInterval(() => setCurrentTime(new Date()), 1000);
    const initTimer = setTimeout(() => {
      validateLocation();
    }, 0);
    return () => {
      clearInterval(timer);
      clearTimeout(initTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const hours = currentTime.getHours().toString().padStart(2, "0");
  const minutes = currentTime.getMinutes().toString().padStart(2, "0");
  const seconds = currentTime.getSeconds().toString().padStart(2, "0");

  const getDurasiKerja = () => {
    if (!dbJamMasuk) return "--j --m";
    const checkInTime = new Date(dbJamMasuk);
    const diffMs = currentTime.getTime() - checkInTime.getTime();
    if (diffMs < 0) return "0j 0m";
    const diffHrs = Math.floor(diffMs / (1000 * 60 * 60));
    const diffMins = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));
    return `${diffHrs}j ${diffMins}m`;
  };

  const getTeksJamMasuk = () => {
    if (!dbJamMasuk) return "--:--";
    const d = new Date(dbJamMasuk);
    return d.toLocaleTimeString("id-ID", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZoneName: "short",
    });
  };

  const isTooEarly =
    scheduleOutTime && !bypassWaktuPulang
      ? currentTime < scheduleOutTime
      : false;
  const isButtonDisabled =
    !isLocationValid || hasCheckedOut || !dbJamMasuk || isTooEarly || isLoading;

  let buttonTitle = "CATAT ABSEN PULANG";
  let buttonSubtitle = "Hanya validasi GPS lokasi";
  let buttonIcon = "log-out";

  if (!dbJamMasuk) {
    buttonTitle = "BELUM ABSEN MASUK";
    buttonSubtitle = "Wajib absen masuk terlebih dahulu";
    buttonIcon = "alert-circle";
  } else if (hasCheckedOut) {
    buttonTitle = "SUDAH PULANG";
    buttonSubtitle = "Shift kerja hari ini selesai";
    buttonIcon = "checkmark-done";
  } else if (isTooEarly && scheduleOutTime) {
    buttonTitle = "BELUM WAKTUNYA PULANG";
    const outH = scheduleOutTime.getHours().toString().padStart(2, "0");
    const outM = scheduleOutTime.getMinutes().toString().padStart(2, "0");
    buttonSubtitle = `Jadwal pulangmu hari ini pukul ${outH}:${outM}`;
    buttonIcon = "time";
  }

  const submitAbsenPulang = async () => {
    if (isButtonDisabled) return;
    setIsLoading(true);

    try {
      const localDateTime = new Date().toISOString();

      const { error } = await supabase
        .from("attendances")
        .update({
          actualCheckOut: localDateTime,
          gpsLatPulang: userLocation?.lat,
          gpsLngPulang: userLocation?.lon,
        })
        .eq("id", currentAttendanceId);

      if (error) throw error;

      const authInfo = await getAuthInfo();
      await sendActivityLog("SUCCESS", authInfo.token, authInfo.email, {
        action: "ATTENDANCE_OUT",
        latitude: userLocation?.lat,
        longitude: userLocation?.lon,
        isMockLocation: false,
      });

      setHasCheckedOut(true);
      setIsLoading(false);
      setModalConfig({
        visible: true,
        title: "Absen Pulang Berhasil",
        type: "success",
        shouldGoBack: true,
      });
    } catch (error: any) {
      setIsLoading(false);
      setModalConfig({
        visible: true,
        title: "Gagal Absen Pulang",
        message: error.message || "Terjadi kesalahan server.",
        type: "error",
        shouldGoBack: false,
      });
    }
  };

  return (
    <View className="flex-1 bg-sky-50">
      <ScreenHeader title="Absen Pulang" className="pt-14 pb-2" />

      <ScrollView
        className="flex-1 px-6 pt-2"
        contentContainerStyle={{ paddingBottom: 100 }}
      >
        <View className="bg-white rounded-3xl p-6 shadow-md border border-gray-100 mb-6 items-center">
          <Text className="text-gray-500 font-medium mb-2">Waktu Saat Ini</Text>
          <View className="flex-row items-end mb-4">
            <Text className="text-5xl font-extrabold text-gray-900 tracking-tight">
              {hours}:{minutes}
            </Text>
            <Text className="text-2xl font-bold text-gray-400 ml-1 mb-1">
              :{seconds}
            </Text>
          </View>

          <View
            className={`flex-row items-center px-4 py-2 rounded-full ${
              isLocationValid ? "bg-emerald-50" : "bg-amber-50"
            }`}
          >
            {isLocationValid ? (
              <>
                <Ionicons name="location" size={16} color="#10b981" />
                <Text className="text-emerald-700 text-xs font-bold ml-2">
                  {locationMessage}
                </Text>
              </>
            ) : (
              <>
                {userLocation ? (
                  <Ionicons name="warning" size={16} color="#f59e0b" />
                ) : (
                  <ActivityIndicator size="small" color="#f59e0b" />
                )}
                <Text className="text-amber-700 text-xs font-bold ml-2">
                  {locationMessage}
                </Text>
              </>
            )}
          </View>
        </View>

        <View className="bg-blue-600 rounded-3xl p-5 shadow-md mb-8">
          <Text className="text-blue-100 font-medium text-sm mb-4">
            Ringkasan Shift Hari Ini
          </Text>
          <View className="flex-row justify-between items-center">
            <View>
              <Text className="text-blue-200 text-xs mb-1">Jam Masuk</Text>
              <Text className="text-white text-xl font-bold">
                {getTeksJamMasuk()}
              </Text>
            </View>
            <View className="h-8 w-[1px] bg-blue-400" />
            <View className="items-end">
              <Text className="text-blue-200 text-xs mb-1">Durasi Kerja</Text>
              <Text className="text-white text-xl font-bold">
                {getDurasiKerja()}
              </Text>
            </View>
          </View>
        </View>

        <TouchableOpacity
          onPress={submitAbsenPulang}
          disabled={isButtonDisabled}
          activeOpacity={0.8}
          className={`w-full py-5 rounded-3xl items-center flex-row justify-center shadow-lg ${
            isButtonDisabled ? "bg-slate-300" : "bg-rose-600"
          }`}
        >
          {isLoading ? (
            <ActivityIndicator color="white" />
          ) : (
            <>
              <View className="w-10 h-10 bg-white/20 rounded-full items-center justify-center mr-3">
                <Ionicons name={buttonIcon as any} size={24} color="white" />
              </View>
              <View className="items-start">
                <Text className="text-white font-extrabold text-lg tracking-wide">
                  {buttonTitle}
                </Text>
                <Text
                  className={
                    isButtonDisabled
                      ? "text-slate-100 text-xs"
                      : "text-rose-100 text-xs"
                  }
                >
                  {buttonSubtitle}
                </Text>
              </View>
            </>
          )}
        </TouchableOpacity>

        {isSuperAdmin && (
          <View className="mt-6 p-4 border border-purple-200 bg-purple-50 rounded-2xl items-center">
            <Text className="text-purple-700 font-bold mb-3 text-xs uppercase tracking-wider">
              🛠️ Menu Debug Admin (Selalu Aktif)
            </Text>
            <View className="flex-row flex-wrap justify-center gap-2 w-full">
              <TouchableOpacity
                onPress={() => setHasCheckedOut(!hasCheckedOut)}
                className="px-3 py-2 rounded-lg bg-purple-600 active:bg-purple-700"
              >
                <Text className="text-white font-semibold text-[10px] text-center">
                  Status Pulang ({hasCheckedOut ? "Sudah" : "Belum"})
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => setBypassWaktuPulang(!bypassWaktuPulang)}
                className="px-3 py-2 rounded-lg bg-purple-600 active:bg-purple-700"
              >
                <Text className="text-white font-semibold text-[10px] text-center">
                  Bypass Waktu ({bypassWaktuPulang ? "ON" : "OFF"})
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() =>
                  setDbJamMasuk(dbJamMasuk ? null : new Date().toISOString())
                }
                className="px-3 py-2 rounded-lg bg-purple-600 active:bg-purple-700"
              >
                <Text className="text-white font-semibold text-[10px] text-center">
                  Data Masuk ({dbJamMasuk ? "Ada" : "Gak Ada"})
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        )}
      </ScrollView>

      {/* Modal Feedback Absen Pulang (seragam dengan halaman lain) */}
      <Modal
        transparent
        visible={modalConfig.visible}
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => {
          const goBack = modalConfig.shouldGoBack;
          setModalConfig((prev) => ({ ...prev, visible: false }));
          if (goBack) router.back();
        }}
      >
        <View className="flex-1 bg-black/60 justify-center items-center px-6">
          <View className="bg-white w-full max-w-sm rounded-3xl p-6 shadow-2xl items-center">
            <View
              className={`size-16 rounded-full items-center justify-center mb-4 ${
                modalConfig.type === "success" ? "bg-emerald-50" : "bg-red-50"
              }`}
            >
              <Ionicons
                name={
                  modalConfig.type === "success"
                    ? "checkmark-circle"
                    : "close-circle"
                }
                size={32}
                color={modalConfig.type === "success" ? "#10b981" : "#ef4444"}
              />
            </View>

            <Text
              className={`text-slate-900 font-bold text-lg text-center ${
                modalConfig.message ? "mb-2" : "mb-6"
              }`}
            >
              {modalConfig.title}
            </Text>

            {!!modalConfig.message && (
              <Text className="text-slate-500 text-sm text-center mb-6 leading-relaxed px-2">
                {modalConfig.message}
              </Text>
            )}

            <TouchableOpacity
              activeOpacity={0.8}
              onPress={() => {
                const goBack = modalConfig.shouldGoBack;
                setModalConfig((prev) => ({ ...prev, visible: false }));
                if (goBack) router.back();
              }}
              className={`w-full py-3.5 rounded-2xl items-center shadow-sm ${
                modalConfig.type === "success" ? "bg-emerald-500" : "bg-red-500"
              }`}
            >
              <Text className="text-white font-bold text-sm">Oke</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
}
