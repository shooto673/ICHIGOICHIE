// FlutterFlow Custom Action: formatPrayerTime
// DateTimeをローカルタイムゾーンの"HH:mm"形式に変換する

String formatPrayerTime(
  DateTime prayerTime,
  String timezone,
) {
  // FlutterFlowではタイムゾーンライブラリが制限されるため、
  // UTCからのオフセットを使用して簡易変換
  // 日本標準時（JST）はUTC+9

  DateTime localTime;

  switch (timezone) {
    case 'Asia/Tokyo':
      localTime = prayerTime.toUtc().add(const Duration(hours: 9));
      break;
    case 'Asia/Kuala_Lumpur':
    case 'Asia/Singapore':
      localTime = prayerTime.toUtc().add(const Duration(hours: 8));
      break;
    case 'Asia/Jakarta':
      localTime = prayerTime.toUtc().add(const Duration(hours: 7));
      break;
    default:
      // デフォルトはJST
      localTime = prayerTime.toUtc().add(const Duration(hours: 9));
  }

  // HH:mm形式にフォーマット
  final String hours = localTime.hour.toString().padLeft(2, '0');
  final String minutes = localTime.minute.toString().padLeft(2, '0');

  return '$hours:$minutes';
}
