package com.rearvy.android.service

import org.junit.Assert.*
import org.junit.Test

class PhoneCalculationTest {
    @Test fun parsesVoiceAndTypedCalculatorRequests() {
        for (expression in listOf("twelve hundred times seven minus three hundred", "1,200 × 7 - 300", "1200x7 minus 300")) {
            assertEquals(PhoneCommand.Calculate("8100"), parsePhoneCommand("Open Calculator and calculate $expression."))
        }
        assertEquals(PhoneCommand.Calculate("17"), parsePhoneCommand("Launch calculator then compute 2 plus 5 times 3"))
        assertEquals(PhoneCommand.Calculate("4.5"), parsePhoneCommand("Open calculator and calculate twenty-seven divided by six"))
        assertEquals(PhoneCommand.OpenApp("calculator"), parsePhoneCommand("open calculator"))
    }
    @Test fun doesNotExecuteExtraInstructions() {
        assertNull(parsePhoneCommand("open calculator and calculate 4 times 3 then call Mom"))
        assertNull(parsePhoneCommand("open calculator and calculate 3 +"))
        assertEquals(PhoneCommand.Calculate("Cannot divide by zero."),parsePhoneCommand("open calculator and calculate 83 / 0"))
    }
}
