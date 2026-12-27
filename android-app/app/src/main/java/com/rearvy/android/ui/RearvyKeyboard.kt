package com.rearvy.android.ui

import android.Manifest
import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.database.ContentObserver
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.inputmethod.InputMethodManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import com.rearvy.android.service.RearvyDictationService
import com.rearvy.android.ui.screens.rearvyTextFieldColors

@Composable
internal fun RearvyKeyboardSettings() {
    val context = LocalContext.current
    val inputMethods = context.getSystemService(InputMethodManager::class.java)
    val resolver = context.contentResolver
    val component = remember(context) { ComponentName(context, RearvyDictationService::class.java) }
    val windowFocused = LocalWindowInfo.current.isWindowFocused
    var continueSetup by rememberSaveable { mutableStateOf(false) }
    var selectingKeyboard by rememberSaveable { mutableStateOf(false) }
    var showPreview by rememberSaveable { mutableStateOf(false) }

    fun isEnabled() = inputMethods?.enabledInputMethodList?.any {
        ComponentName(it.packageName, it.serviceName) == component
    } == true

    fun isSelected() = Settings.Secure.getString(resolver, Settings.Secure.DEFAULT_INPUT_METHOD)
        ?.let(ComponentName::unflattenFromString) == component

    val requestMicrophone = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {
        showPreview = isSelected()
    }

    fun useKeyboard() {
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) ==
            PackageManager.PERMISSION_GRANTED
        ) {
            showPreview = true
        } else {
            requestMicrophone.launch(Manifest.permission.RECORD_AUDIO)
        }
    }

    fun selectKeyboard() {
        if (isSelected()) {
            useKeyboard()
        } else {
            selectingKeyboard = true
            inputMethods?.showInputMethodPicker()
        }
    }

    val openAndroidKeyboardSettings = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        continueSetup = isEnabled()
    }
    LaunchedEffect(continueSetup, windowFocused) {
        if (continueSetup && windowFocused) {
            continueSetup = false
            selectKeyboard()
        }
    }
    if (selectingKeyboard) {
        DisposableEffect(resolver, component) {
            val observer = object : ContentObserver(Handler(Looper.getMainLooper())) {
                override fun onChange(selfChange: Boolean) {
                    if (selectingKeyboard && isSelected()) {
                        selectingKeyboard = false
                        continueSetup = true
                    }
                }
            }
            resolver.registerContentObserver(
                Settings.Secure.getUriFor(Settings.Secure.DEFAULT_INPUT_METHOD), false, observer
            )
            onDispose { resolver.unregisterContentObserver(observer) }
        }
        LaunchedEffect(component) {
            // The picker can update the setting before the observer is registered.
            if (selectingKeyboard && isSelected()) {
                selectingKeyboard = false
                continueSetup = true
            }
        }
    }

    OutlinedButton(
        onClick = {
            if (isEnabled()) continueSetup = true
            else openAndroidKeyboardSettings.launch(Intent(Settings.ACTION_INPUT_METHOD_SETTINGS))
        },
        modifier = Modifier.fillMaxWidth()
    ) {
        Text("Set up Rearvy Keyboard", fontSize = 12.sp)
    }

    if (showPreview) {
        var previewText by rememberSaveable { mutableStateOf("") }
        val focusRequester = remember { FocusRequester() }
        AlertDialog(
            onDismissRequest = { showPreview = false },
            title = { Text("Rearvy Keyboard") },
            text = {
                val keyboardController = LocalSoftwareKeyboardController.current
                OutlinedTextField(
                    value = previewText,
                    onValueChange = { previewText = it },
                    label = { Text("Try the keyboard") },
                    modifier = Modifier.fillMaxWidth().focusRequester(focusRequester),
                    colors = rearvyTextFieldColors()
                )
                LaunchedEffect(Unit) {
                    focusRequester.requestFocus()
                    keyboardController?.show()
                }
            },
            confirmButton = {
                TextButton(onClick = { showPreview = false }) { Text("Done") }
            }
        )
    }
}
