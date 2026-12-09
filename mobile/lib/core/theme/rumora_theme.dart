import 'package:flutter/material.dart';

class RumoraColors {
  static const Color turquoise = Color(0xFF28C9B9);
  static const Color turquoiseDark = Color(0xFF1AA798);
  static const Color mint = Color(0xFFB8F5E9);
  static const Color white = Color(0xFFFFFFFF);
  static const Color background = Color(0xFFF7FAFA);
  static const Color textPrimary = Color(0xFF20252A);
  static const Color textSecondary = Color(0xFF849197);
  static const Color border = Color(0xFFE9EEEE);
  static const Color coral = Color(0xFFF3A58E);
  static const Color danger = Color(0xFFD64545);

  static const LinearGradient headerGradient = LinearGradient(
    begin: Alignment.topLeft,
    end: Alignment.bottomRight,
    colors: [turquoise, Color(0xFF5CD9CC), mint],
  );
}

class RumoraTheme {
  static ThemeData light() {
    final baseScheme = ColorScheme.fromSeed(
      seedColor: RumoraColors.turquoise,
      brightness: Brightness.light,
      primary: RumoraColors.turquoise,
      onPrimary: RumoraColors.white,
      secondary: RumoraColors.coral,
      onSecondary: RumoraColors.textPrimary,
      surface: RumoraColors.white,
      onSurface: RumoraColors.textPrimary,
      outline: RumoraColors.border,
      error: RumoraColors.danger,
    );

    return ThemeData(
      useMaterial3: true,
      colorScheme: baseScheme,
      scaffoldBackgroundColor: RumoraColors.background,
      appBarTheme: const AppBarTheme(
        backgroundColor: RumoraColors.white,
        foregroundColor: RumoraColors.textPrimary,
        elevation: 0,
        scrolledUnderElevation: 0.5,
        centerTitle: false,
        titleTextStyle: TextStyle(
          color: RumoraColors.textPrimary,
          fontSize: 19,
          fontWeight: FontWeight.w700,
          letterSpacing: -0.2,
        ),
      ),
      cardTheme: CardThemeData(
        color: RumoraColors.white,
        elevation: 0,
        margin: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(18),
          side: const BorderSide(color: RumoraColors.border, width: 1),
        ),
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: RumoraColors.white,
        contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 13),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: const BorderSide(color: RumoraColors.border),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: const BorderSide(color: RumoraColors.border),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: const BorderSide(color: RumoraColors.turquoise, width: 1.6),
        ),
        hintStyle: const TextStyle(color: RumoraColors.textSecondary, fontSize: 14),
      ),
      elevatedButtonTheme: ElevatedButtonThemeData(
        style: ElevatedButton.styleFrom(
          backgroundColor: RumoraColors.turquoise,
          foregroundColor: RumoraColors.white,
          elevation: 0,
          minimumSize: const Size(48, 46),
          padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 12),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
          textStyle: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14),
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          foregroundColor: RumoraColors.textPrimary,
          side: const BorderSide(color: RumoraColors.border),
          minimumSize: const Size(48, 44),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
          textStyle: const TextStyle(fontWeight: FontWeight.w600, fontSize: 14),
        ),
      ),
      chipTheme: ChipThemeData(
        backgroundColor: RumoraColors.white,
        selectedColor: RumoraColors.mint.withValues(alpha: 0.65),
        side: const BorderSide(color: RumoraColors.border),
        labelStyle: const TextStyle(
          color: RumoraColors.textPrimary,
          fontSize: 12.5,
          fontWeight: FontWeight.w600,
        ),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(999)),
      ),
      textTheme: const TextTheme(
        headlineSmall: TextStyle(
          color: RumoraColors.textPrimary,
          fontSize: 22,
          fontWeight: FontWeight.w800,
          letterSpacing: -0.4,
        ),
        titleMedium: TextStyle(
          color: RumoraColors.textPrimary,
          fontSize: 16,
          fontWeight: FontWeight.w700,
        ),
        bodyMedium: TextStyle(
          color: RumoraColors.textPrimary,
          fontSize: 14.5,
          height: 1.42,
        ),
        bodySmall: TextStyle(
          color: RumoraColors.textSecondary,
          fontSize: 12.5,
        ),
      ),
    );
  }
}
