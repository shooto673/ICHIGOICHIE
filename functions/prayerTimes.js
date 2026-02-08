/**
 * 礼拝時間計算 Cloud Function
 *
 * 位置情報（緯度・経度）と日付から礼拝時間とキブラ方向を計算する。
 * adhanライブラリを使用。
 */

const functions = require("firebase-functions");
const adhan = require("adhan");
const cors = require("cors")({ origin: true });

// 計算方法のマッピング
const CALCULATION_METHODS = {
  MWL: adhan.CalculationMethod.MuslimWorldLeague,
  ISNA: adhan.CalculationMethod.NorthAmerica,
  Egypt: adhan.CalculationMethod.Egyptian,
  Makkah: adhan.CalculationMethod.UmmAlQura,
  Karachi: adhan.CalculationMethod.Karachi,
};

// メッカの座標（キブラ方向計算用）
const MECCA_LAT = 21.4225;
const MECCA_LNG = 39.8262;

// 時刻フォーマット（HH:MM）
function formatTime(dateObj) {
  const hours = dateObj.getHours().toString().padStart(2, "0");
  const minutes = dateObj.getMinutes().toString().padStart(2, "0");
  return `${hours}:${minutes}`;
}

// キブラ方向の計算（大圏航路方位角）
function calculateQibla(latitude, longitude) {
  const lat1 = (latitude * Math.PI) / 180;
  const lng1 = (longitude * Math.PI) / 180;
  const lat2 = (MECCA_LAT * Math.PI) / 180;
  const lng2 = (MECCA_LNG * Math.PI) / 180;

  const dLng = lng2 - lng1;
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  let bearing = (Math.atan2(y, x) * 180) / Math.PI;

  // 0-360度に正規化
  bearing = (bearing + 360) % 360;

  // コンパス方位を計算
  const directions = ["N", "N-NE", "NE", "E-NE", "E", "E-SE", "SE", "S-SE",
    "S", "S-SW", "SW", "W-SW", "W", "W-NW", "NW", "N-NW"];
  const index = Math.round(bearing / 22.5) % 16;

  return {
    direction: Math.round(bearing * 100) / 100,
    compass: directions[index],
  };
}

// 指定日の礼拝時間を計算
function getPrayerTimesForDate(date, latitude, longitude, method) {
  const coordinates = new adhan.Coordinates(latitude, longitude);
  const calcMethod = CALCULATION_METHODS[method] || CALCULATION_METHODS.MWL;
  const params = calcMethod();
  const prayerTimes = new adhan.PrayerTimes(coordinates, date, params);

  return {
    fajr: formatTime(prayerTimes.fajr),
    sunrise: formatTime(prayerTimes.sunrise),
    dhuhr: formatTime(prayerTimes.dhuhr),
    asr: formatTime(prayerTimes.asr),
    maghrib: formatTime(prayerTimes.maghrib),
    isha: formatTime(prayerTimes.isha),
  };
}

// 次の礼拝までの残り時間を計算
function getNextPrayer(prayerTimes, now) {
  const prayers = ["fajr", "sunrise", "dhuhr", "asr", "maghrib", "isha"];
  const nowMinutes = now.getHours() * 60 + now.getMinutes();

  for (const prayer of prayers) {
    const [h, m] = prayerTimes[prayer].split(":").map(Number);
    const prayerMinutes = h * 60 + m;

    if (prayerMinutes > nowMinutes) {
      const remaining = prayerMinutes - nowMinutes;
      const remainHours = Math.floor(remaining / 60);
      const remainMins = remaining % 60;
      return {
        name: prayer.charAt(0).toUpperCase() + prayer.slice(1),
        time: prayerTimes[prayer],
        remaining: remainHours > 0 ? `${remainHours}h ${remainMins}m` : `${remainMins}m`,
      };
    }
  }

  // すべての礼拝が終了 → 翌日のFajr
  return {
    name: "Fajr (tomorrow)",
    time: prayerTimes.fajr,
    remaining: "Tomorrow",
  };
}

// キャッシュ（メモリ内、1日有効）
const cache = new Map();

function getCacheKey(lat, lng, date, method) {
  return `${lat.toFixed(4)}_${lng.toFixed(4)}_${date}_${method}`;
}

// メインのCloud Function
exports.getPrayerTimes = functions.region("asia-northeast1").https.onRequest((req, res) => {
  cors(req, res, async () => {
    try {
      if (req.method !== "GET") {
        return res.status(405).json({ error: "Method not allowed" });
      }

      // パラメータ取得
      const lat = parseFloat(req.query.lat);
      const lng = parseFloat(req.query.lng);
      const dateStr = req.query.date;
      const dateFrom = req.query.date_from;
      const dateTo = req.query.date_to;
      const method = req.query.method || "MWL";

      // バリデーション
      if (isNaN(lat) || lat < -90 || lat > 90) {
        return res.status(400).json({ error: "無効な緯度です（-90〜90）" });
      }
      if (isNaN(lng) || lng < -180 || lng > 180) {
        return res.status(400).json({ error: "無効な経度です（-180〜180）" });
      }
      if (!CALCULATION_METHODS[method]) {
        return res.status(400).json({
          error: `無効な計算方法です。有効値: ${Object.keys(CALCULATION_METHODS).join(", ")}`,
        });
      }

      // キブラ方向を計算
      const qibla = calculateQibla(lat, lng);

      // 日付範囲モード
      if (dateFrom && dateTo) {
        const start = new Date(dateFrom);
        const end = new Date(dateTo);

        if (isNaN(start.getTime()) || isNaN(end.getTime())) {
          return res.status(400).json({ error: "無効な日付形式です（YYYY-MM-DD）" });
        }

        // 最大31日間
        const diffDays = (end - start) / (1000 * 60 * 60 * 24);
        if (diffDays < 0 || diffDays > 31) {
          return res.status(400).json({ error: "日付範囲は0〜31日間で指定してください" });
        }

        const results = {};
        const current = new Date(start);
        while (current <= end) {
          const ds = current.toISOString().split("T")[0];
          const cacheKey = getCacheKey(lat, lng, ds, method);

          if (cache.has(cacheKey)) {
            results[ds] = cache.get(cacheKey);
          } else {
            const times = getPrayerTimesForDate(current, lat, lng, method);
            cache.set(cacheKey, times);
            results[ds] = times;
          }

          current.setDate(current.getDate() + 1);
        }

        return res.status(200).json({
          location: { latitude: lat, longitude: lng },
          method,
          timezone: "Asia/Tokyo",
          date_from: dateFrom,
          date_to: dateTo,
          times: results,
          qibla,
        });
      }

      // 単一日付モード
      const date = dateStr ? new Date(dateStr) : new Date();
      if (isNaN(date.getTime())) {
        return res.status(400).json({ error: "無効な日付形式です（YYYY-MM-DD）" });
      }

      const dateKey = date.toISOString().split("T")[0];
      const cacheKey = getCacheKey(lat, lng, dateKey, method);

      let times;
      if (cache.has(cacheKey)) {
        times = cache.get(cacheKey);
      } else {
        times = getPrayerTimesForDate(date, lat, lng, method);
        cache.set(cacheKey, times);
      }

      // 次の礼拝情報
      const nextPrayer = getNextPrayer(times, new Date());

      return res.status(200).json({
        date: dateKey,
        location: { latitude: lat, longitude: lng },
        method,
        timezone: "Asia/Tokyo",
        times,
        qibla,
        next_prayer: nextPrayer,
      });
    } catch (error) {
      console.error("礼拝時間計算エラー:", error);
      return res.status(500).json({ error: "礼拝時間の計算中にエラーが発生しました" });
    }
  });
});
