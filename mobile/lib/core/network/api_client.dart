import 'dart:typed_data';
import 'package:dio/dio.dart';
import '../config/app_config.dart';
import '../storage/token_storage.dart';

class ApiException implements Exception {
  final String message;
  final int? statusCode;
  final String? code;

  ApiException(this.message, {this.statusCode, this.code});

  @override
  String toString() => message;
}

class RumoraApiClient {
  final Dio _dio;
  final TokenStorage tokenStorage;
  bool _refreshing = false;

  RumoraApiClient({required this.tokenStorage, String? baseUrl})
      : _dio = Dio(
          BaseOptions(
            baseUrl: baseUrl ?? AppConfig.apiBaseUrl,
            connectTimeout: const Duration(seconds: 12),
            receiveTimeout: const Duration(seconds: 15),
            headers: {'Content-Type': 'application/json'},
          ),
        ) {
    _dio.interceptors.add(
      InterceptorsWrapper(
        onRequest: (options, handler) async {
          final token = await tokenStorage.getAccessToken();
          if (token != null && token.isNotEmpty) {
            options.headers['Authorization'] = 'Bearer $token';
          }
          handler.next(options);
        },
        onError: (err, handler) async {
          if (err.response?.statusCode == 401 &&
              !_refreshing &&
              !err.requestOptions.path.contains('/auth/refresh')) {
            final refresh = await tokenStorage.getRefreshToken();
            if (refresh != null && refresh.isNotEmpty) {
              _refreshing = true;
              try {
                final refreshResp = await _dio.post<Map<String, dynamic>>(
                  '/api/v1/auth/refresh',
                  data: {'refreshToken': refresh},
                );
                final data = refreshResp.data;
                if (data != null && data['accessToken'] != null) {
                  await tokenStorage.saveTokens(
                    accessToken: data['accessToken'] as String,
                    refreshToken: data['refreshToken'] as String,
                  );
                  err.requestOptions.headers['Authorization'] = 'Bearer ${data['accessToken']}';
                  final retry = await _dio.fetch<dynamic>(err.requestOptions);
                  _refreshing = false;
                  return handler.resolve(retry);
                }
              } catch (_) {
                await tokenStorage.clear();
              } finally {
                _refreshing = false;
              }
            }
          }
          handler.next(err);
        },
      ),
    );
  }

  Future<Map<String, dynamic>> get(String path, {Map<String, dynamic>? query}) async {
    try {
      final resp = await _dio.get<Map<String, dynamic>>(path, queryParameters: query);
      return resp.data ?? {};
    } on DioException catch (e) {
      throw _mapError(e);
    }
  }

  Future<Map<String, dynamic>> post(String path, {Object? data}) async {
    try {
      final resp = await _dio.post<Map<String, dynamic>>(path, data: data);
      return resp.data ?? {};
    } on DioException catch (e) {
      throw _mapError(e);
    }
  }

  Future<Map<String, dynamic>> patch(String path, {Object? data}) async {
    try {
      final resp = await _dio.patch<Map<String, dynamic>>(path, data: data);
      return resp.data ?? {};
    } on DioException catch (e) {
      throw _mapError(e);
    }
  }

  Future<Map<String, dynamic>> delete(String path, {Map<String, dynamic>? query}) async {
    try {
      final resp = await _dio.delete<Map<String, dynamic>>(path, queryParameters: query);
      return resp.data ?? {};
    } on DioException catch (e) {
      throw _mapError(e);
    }
  }

  Future<Map<String, dynamic>> uploadImageBytes(
    String path,
    Uint8List bytes, {
    String contentType = 'image/jpeg',
  }) async {
    try {
      final resp = await _dio.post<Map<String, dynamic>>(
        path,
        data: Stream.fromIterable([bytes]),
        options: Options(
          headers: {
            'Content-Type': contentType,
            'Content-Length': bytes.length,
          },
        ),
      );
      return resp.data ?? {};
    } on DioException catch (e) {
      throw _mapError(e);
    }
  }

  ApiException _mapError(DioException e) {
    final body = e.response?.data;
    if (body is Map<String, dynamic> && body['error'] is Map<String, dynamic>) {
      final err = body['error'] as Map<String, dynamic>;
      return ApiException(
        (err['message'] as String?) ?? 'Error en la solicitud',
        statusCode: e.response?.statusCode,
        code: err['code'] as String?,
      );
    }
    if (e.type == DioExceptionType.connectionTimeout ||
        e.type == DioExceptionType.connectionError) {
      final base = _dio.options.baseUrl;
      if (AppConfig.enableDevLogin) {
        return ApiException(
          'No se pudo conectar con $base. Verifica que el backend esté corriendo (`npm run dev` en backend/) y que el dispositivo alcance esa dirección.',
        );
      }
      return ApiException('No se pudo conectar con el servidor de RUMORA. Verifica tu conexión.');
    }
    return ApiException(e.message ?? 'Error inesperado', statusCode: e.response?.statusCode);
  }
}
