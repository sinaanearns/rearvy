package com.rearvy.android

import com.rearvy.android.data.config.RearvyConfigStore
import org.junit.Assert.assertEquals
import org.junit.Test

class RearvyConfigTest {
    @Test
    fun `normalizeUrl handles blanks, missing schemes, and trailing slashes`() {
        assertEquals(RearvyConfigStore.PROD_URL, RearvyConfigStore.normalizeUrl(""))
        assertEquals(RearvyConfigStore.PROD_URL, RearvyConfigStore.normalizeUrl("   "))
        assertEquals("https://www.rearvy.com", RearvyConfigStore.normalizeUrl("https://www.rearvy.com/"))
        assertEquals("http://10.0.2.2:3000", RearvyConfigStore.normalizeUrl("http://10.0.2.2:3000///"))
        assertEquals("https://staging.rearvy.com", RearvyConfigStore.normalizeUrl("staging.rearvy.com/"))
    }
}
