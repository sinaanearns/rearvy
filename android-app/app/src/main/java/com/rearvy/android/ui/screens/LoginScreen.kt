package com.rearvy.android.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.MailOutline
import androidx.compose.material.icons.outlined.PersonOutline
import androidx.compose.material.icons.outlined.Visibility
import androidx.compose.material.icons.outlined.VisibilityOff
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import androidx.credentials.exceptions.NoCredentialException
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import com.rearvy.android.R
import com.rearvy.android.data.config.FirebaseDefaults
import com.rearvy.android.service.MariaOverlayService
import com.rearvy.android.ui.components.RearvySkyBackground
import com.rearvy.android.ui.theme.RearvyColors
import com.rearvy.android.viewmodel.AppUiState
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun LoginScreen(
    appState: AppUiState,
    onSignInEmail: (String, String) -> Unit,
    onSignUpEmail: (String, String, String) -> Unit,
    onSignInGoogleToken: (String) -> Unit,
    onSignInApple: () -> Unit,
    onSendPasswordReset: (String) -> Unit,
    onAuthError: (String?) -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()

    var isSignUp by remember { mutableStateOf(false) }
    var name by remember { mutableStateOf("") }
    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var passwordVisible by remember { mutableStateOf(false) }

    RearvySkyBackground(
        isOffline = appState.isOffline,
        modifier = Modifier.fillMaxSize()
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .statusBarsPadding()
                .navigationBarsPadding()
                .imePadding()
                .verticalScroll(rememberScrollState())
        ) {
            Spacer(modifier = Modifier.weight(1f, fill = true))

            // Centered Frosted White Auth Card matching AUTH_CARD_CLASS (rounded-[20px], bg-white/90)
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 20.dp, vertical = 16.dp),
                contentAlignment = Alignment.Center
            ) {
                Surface(
                    modifier = Modifier
                        .fillMaxWidth()
                        .widthIn(max = 448.dp),
                    shape = RoundedCornerShape(RearvyColors.AuthCardRadius),
                    color = Color.White.copy(alpha = 0.92f),
                    border = BorderStroke(1.dp, RearvyColors.AuthCardBorder),
                    shadowElevation = 20.dp
                ) {
                    Column(modifier = Modifier.fillMaxWidth()) {
                        // CardHeader (AUTH_CARD_HEADER_CLASS)
                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(start = 24.dp, end = 24.dp, top = 28.dp, bottom = 22.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            Text(
                                text = if (isSignUp) "Create your Rearvy account" else "Welcome back",
                                color = RearvyColors.AuthCardTitle,
                                fontSize = 24.sp,
                                fontWeight = FontWeight.SemiBold,
                                textAlign = TextAlign.Center
                            )
                            Text(
                                text = if (isSignUp) "Sign up to start working with Rearvy AI" else "Sign in to Rearvy AI",
                                color = RearvyColors.AuthCardMuted,
                                fontSize = 14.sp,
                                textAlign = TextAlign.Center
                            )
                        }

                        // CardContent (AUTH_FORM_BODY_CLASS)
                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(start = 24.dp, end = 24.dp, bottom = 24.dp),
                            verticalArrangement = Arrangement.spacedBy(16.dp)
                        ) {
                            if (isSignUp) {
                                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                    Row(
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                                    ) {
                                        Icon(
                                            imageVector = Icons.Outlined.PersonOutline,
                                            contentDescription = null,
                                            tint = Color(0xFF94A3B8),
                                            modifier = Modifier.size(15.dp)
                                        )
                                        Text(
                                            text = "Full name",
                                            color = RearvyColors.AuthCardBody,
                                            fontSize = 14.sp,
                                            fontWeight = FontWeight.Medium
                                        )
                                    }
                                    OutlinedTextField(
                                        value = name,
                                        onValueChange = { name = it },
                                        placeholder = {
                                            Text("Jane Smith", color = RearvyColors.AuthCardMuted, fontSize = 14.sp)
                                        },
                                        singleLine = true,
                                        enabled = !appState.authBusy,
                                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Next),
                                        shape = RoundedCornerShape(12.dp),
                                        modifier = Modifier.fillMaxWidth(),
                                        colors = authCardInputColors()
                                    )
                                }
                            }

                            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                                ) {
                                    Icon(
                                        imageVector = Icons.Outlined.MailOutline,
                                        contentDescription = null,
                                        tint = Color(0xFF94A3B8),
                                        modifier = Modifier.size(15.dp)
                                    )
                                    Text(
                                        text = if (isSignUp) "Email" else "Email or business sign-in",
                                        color = RearvyColors.AuthCardBody,
                                        fontSize = 14.sp,
                                        fontWeight = FontWeight.Medium
                                    )
                                }
                                OutlinedTextField(
                                    value = email,
                                    onValueChange = { email = it },
                                    placeholder = {
                                        Text(
                                            text = if (isSignUp) "you@example.com" else "you@example.com or acme-sara",
                                            color = RearvyColors.AuthCardMuted,
                                            fontSize = 14.sp
                                        )
                                    },
                                    singleLine = true,
                                    enabled = !appState.authBusy,
                                    keyboardOptions = KeyboardOptions(
                                        keyboardType = KeyboardType.Email,
                                        imeAction = ImeAction.Next
                                    ),
                                    shape = RoundedCornerShape(12.dp),
                                    modifier = Modifier.fillMaxWidth(),
                                    colors = authCardInputColors()
                                )
                            }

                            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                                ) {
                                    Icon(
                                        imageVector = Icons.Outlined.Lock,
                                        contentDescription = null,
                                        tint = Color(0xFF94A3B8),
                                        modifier = Modifier.size(15.dp)
                                    )
                                    Text(
                                        text = "Password",
                                        color = RearvyColors.AuthCardBody,
                                        fontSize = 14.sp,
                                        fontWeight = FontWeight.Medium
                                    )
                                }
                                OutlinedTextField(
                                    value = password,
                                    onValueChange = { password = it },
                                    placeholder = {
                                        Text(
                                            text = if (isSignUp) "At least 8 characters" else "Your password",
                                            color = RearvyColors.AuthCardMuted,
                                            fontSize = 14.sp
                                        )
                                    },
                                    singleLine = true,
                                    enabled = !appState.authBusy,
                                    keyboardOptions = KeyboardOptions(
                                        keyboardType = KeyboardType.Password,
                                        imeAction = ImeAction.Done
                                    ),
                                    keyboardActions = KeyboardActions(
                                        onDone = {
                                            if (!appState.authBusy) {
                                                if (isSignUp) onSignUpEmail(name, email, password)
                                                else onSignInEmail(email, password)
                                            }
                                        }
                                    ),
                                    visualTransformation = if (passwordVisible) {
                                        VisualTransformation.None
                                    } else {
                                        PasswordVisualTransformation()
                                    },
                                    trailingIcon = {
                                        IconButton(onClick = { passwordVisible = !passwordVisible }) {
                                            Icon(
                                                imageVector = if (passwordVisible) {
                                                    Icons.Outlined.VisibilityOff
                                                } else {
                                                    Icons.Outlined.Visibility
                                                },
                                                contentDescription = "Toggle password",
                                                tint = RearvyColors.AuthCardMuted
                                            )
                                        }
                                    },
                                    shape = RoundedCornerShape(12.dp),
                                    modifier = Modifier.fillMaxWidth(),
                                    colors = authCardInputColors()
                                )

                                if (!isSignUp) {
                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        horizontalArrangement = Arrangement.End
                                    ) {
                                        Text(
                                            text = "Forgot password?",
                                            color = RearvyColors.AuthCardMuted,
                                            fontSize = 12.sp,
                                            fontWeight = FontWeight.Medium,
                                            modifier = Modifier
                                                .clickable(enabled = !appState.authBusy) {
                                                    onSendPasswordReset(email)
                                                }
                                                .padding(vertical = 2.dp)
                                        )
                                    }
                                }
                            }

                            appState.authError?.let { err ->
                                Surface(
                                    color = Color(0xFFFEF2F2),
                                    border = BorderStroke(1.dp, Color(0xFFFECACA)),
                                    shape = RoundedCornerShape(RearvyColors.RadiusMd),
                                    modifier = Modifier.fillMaxWidth()
                                ) {
                                    Text(
                                        text = err,
                                        color = Color(0xFFB91C1C),
                                        fontSize = 13.sp,
                                        lineHeight = 19.sp,
                                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp)
                                    )
                                }
                            }

                            appState.authNotice?.let { note ->
                                Surface(
                                    color = Color(0xFFECFDF5),
                                    border = BorderStroke(1.dp, Color(0xFFA7F3D0)),
                                    shape = RoundedCornerShape(RearvyColors.RadiusMd),
                                    modifier = Modifier.fillMaxWidth()
                                ) {
                                    Text(
                                        text = note,
                                        color = Color(0xFF047857),
                                        fontSize = 13.sp,
                                        lineHeight = 19.sp,
                                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp)
                                    )
                                }
                            }

                            // AUTH_PRIMARY_BUTTON_CLASS: h-11 w-full rounded-full bg-[#0b0b0f] text-white
                            Button(
                                onClick = {
                                    if (isSignUp) {
                                        onSignUpEmail(name, email, password)
                                    } else {
                                        onSignInEmail(email, password)
                                    }
                                },
                                enabled = !appState.authBusy,
                                shape = CircleShape,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(46.dp),
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = RearvyColors.AuthPrimaryButton,
                                    contentColor = Color.White,
                                    disabledContainerColor = RearvyColors.AuthPrimaryButton.copy(alpha = 0.65f),
                                    disabledContentColor = Color.White
                                )
                            ) {
                                if (appState.authBusy) {
                                    CircularProgressIndicator(
                                        modifier = Modifier.size(18.dp),
                                        strokeWidth = 2.dp,
                                        color = Color.White
                                    )
                                    Spacer(Modifier.size(8.dp))
                                }
                                Text(
                                    text = if (isSignUp) "Create account" else "Sign in",
                                    fontSize = 14.sp,
                                    fontWeight = FontWeight.SemiBold
                                )
                            }

                            AuthProviderButton(
                                label = "Continue with Google",
                                onClick = {
                                    onAuthError(null)
                                    scope.launch {
                                        MariaOverlayService.setAuthFlowActive(true)
                                        try {
                                            val credentialManager = CredentialManager.create(context)
                                            val signInWithGoogleOption = GetSignInWithGoogleOption
                                                .Builder(FirebaseDefaults.GOOGLE_WEB_CLIENT_ID)
                                                .build()
                                            val request = GetCredentialRequest.Builder()
                                                .addCredentialOption(signInWithGoogleOption)
                                                .build()
                                            val result = credentialManager.getCredential(
                                                context = context,
                                                request = request
                                            )
                                            val cred = result.credential
                                            if (cred is CustomCredential &&
                                                cred.type == GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL
                                            ) {
                                                val tokenCred = GoogleIdTokenCredential.createFrom(cred.data)
                                                onSignInGoogleToken(tokenCred.idToken)
                                            } else {
                                                onAuthError("Unsupported Google credential returned.")
                                            }
                                        } catch (_: GetCredentialCancellationException) {
                                            // User dismissed the Google account picker; keep the form clean.
                                        } catch (_: NoCredentialException) {
                                            onAuthError(
                                                "No Google account is available on this device. Add one in Android Settings or sign in with email."
                                            )
                                        } catch (e: GetCredentialException) {
                                            val raw = e.errorMessage?.toString().orEmpty().ifBlank { e.message.orEmpty() }
                                            if (raw.contains("28444") || raw.contains("Developer console", ignoreCase = true)) {
                                                onAuthError(
                                                    "Google Sign-In is not configured for this build's signing key. Register its SHA-1 in Firebase Console or sign in with email."
                                                )
                                            } else {
                                                onAuthError(
                                                    raw.ifBlank { "Google Sign-In failed. Try again or use Email & Password." }
                                                )
                                            }
                                        } catch (t: Throwable) {
                                            onAuthError(
                                                t.message ?: "Google Sign-In unavailable on this build. Use Email & Password."
                                            )
                                        } finally {
                                            MariaOverlayService.setAuthFlowActive(false)
                                        }
                                    }
                                },
                                enabled = !appState.authBusy
                            ) {
                                Text(
                                    text = "G",
                                    color = Color(0xFF4285F4),
                                    fontSize = 16.sp,
                                    fontWeight = FontWeight.Bold
                                )
                            }

                            AuthProviderButton(
                                label = "Continue with Apple",
                                onClick = onSignInApple,
                                enabled = !appState.authBusy
                            ) {
                                Image(
                                    painter = painterResource(R.drawable.apple_sign_in_logo),
                                    contentDescription = null,
                                    modifier = Modifier.size(16.dp)
                                )
                            }
                        }

                        // CardFooter (AUTH_FOOTER_CLASS)
                        HorizontalDivider(color = Color(0xB3E2E8F0))
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .background(Color.White.copy(alpha = 0.45f))
                                .clickable {
                                    isSignUp = !isSignUp
                                    onAuthError(null)
                                }
                                .padding(horizontal = 24.dp, vertical = 18.dp),
                            contentAlignment = Alignment.Center
                        ) {
                            Text(
                                text = buildAnnotatedString {
                                    withStyle(SpanStyle(color = Color(0xFF475569))) {
                                        append(if (isSignUp) "Already have an account? " else "New to Rearvy? ")
                                    }
                                    withStyle(
                                        SpanStyle(
                                            color = RearvyColors.AuthCardTitle,
                                            fontWeight = FontWeight.SemiBold,
                                            textDecoration = TextDecoration.Underline
                                        )
                                    ) {
                                        append(if (isSignUp) "Sign in" else "Create an account")
                                    }
                                },
                                fontSize = 14.sp
                            )
                        }
                    }
                }
            }

            Spacer(modifier = Modifier.weight(1f, fill = true))
        }
    }

}

@Composable
private fun AuthProviderButton(
    label: String,
    onClick: () -> Unit,
    enabled: Boolean,
    logo: @Composable () -> Unit
) {
    OutlinedButton(
        onClick = onClick,
        enabled = enabled,
        shape = CircleShape,
        border = BorderStroke(1.dp, RearvyColors.AuthGoogleBorder),
        colors = ButtonDefaults.outlinedButtonColors(
            containerColor = Color.White,
            contentColor = RearvyColors.AuthGoogleText
        ),
        modifier = Modifier.fillMaxWidth().height(46.dp)
    ) {
        Box(Modifier.size(18.dp), contentAlignment = Alignment.Center) { logo() }
        Spacer(Modifier.size(10.dp))
        Text(label, fontSize = 14.sp, fontWeight = FontWeight.Medium)
    }
}

@Composable
private fun authCardInputColors() = OutlinedTextFieldDefaults.colors(
    focusedTextColor = RearvyColors.AuthCardTitle,
    unfocusedTextColor = RearvyColors.AuthCardTitle,
    disabledTextColor = RearvyColors.AuthCardMuted,
    focusedBorderColor = Color(0xFF6366F1),
    unfocusedBorderColor = RearvyColors.AuthInputBorder,
    focusedContainerColor = Color.White,
    unfocusedContainerColor = Color.White.copy(alpha = 0.85f),
    cursorColor = RearvyColors.AuthCardTitle
)

@Composable
fun rearvyTextFieldColors() = OutlinedTextFieldDefaults.colors(
    focusedTextColor = RearvyColors.TextPrimary,
    unfocusedTextColor = RearvyColors.TextPrimary,
    focusedBorderColor = RearvyColors.BorderInput,
    unfocusedBorderColor = RearvyColors.BorderSubtle,
    focusedLabelColor = RearvyColors.TextSecondary,
    unfocusedLabelColor = RearvyColors.TextMuted,
    cursorColor = RearvyColors.TextPrimary,
    focusedContainerColor = RearvyColors.Card,
    unfocusedContainerColor = RearvyColors.Card
)
