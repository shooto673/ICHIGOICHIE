// FlutterFlow Custom Action: calculateDistance
// Haversine公式で2点間の距離を計算（km単位）

import 'dart:math';

double calculateDistance(
  double lat1,
  double lng1,
  double lat2,
  double lng2,
) {
  // 地球の半径（km）
  const double earthRadius = 6371.0;

  // 緯度・経度をラジアンに変換
  final double dLat = _degreesToRadians(lat2 - lat1);
  final double dLng = _degreesToRadians(lng2 - lng1);

  final double a = sin(dLat / 2) * sin(dLat / 2) +
      cos(_degreesToRadians(lat1)) *
          cos(_degreesToRadians(lat2)) *
          sin(dLng / 2) *
          sin(dLng / 2);

  final double c = 2 * atan2(sqrt(a), sqrt(1 - a));

  return earthRadius * c;
}

// 度数法からラジアンへの変換
double _degreesToRadians(double degrees) {
  return degrees * pi / 180;
}
