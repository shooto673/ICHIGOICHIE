// FlutterFlow Custom Action: getNextPrayer
// 現在時刻から次の礼拝を特定し、残り時間を計算する

Map<String, String> getNextPrayer(
  Map<String, String> prayerTimes,
) {
  final now = DateTime.now();
  final int nowMinutes = now.hour * 60 + now.minute;

  // 礼拝の順序（表示名付き）
  final List<Map<String, String>> prayers = [
    {'key': 'fajr', 'name': 'Fajr'},
    {'key': 'sunrise', 'name': 'Sunrise'},
    {'key': 'dhuhr', 'name': 'Dhuhr'},
    {'key': 'asr', 'name': 'Asr'},
    {'key': 'maghrib', 'name': 'Maghrib'},
    {'key': 'isha', 'name': 'Isha'},
  ];

  for (final prayer in prayers) {
    final String? timeStr = prayerTimes[prayer['key']!];
    if (timeStr == null || timeStr.isEmpty) continue;

    final parts = timeStr.split(':');
    if (parts.length != 2) continue;

    final int prayerMinutes =
        int.parse(parts[0]) * 60 + int.parse(parts[1]);

    // 現在時刻より後の礼拝を検出
    if (prayerMinutes > nowMinutes) {
      final int remaining = prayerMinutes - nowMinutes;
      final int hours = remaining ~/ 60;
      final int mins = remaining % 60;

      String remainingStr;
      if (hours > 0) {
        remainingStr = '${hours}h ${mins}m';
      } else {
        remainingStr = '${mins}m';
      }

      return {
        'name': prayer['name']!,
        'time': timeStr,
        'remaining': remainingStr,
      };
    }
  }

  // 本日のすべての礼拝が終了した場合 → 翌日のFajr
  return {
    'name': 'Fajr',
    'time': prayerTimes['fajr'] ?? '--:--',
    'remaining': 'Tomorrow',
  };
}
