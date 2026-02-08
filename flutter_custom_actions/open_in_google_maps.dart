// FlutterFlow Custom Action: openInGoogleMaps
// Google MapsアプリまたはブラウザでURLスキームを使って開く

import 'package:url_launcher/url_launcher.dart';

Future<void> openInGoogleMaps(
  double latitude,
  double longitude,
  String label,
) async {
  // ラベルをURLエンコード
  final String encodedLabel = Uri.encodeComponent(label);

  // Google Maps URLスキーム（iOS/Android対応）
  final String googleMapsUrl =
      'https://www.google.com/maps/search/?api=1&query=$latitude,$longitude&query_place_id=$encodedLabel';

  // Google Mapsアプリ用URLスキーム
  final String googleMapsAppUrl =
      'comgooglemaps://?q=$latitude,$longitude&label=$encodedLabel';

  // アプリが利用可能ならアプリで開く、そうでなければブラウザで開く
  final Uri appUri = Uri.parse(googleMapsAppUrl);
  final Uri webUri = Uri.parse(googleMapsUrl);

  if (await canLaunchUrl(appUri)) {
    await launchUrl(appUri);
  } else {
    await launchUrl(webUri, mode: LaunchMode.externalApplication);
  }
}
