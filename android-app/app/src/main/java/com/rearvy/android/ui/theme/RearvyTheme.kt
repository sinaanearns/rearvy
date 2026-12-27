package com.rearvy.android.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

object RearvyColors {
    // Core forced-dark palette matching website/src/app/globals.css .dark
    val Background = Color(0xFF040405)        // Rearvy desktop canvas
    val Card = Color(0xFF0B0B0E)
    val CardElevated = Color(0xFF0D0D10)
    val Sidebar = Color(0xFF09090A)           // Rearvy desktop navigation
    val SidebarAccent = Color(0xFF262626)      // --sidebar-accent: oklch(0.269 0 0)
    val Muted = Color(0xFF262626)              // --muted: oklch(0.269 0 0)
    val InputBg = Color(0xFF121215)

    val TextPrimary = Color(0xFFFAFAFA)        // --foreground: oklch(0.985 0 0)
    val TextSecondary = Color(0xFFD4D4D8)
    val TextMuted = Color(0xFFA1A1AA)          // --muted-foreground: oklch(0.708 0 0)

    val BorderSubtle = Color(0x1AFFFFFF)       // rgba(255,255,255,0.10)
    val BorderInput = Color(0x26FFFFFF)        // rgba(255,255,255,0.15)
    val BorderGlass = Color(0x24FFFFFF)        // rgba(255,255,255,0.14)

    // Auth Card & SkyNav inks (from website/src/components/auth/auth-card-styles.ts & sky-nav.tsx)
    val AuthInk = Color(0xFF0B0D17)
    val AuthCardTitle = Color(0xFF020617)      // slate-950
    val AuthCardMuted = Color(0xFF64748B)      // slate-500
    val AuthCardBody = Color(0xFF334155)       // slate-700
    val AuthCardBorder = Color(0x80FFFFFF)
    val AuthInputBorder = Color(0xCCCBD5E1)
    val AuthPrimaryButton = Color(0xFF0B0B0F)
    val AuthGoogleBorder = Color(0xFF747775)
    val AuthGoogleText = Color(0xFF1F1F1F)

    // Rearvy Sky (.rearvy-sky noon, dawn, dusk from globals.css)
    val SkyNoonTop = Color(0xFFADBEF7)
    val SkyNoonUpper = Color(0xFF7F8CE6)
    val SkyNoonLower = Color(0xFF535FD4)
    val SkyNoonBottom = Color(0xFF283090)

    val SkyDawnTop = Color(0xFFB3CFFD)
    val SkyDawnUpper = Color(0xFF7EA0EC)
    val SkyDawnLower = Color(0xFF4B69D8)
    val SkyDawnBottom = Color(0xFF233894)

    val SkyDuskTop = Color(0xFFB9B1F4)
    val SkyDuskUpper = Color(0xFF8A7DE8)
    val SkyDuskLower = Color(0xFF5D4BD2)
    val SkyDuskBottom = Color(0xFF271D74)

    val SkyNightTop = Color(0xFF141830)
    val SkyNightBottom = Color(0xFF05060E)

    val SkyGlassTop = Color(0xBD3A3E5E)        // rgba(58, 62, 94, 0.74)
    val SkyGlassBottom = Color(0xCC262942)     // rgba(38, 41, 66, 0.80)

    // Exact semantic accents matching website
    val MariaVoiceBar = Color(0xFFBFEEFF)
    val WorkerTeal = Color(0xFF5EEAD4)
    val SkyBlue = Color(0xFF38BDF8)
    val EmeraldHealthy = Color(0xFF10B981)
    val AmberWarning = Color(0xFFF59E0B)
    val RedCritical = Color(0xFFEF4444)
    val InfoBlue = Color(0xFF3B82F6)

    // Standard radius matching rounded-[8px] across Rearvy dashboard
    val RadiusMd = 8.dp
    val AuthCardRadius = 20.dp
}

private val RearvyDarkColorScheme = darkColorScheme(
    primary = RearvyColors.TextPrimary,
    onPrimary = Color(0xFF171717),
    secondary = RearvyColors.Muted,
    onSecondary = RearvyColors.TextPrimary,
    tertiary = RearvyColors.InfoBlue,
    background = RearvyColors.Background,
    onBackground = RearvyColors.TextPrimary,
    surface = RearvyColors.Card,
    onSurface = RearvyColors.TextPrimary,
    surfaceVariant = RearvyColors.Sidebar,
    onSurfaceVariant = RearvyColors.TextMuted,
    outline = RearvyColors.BorderSubtle,
    error = RearvyColors.RedCritical,
    onError = Color.White
)

private val RearvyTypography = Typography(
    displaySmall = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.SemiBold,
        fontSize = 30.sp,
        lineHeight = 36.sp,
        color = RearvyColors.TextPrimary
    ),
    headlineSmall = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.SemiBold,
        fontSize = 20.sp,
        lineHeight = 26.sp,
        color = RearvyColors.TextPrimary
    ),
    titleMedium = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.SemiBold,
        fontSize = 15.sp,
        lineHeight = 22.sp,
        color = RearvyColors.TextPrimary
    ),
    bodyMedium = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.Normal,
        fontSize = 14.sp,
        lineHeight = 20.sp,
        color = RearvyColors.TextPrimary
    ),
    bodySmall = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.Normal,
        fontSize = 12.sp,
        lineHeight = 16.sp,
        color = RearvyColors.TextMuted
    ),
    labelMedium = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.Medium,
        fontSize = 12.sp,
        lineHeight = 16.sp,
        color = RearvyColors.TextSecondary
    )
)

@Composable
fun RearvyTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = RearvyDarkColorScheme,
        typography = RearvyTypography,
        content = content
    )
}
