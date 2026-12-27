package com.rearvy.android

import com.rearvy.android.data.model.MariaFamiliarity
import org.junit.Assert.assertEquals
import org.junit.Test

class MariaFamiliarityTest {
    @Test
    fun onlyAnUnintroducedUserGetsTheIntroduction() {
        assertEquals(MariaFamiliarity.NEW, MariaFamiliarity.fromProgress(MariaFamiliarity.UNINTRODUCED))
        assertEquals(MariaFamiliarity.RETURNING, MariaFamiliarity.fromProgress(0))
        assertEquals(MariaFamiliarity.RETURNING, MariaFamiliarity.fromProgress(1))
        assertEquals(MariaFamiliarity.RETURNING, MariaFamiliarity.fromProgress(4))
        assertEquals(MariaFamiliarity.FAMILIAR, MariaFamiliarity.fromProgress(5))
    }
}
