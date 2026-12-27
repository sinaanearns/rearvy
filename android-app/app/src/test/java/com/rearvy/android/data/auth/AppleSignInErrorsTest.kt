package com.rearvy.android.data.auth

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class AppleSignInErrorsTest {
    @Test
    fun closingTheProviderDoesNotShowAnError() {
        assertNull(appleSignInError("ERROR_WEB_CONTEXT_CANCELED"))
    }

    @Test
    fun anExistingAccountKeepsItsOriginalSignInMethod() {
        assertEquals(
            "An account already uses this email. Sign in with your original method.",
            appleSignInError("ERROR_ACCOUNT_EXISTS_WITH_DIFFERENT_CREDENTIAL")
        )
    }

    @Test
    fun providerConfigurationFailuresOfferAnotherMethod() {
        assertEquals(
            "Apple sign-in is unavailable on this build. Use another sign-in method.",
            appleSignInError("ERROR_OPERATION_NOT_ALLOWED")
        )
    }
}
