package com.rearvy.android.service

import org.junit.Assert.*
import org.junit.Test

class PhoneCalculationTest {
    @Test fun appliesDiscountBeforeTaxAndRoundsOnce() {
        val prefix = "Open calculator and calculate "
        assertEquals(PhoneCommand.Calculate("510.30"), parsePhoneCommand(
            prefix + "six times ninety, then apply ten percent discount then five percent tax."))
        assertEquals(PhoneCommand.Calculate("396.58"), parsePhoneCommand(
            prefix + "8 x 54 then apply 15% discount, then add 8% tax"))
        assertEquals(PhoneCommand.Calculate("0.03"), parsePhoneCommand(
            prefix + "1 times 0.05 then apply 50% discount then 0% tax"))
        assertNull(parsePhoneCommand(prefix + "6 times 90 then apply 101% discount then 5% tax"))
        assertNull(parsePhoneCommand(prefix + "6 times 90 then apply 10% discount then 5% tax then call Mom"))
    }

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
